"use server";

import { and, eq, ne } from "drizzle-orm";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { getDb, schema } from "@/db";
import { requirePermission } from "@/lib/auth";
import type { ActionState } from "@/components/forms";
import { audit } from "@/lib/audit";
import { accountBalances, nextAccountCode } from "@/lib/ledger";
import { syncLedger } from "@/lib/posting";
import { kwdToFils, langFrom, str, t, UUID_RE } from "./helpers";

/** "25" or "33.33" → hundredths of a percent, or null when it is not between 0 and 100. */
function percentToBp(input: string): number | null {
  const v = input.trim().replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace("٫", ".");
  if (!/^\d{1,3}(\.\d{0,2})?$/.test(v)) return null;
  const bp = Math.round(Number(v) * 100);
  return bp >= 0 && bp <= 10000 ? bp : null;
}

/** Adds a partner (with their capital and current accounts) or changes their name, share or status. */
export async function savePartner(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  await requirePermission(lang, "finance.manage");
  const P = t(lang).finance.partners;
  const id = str(fd, "id");
  const name = str(fd, "name");
  const nameAr = str(fd, "nameAr") || name;
  const ownershipBp = percentToBp(str(fd, "ownership"));
  if (!name || ownershipBp === null) return { error: P.invalid };
  const db = await getDb();
  const editing = UUID_RE.test(id);
  const [clash] = await db
    .select({ id: schema.partners.id })
    .from(schema.partners)
    .where(and(eq(schema.partners.name, name), editing ? ne(schema.partners.id, id) : undefined))
    .limit(1);
  if (clash) return { error: P.nameTaken };

  if (!editing) {
    const capitalCode = await nextAccountCode(db, 3010, 3090);
    const currentCode = await nextAccountCode(db, 3110, 3190);
    if (!capitalCode || !currentCode) return { error: P.invalid };
    const [capital] = await db.insert(schema.glAccounts).values({ code: capitalCode, nameEn: `Capital: ${name}`, nameAr: `رأس المال: ${nameAr}`, type: "equity" }).returning({ id: schema.glAccounts.id });
    const [current] = await db.insert(schema.glAccounts).values({ code: currentCode, nameEn: `Current account: ${name}`, nameAr: `الحساب الجاري: ${nameAr}`, type: "equity" }).returning({ id: schema.glAccounts.id });
    const [row] = await db.insert(schema.partners).values({ name, nameAr, ownershipBp, capitalAccountId: capital.id, currentAccountId: current.id }).returning({ id: schema.partners.id });
    await audit("partner.save", { type: "partner", id: row.id, label: name }, { ownershipBp });
    redirect(`/${lang}/finance/partners`);
  }

  const [existing] = await db.select().from(schema.partners).where(eq(schema.partners.id, id)).limit(1);
  if (!existing) return { error: P.invalid };
  const active = fd.get("active") === "on";
  if (!active && existing.active) {
    const balances = await accountBalances(db);
    const owed = balances.filter((a) => a.id === existing.capitalAccountId || a.id === existing.currentAccountId).some((a) => a.balance !== 0);
    if (owed) return { error: P.hasBalance };
  }
  await db.update(schema.partners).set({ name, nameAr, ownershipBp, active }).where(eq(schema.partners.id, id));
  // The partner's two accounts carry their name.
  await db.update(schema.glAccounts).set({ nameEn: `Capital: ${name}`, nameAr: `رأس المال: ${nameAr}` }).where(eq(schema.glAccounts.id, existing.capitalAccountId));
  await db.update(schema.glAccounts).set({ nameEn: `Current account: ${name}`, nameAr: `الحساب الجاري: ${nameAr}` }).where(eq(schema.glAccounts.id, existing.currentAccountId));
  await audit("partner.save", { type: "partner", id, label: name }, { ownershipBp: [existing.ownershipBp, ownershipBp], active: [existing.active, active] });
  redirect(`/${lang}/finance/partners`);
}

/** Sets which partner(s) a capital or withdrawal entry belongs to. The amounts must add up to the entry. */
export async function saveShares(_: ActionState, fd: FormData): Promise<ActionState> {
  const lang = langFrom(fd);
  const user = await requirePermission(lang, "finance.manage");
  const P = t(lang).finance.partners;
  const entryId = str(fd, "cashEntryId");
  if (!UUID_RE.test(entryId)) return { error: P.splitInvalid };
  const db = await getDb();
  const [entry] = await db.select().from(schema.cashEntries).where(eq(schema.cashEntries.id, entryId)).limit(1);
  if (!entry || (entry.kind !== "capital_in" && entry.kind !== "owner_drawing")) return { error: P.splitInvalid };
  const partners = await db.select().from(schema.partners);
  const shares: { partnerId: string; amountFils: number }[] = [];
  for (const p of partners) {
    const raw = str(fd, `share_${p.id}`);
    if (!raw) continue;
    const fils = kwdToFils(raw);
    if (fils === null) return { error: P.splitInvalid };
    if (fils > 0) shares.push({ partnerId: p.id, amountFils: fils });
  }
  if (shares.reduce((n, s) => n + s.amountFils, 0) !== entry.amountFils) return { error: P.splitInvalid };
  await db.delete(schema.cashEntryShares).where(eq(schema.cashEntryShares.cashEntryId, entryId));
  await db.insert(schema.cashEntryShares).values(shares.map((s) => ({ ...s, cashEntryId: entryId })));
  await syncLedger(db, "cash", entryId, user.id);
  await audit("partner.split", { type: "cash", label: entry.description ?? entry.kind }, { amountFils: entry.amountFils, partners: shares.length });
  refresh();
  return undefined;
}
