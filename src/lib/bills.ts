import "server-only";
import { sql } from "drizzle-orm";
import { schema } from "@/db";
import type { Db } from "@/db";
import { nextDocCode } from "@/lib/doc-numbers";
import { syncLedger } from "@/lib/posting";

/** The supplier with this name (ignoring case and extra spaces), created when new. */
export async function supplierByName(db: Db, name: string): Promise<string> {
  const clean = name.replace(/\s+/g, " ").trim();
  const [found] = await db.select({ id: schema.suppliers.id }).from(schema.suppliers).where(sql`lower(${schema.suppliers.name}) = lower(${clean})`).limit(1);
  if (found) return found.id;
  const [made] = await db.insert(schema.suppliers).values({ name: clean }).returning({ id: schema.suppliers.id });
  return made.id;
}

/** Creates a bill and posts it. Used by the bill form, the expense form ("Bill — pay later") and stock bought on credit. */
export async function createBill(
  db: Db,
  b: { supplier: string; date: string; dueDate: string; description: string; amountFils: number; categoryId?: string | null; accountId?: string | null; reference?: string | null; userId?: string | null },
): Promise<{ id: string; code: string }> {
  const supplierId = await supplierByName(db, b.supplier);
  const code = await nextDocCode(db, "bill");
  const [row] = await db
    .insert(schema.bills)
    .values({ code, supplierId, date: b.date, dueDate: b.dueDate, description: b.description, amountFils: b.amountFils, categoryId: b.categoryId ?? null, accountId: b.accountId ?? null, reference: b.reference ?? null, createdById: b.userId })
    .returning({ id: schema.bills.id });
  await syncLedger(db, "bill", row.id, b.userId);
  return { id: row.id, code };
}

