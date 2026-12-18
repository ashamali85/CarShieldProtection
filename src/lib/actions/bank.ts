"use server";

import { PAYMENT_METHODS } from "@/lib/payment-methods";
import { and, eq, isNotNull } from "drizzle-orm";
import { refresh } from "next/cache";
import { getDb, schema } from "@/db";
import type { MoneyKind } from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import type { ActionState } from "@/components/forms";
import { audit } from "@/lib/audit";
import { nextAccountCode } from "@/lib/ledger";
import { setOpeningBalance, syncAll, syncLedger } from "@/lib/posting";
import { kwdToFils, langFrom, optStr, str, t, UUID_RE } from "./helpers";
import { syncSchedules } from "@/lib/schedules";
import { todayKuwait } from "@/lib/dates";
import { isClosed } from "@/lib/ledger";

const KINDS: readonly MoneyKind[] = ["bank", "cash", "petty_cash", "prepaid_card", "credit_card"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (v: string) => DATE_RE.test(v) && v >= "2000-01-01" && v <= "2100-12-31" && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

/** An amount that may carry a minus sign (an overdrawn account), in fils. Null when invalid. */
function signedKwd(input: string): number | null {
  const raw = input.trim();
  const negative = raw.startsWith("-");
  const fils = kwdToFils(raw.replace(/^-/, ""));
  return fils === null ? null : negative ? -fils : fils;
}

/** Adds a bank account, cash box, petty cash, prepaid card or credit card, with what it held when the books start. */
export async function addMoneyAccount(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const B = t(lang).finance.bank;
  const nameEn = str(fd, "nameEn");
  const nameAr = str(fd, "nameAr") || nameEn;
  const kind = KINDS.find((k) => k === str(fd, "kind"));
  const opening = signedKwd(str(fd, "opening"));
  const date = str(fd, "openingDate");
  if (!nameEn || !kind || opening === null || (opening !== 0 && !validDate(date))) return { error: B.invalid };
  const db = await getDb();
  const [clash] = await db.select({ id: schema.glAccounts.id }).from(schema.glAccounts).where(eq(schema.glAccounts.nameEn, nameEn)).limit(1);
  if (clash) return { error: B.nameTaken };
  // A credit card is money owed, so it lives with the liabilities.
  const code = kind === "credit_card" ? await nextAccountCode(db, 2600, 2690) : await nextAccountCode(db, 1010, 1140);
  if (!code) return { error: B.invalid };
  const [account] = await db
    .insert(schema.glAccounts)
    .values({ code, nameEn, nameAr, type: kind === "credit_card" ? "liability" : "asset", moneyKind: kind })
    .returning();
  if (opening !== 0) await setOpeningBalance(db, account, opening, date, user.id);
  await audit("finance.moneyAccount", { type: "account", id: account.id, label: `${code} ${nameEn}` }, { kind, openingFils: opening });
  refresh();
  return undefined;
}

/** Changes what a money account held on the day the books start. */
export async function saveOpeningBalance(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.accounting");
  const B = t(lang).finance.bank;
  const id = str(fd, "accountId");
  const amount = signedKwd(str(fd, "opening"));
  const date = str(fd, "openingDate");
  if (!UUID_RE.test(id) || amount === null || !validDate(date)) return { error: B.invalid };
  const db = await getDb();
  const [account] = await db.select().from(schema.glAccounts).where(and(eq(schema.glAccounts.id, id), isNotNull(schema.glAccounts.moneyKind))).limit(1);
  if (!account) return { error: B.invalid };
  await setOpeningBalance(db, account, amount, date, user.id);
  await audit("finance.opening", { type: "account", id, label: `${account.code} ${account.nameEn}` }, { openingFils: amount, date });
  refresh();
  return undefined;
}

/** Moves money between two of the business's own accounts. */
export async function saveTransfer(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const B = t(lang).finance.bank;
  const fromId = str(fd, "fromAccountId");
  const toId = str(fd, "toAccountId");
  const date = str(fd, "date");
  const amount = kwdToFils(str(fd, "amount"));
  if (!UUID_RE.test(fromId) || !UUID_RE.test(toId) || !validDate(date) || !amount || amount <= 0) return { error: B.transferInvalid };
  if (fromId === toId) return { error: B.sameAccount };
  const db = await getDb();
  if (await isClosed(db, date)) return { error: t(lang).finance.journal.locked };
  const accounts = await db.select().from(schema.glAccounts).where(and(isNotNull(schema.glAccounts.moneyKind), eq(schema.glAccounts.active, true)));
  const from = accounts.find((a) => a.id === fromId);
  const to = accounts.find((a) => a.id === toId);
  if (!from || !to) return { error: B.transferInvalid };
  const [row] = await db
    .insert(schema.transfers)
    .values({ date, fromAccountId: fromId, toAccountId: toId, amountFils: amount, description: optStr(fd, "description"), createdById: user.id })
    .returning({ id: schema.transfers.id });
  await syncLedger(db, "transfer", row.id, user.id);
  await audit("transfer.create", { type: "account", label: `${from.nameEn} → ${to.nameEn}` }, { amountFils: amount, date, description: optStr(fd, "description") });
  refresh();
  return undefined;
}

export async function deleteTransfer(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const id = str(fd, "id");
  if (!UUID_RE.test(id)) return undefined;
  const db = await getDb();
  const gone = await db.delete(schema.transfers).where(eq(schema.transfers.id, id)).returning();
  if (gone[0]) {
    await syncLedger(db, "transfer", id, user.id);
    await audit("transfer.delete", { type: "account", label: gone[0].description ?? "Transfer" }, { amountFils: gone[0].amountFils, date: gone[0].date });
  }
  refresh();
  return undefined;
}

/** Which money account each payment method normally uses when a form leaves the account on automatic. */
export async function savePaymentAccounts(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  await requirePermission(lang, "finance.accounting");
  const db = await getDb();
  const valid = new Set((await db.select({ id: schema.glAccounts.id }).from(schema.glAccounts).where(and(isNotNull(schema.glAccounts.moneyKind), eq(schema.glAccounts.active, true)))).map((a) => a.id));
  const chosen: Record<string, string> = {};
  for (const m of PAYMENT_METHODS) {
    const accountId = str(fd, `method_${m}`);
    if (!valid.has(accountId)) return { error: t(lang).finance.bank.invalid };
    chosen[m] = accountId;
  }
  for (const m of PAYMENT_METHODS) {
    await db.insert(schema.paymentMethodAccounts).values({ method: m, accountId: chosen[m] }).onConflictDoUpdate({ target: schema.paymentMethodAccounts.method, set: { accountId: chosen[m] } });
  }
  await audit("finance.paymentAccounts", null, {});
  refresh();
  return undefined;
}

/** Re-checks every record against the ledger and repairs any that are missing or out of date. */
export async function checkLedger(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const db = await getDb();
  const months = await syncSchedules(db, todayKuwait(), user.id);
  const all = await syncAll(db, user.id);
  const result = { checked: all.checked, corrected: all.corrected + months };
  await audit("finance.ledgerCheck", null, { checked: result.checked, corrected: result.corrected });
  refresh();
  return undefined;
}
