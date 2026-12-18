"use server";

import { and, eq, inArray } from "drizzle-orm";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import type { ActionState } from "@/components/forms";
import { audit } from "@/lib/audit";
import { todayKuwait } from "@/lib/dates";
import { LedgerError, lockedThrough, postEntry, reverseEntry, type LineInput } from "@/lib/ledger";
import { syncLedger } from "@/lib/posting";
import { syncSchedules } from "@/lib/schedules";
import { allocateProfit, closeYear, reopenYear, undoAllocation } from "@/lib/closing";
import { kwdToFils, langFrom, optStr, str, t, UUID_RE } from "./helpers";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (d: string) => DATE_RE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));

/** Adds a fixed asset already in the books, or changes an asset's name, useful life or disposal date. */
export async function saveAsset(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const A = t(lang).finance.assets;
  const id = str(fd, "id");
  const name = str(fd, "name");
  const life = Number(str(fd, "lifeMonths"));
  if (!name || !Number.isInteger(life) || life < 1 || life > 600) return { error: A.invalid };
  const disposed = str(fd, "disposedOn");
  if (disposed && (!validDate(disposed) || disposed > todayKuwait())) return { error: A.invalid };
  const db = await getDb();
  if (UUID_RE.test(id)) {
    const [asset] = await db.select().from(schema.fixedAssets).where(eq(schema.fixedAssets.id, id)).limit(1);
    if (!asset) return { error: A.invalid };
    if (disposed && disposed < asset.acquiredOn) return { error: A.invalid };
    await db.update(schema.fixedAssets).set({ name, lifeMonths: life, disposedOn: disposed || null }).where(eq(schema.fixedAssets.id, id));
    await audit("asset.save", { type: "asset", id, label: name }, { lifeMonths: [asset.lifeMonths, life], disposedOn: [asset.disposedOn, disposed || null] });
  } else {
    const acquiredOn = str(fd, "acquiredOn");
    const cost = kwdToFils(str(fd, "cost"));
    if (!validDate(acquiredOn) || acquiredOn > todayKuwait() || !cost || cost <= 0) return { error: A.invalid };
    const [row] = await db.insert(schema.fixedAssets).values({ name, acquiredOn, costFils: cost, lifeMonths: life }).returning({ id: schema.fixedAssets.id });
    await audit("asset.save", { type: "asset", id: row.id, label: name }, { costFils: cost, lifeMonths: life });
  }
  await syncSchedules(db, todayKuwait(), user.id);
  if (UUID_RE.test(id)) await syncLedger(db, "disposal", id, user.id);
  redirect(`/${lang}/finance/assets`);
}

/** Removes an asset that was added by hand (ones that came from a purchase follow the purchase). */
export async function deleteAsset(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const id = str(fd, "id");
  if (!UUID_RE.test(id)) return undefined;
  const db = await getDb();
  const gone = await db.delete(schema.fixedAssets).where(and(eq(schema.fixedAssets.id, id))).returning();
  if (gone[0] && (gone[0].expenseId || gone[0].billId)) {
    // It belongs to a purchase: put it back (the register follows purchases).
    await db.insert(schema.fixedAssets).values(gone[0]);
    return { error: t(lang).finance.assets.fromPurchase };
  }
  if (gone[0]) {
    await syncSchedules(db, todayKuwait(), user.id);
    await syncLedger(db, "disposal", id, user.id);
    await audit("asset.delete", { type: "asset", label: gone[0].name });
  }
  refresh();
  return undefined;
}

/** How long new equipment is expected to last (months), used when a purchase is added to the register. */
export async function saveAssetLife(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  await requirePermission(lang, "finance.manage");
  const life = Number(str(fd, "assetLifeMonths"));
  if (!Number.isInteger(life) || life < 1 || life > 600) return { error: t(lang).finance.assets.invalid };
  const db = await getDb();
  await db.insert(schema.financeSettings).values({ id: 1, openingDate: todayKuwait(), assetLifeMonths: life }).onConflictDoUpdate({ target: schema.financeSettings.id, set: { assetLifeMonths: life } });
  await audit("asset.life", null, { months: life });
  refresh();
  return undefined;
}

/** A manual journal entry, for the accountant: up to ten lines, debits must equal credits. */
export async function postJournal(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.accounting");
  const J = t(lang).finance.journal;
  const date = str(fd, "date");
  const memo = str(fd, "memo");
  if (!validDate(date) || !memo) return { error: J.invalid };
  const db = await getDb();
  const lock = await lockedThrough(db);
  if (lock && date <= lock) return { error: J.locked };
  const accounts = new Set((await db.select({ id: schema.glAccounts.id }).from(schema.glAccounts).where(eq(schema.glAccounts.active, true))).map((a) => a.id));
  const lines: LineInput[] = [];
  for (let i = 0; i < 10; i++) {
    const accountId = str(fd, `account${i}`);
    const debitRaw = str(fd, `debit${i}`);
    const creditRaw = str(fd, `credit${i}`);
    if (!accountId && !debitRaw && !creditRaw) continue;
    const debit = debitRaw ? kwdToFils(debitRaw) : 0;
    const credit = creditRaw ? kwdToFils(creditRaw) : 0;
    if (!accounts.has(accountId) || debit == null || credit == null || debit < 0 || credit < 0 || debit > 0 === credit > 0) return { error: J.lineInvalid.replace("{n}", String(i + 1)) };
    lines.push({ accountId, debit, credit, memo: optStr(fd, `note${i}`) });
  }
  try {
    const entry = await postEntry(db, { date, memo, sourceType: "manual", userId: user.id, lines });
    await audit("journal.post", { type: "journal", id: entry.id, label: entry.code }, { memo, lines: lines.length });
  } catch (e) {
    if (e instanceof LedgerError) return { error: e.reason === "unbalanced" ? J.unbalanced : J.invalid };
    throw e;
  }
  redirect(`/${lang}/finance/journal`);
}

/** Cancels a manual entry by posting its mirror image today (or on the first open day). */
export async function reverseJournal(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.accounting");
  const id = str(fd, "id");
  if (!UUID_RE.test(id)) return undefined;
  const db = await getDb();
  const [entry] = await db.select().from(schema.journalEntries).where(eq(schema.journalEntries.id, id)).limit(1);
  if (!entry || entry.sourceType !== "manual" || entry.reversesId) return undefined;
  const [already] = await db.select({ id: schema.journalEntries.id }).from(schema.journalEntries).where(eq(schema.journalEntries.reversesId, id)).limit(1);
  if (already) return undefined;
  const lock = await lockedThrough(db);
  const date = lock && entry.date <= lock ? todayKuwait() : entry.date;
  if (lock && date <= lock) return { error: t(lang).finance.journal.locked };
  const rev = await reverseEntry(db, id, { date, memo: `Reversal of ${entry.code}`, userId: user.id });
  await audit("journal.reverse", { type: "journal", id, label: entry.code }, { by: rev?.code ?? null });
  refresh();
  return undefined;
}

/** Closes the books through a date (nothing can be posted on or before it), or reopens them. */
export async function saveLock(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  await requirePermission(lang, "finance.accounting");
  const C = t(lang).finance.closing;
  const date = str(fd, "lockedThrough");
  if (date && (!validDate(date) || date >= todayKuwait())) return { error: C.lockInvalid };
  const db = await getDb();
  const before = await lockedThrough(db);
  // A closed year keeps its 31 December lock until the year is reopened.
  const closed = await db.select({ year: schema.yearClosings.year }).from(schema.yearClosings);
  const lastClosed = closed.length ? `${Math.max(...closed.map((c) => c.year))}-12-31` : null;
  if (lastClosed && (!date || date < lastClosed)) return { error: C.lockYear };
  // Bring the monthly postings up to date first, so the closed months are complete.
  if (date) await syncSchedules(db, todayKuwait());
  await db.insert(schema.financeSettings).values({ id: 1, openingDate: todayKuwait(), lockedThrough: date || null }).onConflictDoUpdate({ target: schema.financeSettings.id, set: { lockedThrough: date || null } });
  if (!date) await syncSchedules(db, todayKuwait());
  await audit("period.lock", null, { lockedThrough: [before, date || null] });
  refresh();
  return undefined;
}

export async function closeYearAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.accounting");
  const C = t(lang).finance.closing;
  const year = Number(str(fd, "year"));
  const today = todayKuwait();
  if (!Number.isInteger(year) || year < 2000 || `${year}-12-31` >= today) return { error: C.yearNotOver };
  const db = await getDb();
  await syncSchedules(db, today, user.id);
  const r = await closeYear(db, year, user.id);
  if (!r.ok) return { error: C.alreadyClosed };
  await audit("period.close", null, { year, profitFils: r.profitFils });
  refresh();
  return undefined;
}

export async function closingAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.accounting");
  const C = t(lang).finance.closing;
  const id = str(fd, "id");
  const what = str(fd, "what");
  if (!UUID_RE.test(id)) return undefined;
  const db = await getDb();
  const [c] = await db.select().from(schema.yearClosings).where(eq(schema.yearClosings.id, id)).limit(1);
  if (!c) return undefined;
  if (what === "allocate") {
    const r = await allocateProfit(db, id, user.id);
    if (!r.ok) return { error: r.reason === "ownership" ? C.ownership : C.alreadyShared };
    await audit("period.allocate", null, { year: c.year, profitFils: c.profitFils });
  } else if (what === "unallocate") {
    await undoAllocation(db, id, user.id);
    await audit("period.allocate", null, { year: c.year, undone: true });
  } else if (what === "reopen") {
    await reopenYear(db, id, user.id);
    await audit("period.reopen", null, { year: c.year });
  }
  refresh();
  return undefined;
}

/** Saves a bank statement check: the statement's date and closing balance, and the lines that appear on it. */
export async function saveReconciliation(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.accounting");
  const X = t(lang).finance.reconcile;
  const accountId = str(fd, "accountId");
  const statementDate = str(fd, "statementDate");
  const balance = kwdToFils(str(fd, "statementBalance").replace(/^-/, ""));
  if (!UUID_RE.test(accountId) || !validDate(statementDate) || statementDate > todayKuwait() || balance == null) return { error: X.invalid };
  const negative = str(fd, "statementBalance").trim().startsWith("-");
  const ids = fd.getAll("line").map(String).filter((x) => UUID_RE.test(x));
  const db = await getDb();
  // Only lines of this account, dated on or before the statement, and not already confirmed.
  const valid = ids.length
    ? await db
        .select({ id: schema.journalLines.id })
        .from(schema.journalLines)
        .innerJoin(schema.journalEntries, eq(schema.journalEntries.id, schema.journalLines.entryId))
        .where(and(inArray(schema.journalLines.id, ids), eq(schema.journalLines.accountId, accountId)))
    : [];
  const taken = valid.length ? new Set((await db.select({ id: schema.reconciledLines.lineId }).from(schema.reconciledLines).where(inArray(schema.reconciledLines.lineId, valid.map((v) => v.id)))).map((r) => r.id)) : new Set<string>();
  const fresh = valid.filter((v) => !taken.has(v.id));
  const [rec] = await db.insert(schema.reconciliations).values({ accountId, statementDate, statementBalanceFils: negative ? -balance : balance, createdById: user.id }).returning({ id: schema.reconciliations.id });
  if (fresh.length) await db.insert(schema.reconciledLines).values(fresh.map((v) => ({ lineId: v.id, reconciliationId: rec.id })));
  await audit("reconcile.save", null, { statementDate, statementBalanceFils: negative ? -balance : balance, lines: fresh.length });
  redirect(`/${lang}/finance/reconcile?account=${accountId}`);
}

export async function deleteReconciliation(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  await requirePermission(lang, "finance.accounting");
  const id = str(fd, "id");
  if (!UUID_RE.test(id)) return undefined;
  const db = await getDb();
  const gone = await db.delete(schema.reconciliations).where(eq(schema.reconciliations.id, id)).returning();
  if (gone[0]) await audit("reconcile.delete", null, { statementDate: gone[0].statementDate });
  refresh();
  return undefined;
}
