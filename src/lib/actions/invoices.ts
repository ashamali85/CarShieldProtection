"use server";

import { PAYMENT_METHODS } from "@/lib/payment-methods";
import { randomBytes } from "node:crypto";
import { and, eq, ne, sql, sum } from "drizzle-orm";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import type { ActionState } from "@/components/forms";
import type { PaymentMethod } from "@/db/schema";
import { jobDiscount, subtotalOf } from "@/lib/pricing";
import { kwdToFils, langFrom, optStr, str, t, UUID_RE } from "./helpers";
import { nextDocCode } from "@/lib/doc-numbers";
import { audit } from "@/lib/audit";
import { resolveMoneyAccount, syncLedger } from "@/lib/posting";

export async function createInvoice(formData: FormData) {
  const lang = langFrom(formData);
  await requirePermission(lang, "invoices.manage");
  const jobId = str(formData, "jobId");
  if (!UUID_RE.test(jobId)) return;

  const db = await getDb();
  const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId)).limit(1);
  if (!job || job.status === "cancelled") return;

  const [existing] = await db.select({ id: schema.invoices.id }).from(schema.invoices).where(eq(schema.invoices.jobId, jobId)).limit(1);
  if (existing) redirect(`/${lang}/invoices/${existing.id}`);

  const items = await db.select().from(schema.jobItems).where(eq(schema.jobItems.jobId, jobId));
  if (items.length === 0) return;

  const subtotal = subtotalOf(items);
  const discount = jobDiscount(job, subtotal);
  const [invoice] = await db
    .insert(schema.invoices)
    .values({
      code: await nextDocCode(db, "invoice"),
      // Secret for the customer's read-only invoice link.
      // 16 characters (96 random bits) keeps the WhatsApp link short and still unguessable.
      shareToken: randomBytes(12).toString("base64url"),
      jobId,
      subtotalFils: subtotal,
      discountFils: discount,
      discountPercentBp: job.discountPercentBp,
      totalFils: subtotal - discount,
      status: subtotal - discount === 0 ? "paid" : "unpaid",
    })
    .onConflictDoNothing()
    .returning({ id: schema.invoices.id, code: schema.invoices.code, totalFils: schema.invoices.totalFils });

  if (!invoice) {
    // Another request created it at the same moment.
    const [row] = await db.select({ id: schema.invoices.id }).from(schema.invoices).where(eq(schema.invoices.jobId, jobId)).limit(1);
    redirect(`/${lang}/invoices/${row.id}`);
  }
  await syncLedger(db, "invoice", invoice.id);
  await audit("invoice.create", { type: "invoice", id: invoice.id, label: invoice.code }, { job: job.code, totalFils: invoice.totalFils });
  redirect(`/${lang}/invoices/${invoice.id}`);
}

const METHODS: readonly PaymentMethod[] = PAYMENT_METHODS;

export async function recordPayment(_: ActionState, formData: FormData): Promise<ActionState> {
  const lang = langFrom(formData);
  const user = await requirePermission(lang, "invoices.manage");
  const dict = t(lang);
  const invoiceId = str(formData, "invoiceId");
  const method = str(formData, "method") as PaymentMethod;
  const amount = kwdToFils(str(formData, "amount"));
  if (!UUID_RE.test(invoiceId) || !METHODS.includes(method) || !amount || amount <= 0) {
    return { error: dict.common.required };
  }

  const db = await getDb();
  const [invoice] = await db.select().from(schema.invoices).where(eq(schema.invoices.id, invoiceId)).limit(1);
  if (!invoice || invoice.status === "void") return { error: dict.common.errorGeneric };

  const [paidRow] = await db
    .select({ paid: sum(schema.payments.amountFils) })
    .from(schema.payments)
    .where(eq(schema.payments.invoiceId, invoiceId));
  const paid = Number(paidRow?.paid ?? 0);
  if (paid + amount > invoice.totalFils) return { error: dict.invoices.overpay };

  // The "not more than the balance" check is repeated inside the insert itself, so two payments
  // submitted at the same moment can't both slip through and overpay the invoice.
  // Into the chosen money account, or the usual one for the payment method.
  const accountId = await resolveMoneyAccount(db, str(formData, "accountId"), method);
  const inserted = await db.execute(sql`
    insert into ${schema.payments} (invoice_id, amount_fils, method, reference, received_by, account_id)
    select ${invoiceId}::uuid, ${amount}, ${method}::payment_method, ${optStr(formData, "reference")}, ${user.id}::uuid, ${accountId}::uuid
    where exists (
      select 1 from ${schema.invoices} i
      where i.id = ${invoiceId}::uuid and i.status <> 'void'
        and (select coalesce(sum(p.amount_fils), 0) from ${schema.payments} p where p.invoice_id = i.id) + ${amount} <= i.total_fils
    )
    returning id`);
  if (inserted.rows.length === 0) return { error: dict.invoices.overpay };
  await syncLedger(db, "payment", String((inserted.rows[0] as { id: string }).id), user.id);
  // Status from the total as it is now (an adjustment may have changed it since it was read).
  const paidSoFar = sql`(select coalesce(sum(${schema.payments.amountFils}), 0) from ${schema.payments} where ${schema.payments.invoiceId} = ${invoiceId})`;
  await db
    .update(schema.invoices)
    .set({ status: sql`case when ${paidSoFar} >= ${schema.invoices.totalFils} then 'paid' when ${paidSoFar} > 0 then 'partial' else 'unpaid' end::invoice_status` })
    .where(and(eq(schema.invoices.id, invoiceId), ne(schema.invoices.status, "void")));

  await audit("invoice.payment", { type: "invoice", id: invoiceId, label: invoice.code }, { amountFils: amount, method, reference: optStr(formData, "reference") });

  // Back to the invoice with the WhatsApp box highlighted, ready to send the customer their invoice.
  redirect(`/${lang}/invoices/${invoiceId}?paid=1`);
}
