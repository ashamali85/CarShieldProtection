"use server";

import { and, count, eq, ne } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import type { GlAccountType } from "@/db/schema";
import { requirePermission } from "@/lib/auth";
import type { ActionState } from "@/components/forms";
import { audit, changes } from "@/lib/audit";
import { ACCOUNT_TYPES, CODE_PREFIX, accountBalances } from "@/lib/ledger";
import { langFrom, str, t, UUID_RE } from "./helpers";

/** Adds an account to the chart of accounts, or renames / renumbers / retires an existing one. */
export async function saveAccount(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  await requirePermission(lang, "finance.accounting");
  const C = t(lang).finance.coa;
  const id = str(fd, "id");
  const code = str(fd, "code").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  const nameEn = str(fd, "nameEn");
  const nameAr = str(fd, "nameAr");
  const type = ACCOUNT_TYPES.find((x) => x === str(fd, "type")) as GlAccountType | undefined;
  if (!/^\d{4}$/.test(code) || !nameEn || !nameAr || !type) return { error: C.invalid };
  if (!CODE_PREFIX[type].includes(code[0])) return { error: C.codeType };

  const db = await getDb();
  const editing = UUID_RE.test(id);
  const [clash] = await db
    .select({ id: schema.glAccounts.id })
    .from(schema.glAccounts)
    .where(and(eq(schema.glAccounts.code, code), editing ? ne(schema.glAccounts.id, id) : undefined))
    .limit(1);
  if (clash) return { error: C.codeTaken };

  if (!editing) {
    await db.insert(schema.glAccounts).values({ code, nameEn, nameAr, type });
    await audit("finance.account", { type: "account", label: `${code} ${nameEn}` }, { type });
    redirect(`/${lang}/finance/accounts`);
  }

  const [existing] = await db.select().from(schema.glAccounts).where(eq(schema.glAccounts.id, id)).limit(1);
  if (!existing) return { error: C.invalid };
  const active = fd.get("active") === "on";
  if (type !== existing.type) {
    // The app posts to built-in accounts by purpose, and past entries were recorded under the old type.
    if (existing.systemKey) return { error: C.builtInType };
    const [used] = await db.select({ n: count() }).from(schema.journalLines).where(eq(schema.journalLines.accountId, id));
    if (used.n > 0) return { error: C.usedType };
  }
  if (!active && existing.active) {
    if (existing.systemKey) return { error: C.builtInActive };
    const [linked] = await db.select({ id: schema.expenseCategories.id }).from(schema.expenseCategories).where(and(eq(schema.expenseCategories.accountId, id), eq(schema.expenseCategories.active, true))).limit(1);
    if (linked) return { error: C.linkedCategory };
    const balance = (await accountBalances(db)).find((a) => a.id === id)?.balance ?? 0;
    if (balance !== 0) return { error: C.hasBalance };
  }
  const values = { code, nameEn, nameAr, type, active };
  await db.update(schema.glAccounts).set(values).where(eq(schema.glAccounts.id, id));
  await audit("finance.account", { type: "account", id, label: `${code} ${nameEn}` }, changes(existing, values, ["code", "nameEn", "nameAr", "type", "active"]));
  redirect(`/${lang}/finance/accounts`);
}
