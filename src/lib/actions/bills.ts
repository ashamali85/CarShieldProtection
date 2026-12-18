"use server";

import { and, eq, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import type { ActionState } from "@/components/forms";
import { audit } from "@/lib/audit";
import { todayKuwait } from "@/lib/dates";
import { PAYMENT_METHODS } from "@/lib/payment-methods";
import { resolveMoneyAccount, syncLedger } from "@/lib/posting";
import { syncSchedules } from "@/lib/schedules";
import { createBill } from "@/lib/bills";
import { kwdToFils, langFrom, optStr, str, t, UUID_RE } from "./helpers";
import { isClosed } from "@/lib/ledger";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (v: string) => DATE_RE.test(v) && v >= "2000-01-01" && v <= "2100-12-31" && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

/** "Record a bill to pay later". */
export async function saveBill(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const B = t(lang).finance.bills;
  const supplier = str(fd, "supplier");
  const categoryId = str(fd, "categoryId");
  const description = str(fd, "description");
  const date = str(fd, "date");
  const dueDate = str(fd, "dueDate") || date;
  const amount = kwdToFils(str(fd, "amount"));
  if (!supplier || !UUID_RE.test(categoryId) || !description || !validDate(date) || !validDate(dueDate) || !amount || amount <= 0) return { error: B.invalid };
  if (dueDate < date) return { error: B.dueBeforeDate };
  const db = await getDb();
  if (await isClosed(db, date)) return { error: t(lang).finance.journal.locked };
  const [cat] = await db.select().from(schema.expenseCategories).where(eq(schema.expenseCategories.id, categoryId)).limit(1);
  if (!cat || !cat.accountId) return { error: B.invalid };
  const bill = await createBill(db, { supplier, date, dueDate, description, amountFils: amount, categoryId, reference: optStr(fd, "reference"), userId: user.id });
  await syncSchedules(db, todayKuwait(), user.id);
  await audit("bill.create", { type: "bill", id: bill.id, label: bill.code }, { supplier, amountFils: amount, date, dueDate, description });
  refresh();
  return undefined;
}

/** "Pay a bill": in full or in part, never more than is still owed. */
export async function payBill(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const B = t(lang).finance.bills;
  const billId = str(fd, "billId");
  const date = str(fd, "date");
  const amount = kwdToFils(str(fd, "amount"));
  const method = PAYMENT_METHODS.find((m) => m === str(fd, "method"));
  if (!UUID_RE.test(billId) || !validDate(date) || !amount || amount <= 0 || !method) return { error: B.payInvalid };
  const db = await getDb();
  if (await isClosed(db, date)) return { error: t(lang).finance.journal.locked };
  const accountId = await resolveMoneyAccount(db, str(fd, "accountId"), method);
  if (!accountId) return { error: B.noAccount };
  // One statement checks what is still owed and records the payment, so two people paying at once cannot overpay.
  const inserted = await db.execute(sql`
    insert into bill_payments (bill_id, date, amount_fils, method, account_id, reference, created_by_id)
    select ${billId}::uuid, ${date}::date, ${amount}::int, ${method}::payment_method, ${accountId}::uuid, ${optStr(fd, "reference")}, ${user.id}::uuid
    from bills b
    where b.id = ${billId}::uuid
      and ${amount}::int <= b.amount_fils - (select coalesce(sum(p.amount_fils), 0) from bill_payments p where p.bill_id = b.id)
    returning id`);
  const row = inserted.rows[0] as { id: string } | undefined;
  if (!row) return { error: B.overpay };
  await syncLedger(db, "bill_payment", String(row.id), user.id);
  const [bill] = await db.select({ code: schema.bills.code }).from(schema.bills).where(eq(schema.bills.id, billId)).limit(1);
  await audit("bill.pay", { type: "bill", id: billId, label: bill?.code ?? "" }, { amountFils: amount, date, method });
  refresh();
  return undefined;
}

export async function deleteBillPayment(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const id = str(fd, "id");
  if (!UUID_RE.test(id)) return undefined;
  const db = await getDb();
  const gone = await db.delete(schema.billPayments).where(eq(schema.billPayments.id, id)).returning();
  if (gone[0]) {
    await syncLedger(db, "bill_payment", id, user.id);
    await audit("bill.payDelete", { type: "bill", id: gone[0].billId, label: "" }, { amountFils: gone[0].amountFils, date: gone[0].date });
  }
  refresh();
  return undefined;
}

/** A bill can be removed only while nothing has been paid against it. */
export async function deleteBill(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const B = t(lang).finance.bills;
  const id = str(fd, "id");
  if (!UUID_RE.test(id)) return { error: B.invalid };
  const db = await getDb();
  const [paid] = await db.select({ id: schema.billPayments.id }).from(schema.billPayments).where(eq(schema.billPayments.billId, id)).limit(1);
  if (paid) return { error: B.hasPayments };
  const [stock] = await db.select({ id: schema.inventoryMovements.id }).from(schema.inventoryMovements).where(and(eq(schema.inventoryMovements.billId, id))).limit(1);
  if (stock) return { error: B.hasStock };
  const gone = await db.delete(schema.bills).where(eq(schema.bills.id, id)).returning();
  if (gone[0]) {
    await syncLedger(db, "bill", id, user.id);
    await syncSchedules(db, todayKuwait(), user.id);
    await audit("bill.delete", { type: "bill", label: gone[0].code }, { amountFils: gone[0].amountFils, description: gone[0].description });
  }
  redirect(`/${lang}/finance/bills`);
}
