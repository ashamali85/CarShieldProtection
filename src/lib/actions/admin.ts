"use server";

import bcrypt from "bcryptjs";
import { and, count, eq, isNull, ne, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { getDb, schema } from "@/db";
import { requirePermission, requireUser } from "@/lib/auth";
import { createSession, endUserSessions } from "@/lib/session";
import { currentMode } from "@/lib/session-token";
import type { ActionState } from "@/components/forms";
import type { ServiceCategory } from "@/db/schema";
import { canGrant, legacyRole, safeToChange } from "@/lib/roles";
import { audit, changes } from "@/lib/audit";
import { SERVICE_CATEGORIES } from "@/lib/service-categories";
import { intOrNull, langFrom, requiredKwd, password, passwordProblem, str, t, UUID_RE } from "./helpers";

const CATEGORIES: readonly ServiceCategory[] = SERVICE_CATEGORIES;

export async function saveService(_: ActionState, formData: FormData): Promise<ActionState> {
  const lang = langFrom(formData);
  await requirePermission(lang, "services.manage");
  const dict = t(lang);
  const id = str(formData, "id");
  const nameEn = str(formData, "nameEn");
  const nameAr = str(formData, "nameAr");
  const category = str(formData, "category") as ServiceCategory;
  // Either a fixed price, or the price is entered on each job.
  const priceOnJob = str(formData, "pricing") === "job";
  const priceFils = priceOnJob ? 0 : requiredKwd(str(formData, "price"));
  const warrantyMonths = intOrNull(str(formData, "warrantyMonths")) ?? 0;
  if (!nameEn || !nameAr || !CATEGORIES.includes(category) || priceFils === null || warrantyMonths < 0) {
    return { error: dict.common.required };
  }
  const usesMaterial = str(formData, "material") !== "none";
  const values = { nameEn, nameAr, category, priceFils, priceOnJob, warrantyMonths, usesMaterial, active: formData.get("active") === "on" };

  const db = await getDb();
  if (UUID_RE.test(id)) {
    const [before] = await db.select().from(schema.services).where(eq(schema.services.id, id)).limit(1);
    if (!before || before.deletedAt) return { error: dict.services.deletedLocked };
    // A service with stock items linked still takes them on each job: they must be removed first.
    if (!usesMaterial) {
      const [{ n }] = await db.select({ n: count() }).from(schema.serviceMaterials).where(eq(schema.serviceMaterials.serviceId, id));
      if (n > 0) return { error: dict.services.noMaterialLinked };
    }
    await db.update(schema.services).set(values).where(eq(schema.services.id, id));
    await audit("service.update", { type: "service", id, label: nameEn }, changes(before, values, ["nameEn", "nameAr", "category", "priceFils", "priceOnJob", "warrantyMonths", "usesMaterial", "active"]));
  } else {
    const [row] = await db.insert(schema.services).values(values).returning({ id: schema.services.id });
    await audit("service.create", { type: "service", id: row.id, label: nameEn }, { priceFils: priceOnJob ? undefined : priceFils, priceOnJob, warrantyMonths, usesMaterial });
  }
  redirect(`/${lang}/services`);
}

/**
 * Deletes a service. One never used on a job goes completely. One that was used is retired: it
 * leaves the catalog and the job forms, while past jobs, invoices and reports keep it as it was
 * (job lines hold their own copy of the name and price).
 */
export async function deleteService(_: ActionState, formData: FormData): Promise<ActionState> {
  const lang = langFrom(formData);
  await requirePermission(lang, "services.manage");
  const id = str(formData, "id");
  if (!UUID_RE.test(id)) return { error: t(lang).common.errorGeneric };
  const db = await getDb();
  const [s] = await db.select().from(schema.services).where(and(eq(schema.services.id, id), isNull(schema.services.deletedAt))).limit(1);
  if (!s) redirect(`/${lang}/services`);
  const [{ n }] = await db.select({ n: count() }).from(schema.jobItems).where(eq(schema.jobItems.serviceId, id));
  if (n === 0) {
    await db.delete(schema.services).where(eq(schema.services.id, id));
    await audit("service.delete", { type: "service", label: s.nameEn });
  } else {
    await db.update(schema.services).set({ active: false, deletedAt: new Date() }).where(eq(schema.services.id, id));
    await audit("service.delete", { type: "service", id, label: s.nameEn }, { jobs: n });
  }
  redirect(`/${lang}/services`);
}

/** Brings a deleted service back into the catalog. */
export async function restoreService(_: ActionState, formData: FormData): Promise<ActionState> {
  const lang = langFrom(formData);
  await requirePermission(lang, "services.manage");
  const id = str(formData, "id");
  if (!UUID_RE.test(id)) return { error: t(lang).common.errorGeneric };
  const db = await getDb();
  const done = await db.update(schema.services).set({ active: true, deletedAt: null }).where(eq(schema.services.id, id)).returning({ name: schema.services.nameEn });
  if (done[0]) await audit("service.restore", { type: "service", id, label: done[0].name });
  refresh();
  return undefined;
}

export async function createUser(_: ActionState, formData: FormData): Promise<ActionState> {
  const lang = langFrom(formData);
  const me = await requirePermission(lang, "users.manage");
  const dict = t(lang);
  const name = str(formData, "name");
  const email = str(formData, "email").toLowerCase();
  const pw = password(formData, "password");
  const roleId = str(formData, "roleId");
  if (!name || !email || !UUID_RE.test(roleId)) return { error: dict.common.required };
  const weak = passwordProblem(pw);
  if (weak) return { error: weak === "long" ? dict.users.passwordLong : dict.users.passwordShort };

  const db = await getDb();
  const [role] = await db.select().from(schema.roles).where(eq(schema.roles.id, roleId)).limit(1);
  if (!role) return { error: dict.common.required };
  if (!canGrant(me, role)) return { error: dict.users.notAllowed };
  const [taken] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email)).limit(1);
  if (taken) return { error: dict.users.emailTaken };

  const [created] = await db
    .insert(schema.users)
    .values({ name, email, role: legacyRole(role), roleId, passwordHash: await bcrypt.hash(pw, 10) })
    .returning({ id: schema.users.id });
  await audit("user.create", { type: "user", id: created.id, label: email }, { name, role: role.nameEn });
  redirect(`/${lang}/users`);
}

export async function toggleUserActive(formData: FormData) {
  const lang = langFrom(formData);
  const me = await requirePermission(lang, "users.manage");
  const id = str(formData, "id");
  if (!UUID_RE.test(id) || id === me.id) return;
  const db = await getDb();
  const [u] = await db
    .select({ email: schema.users.email, active: schema.users.active, roleId: schema.roles.id, system: schema.roles.system, permissions: schema.roles.permissions })
    .from(schema.users)
    .innerJoin(schema.roles, eq(schema.roles.id, schema.users.roleId))
    .where(eq(schema.users.id, id))
    .limit(1);
  // You can't switch off someone with more access than you.
  if (!u || !canGrant(me, u)) return;
  const changed = await db
    .update(schema.users)
    .set({ active: !u.active })
    // Deactivating an admin needs another active admin to remain.
    .where(and(ne(schema.users.id, me.id), safeToChange(id, u.roleId, u.system && u.active)))
    .returning({ id: schema.users.id });
  // A deactivated person is signed out everywhere straight away.
  if (changed.length > 0 && u.active) await endUserSessions(id);
  if (changed.length > 0) await audit(u.active ? "user.deactivate" : "user.activate", { type: "user", id, label: u.email });
  refresh();
}

/** Loads another user's role for the "can I act on them" checks. */
async function targetOf(id: string) {
  const db = await getDb();
  const [u] = await db
    .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email, roleId: schema.roles.id, system: schema.roles.system, permissions: schema.roles.permissions })
    .from(schema.users)
    .innerJoin(schema.roles, eq(schema.roles.id, schema.users.roleId))
    .where(eq(schema.users.id, id))
    .limit(1);
  return u;
}

/**
 * Deletes another user's account. Their past work stays (jobs, payments and so on simply no longer
 * name them). You can't delete yourself, anyone with more access than you, or the last active admin.
 */
export async function deleteUser(_: ActionState, formData: FormData): Promise<ActionState> {
  const lang = langFrom(formData);
  const me = await requirePermission(lang, "users.manage");
  const id = str(formData, "id");
  if (!UUID_RE.test(id) || id === me.id) return { error: t(lang).users.notAllowed };
  const target = await targetOf(id);
  if (!target || !canGrant(me, target)) return { error: t(lang).users.notAllowed };
  const db = await getDb();
  const done = await db.delete(schema.users).where(safeToChange(id, target.roleId, target.system)).returning({ id: schema.users.id });
  if (done.length === 0) return { error: t(lang).users.lastAdmin };
  await audit("user.delete", { type: "user", id, label: target.email }, { name: target.name });
  refresh();
  return {};
}

/** Sets a new password for another user and signs them out everywhere. */
export async function resetUserPassword(_: ActionState, formData: FormData): Promise<ActionState> {
  const lang = langFrom(formData);
  const me = await requirePermission(lang, "users.manage");
  const U = t(lang).users;
  const id = str(formData, "id");
  const pw = password(formData, "password");
  if (!UUID_RE.test(id) || id === me.id) return { error: U.notAllowed };
  const weak = passwordProblem(pw);
  if (weak) return { error: weak === "long" ? U.passwordLong : U.passwordShort };
  const target = await targetOf(id);
  if (!target || !canGrant(me, target)) return { error: U.notAllowed };
  const db = await getDb();
  await db
    .update(schema.users)
    .set({ passwordHash: await bcrypt.hash(pw, 10), sessionVersion: sql`${schema.users.sessionVersion} + 1` })
    .where(eq(schema.users.id, id));
  await endUserSessions(id);
  await audit("user.resetPassword", { type: "user", id, label: target.email });
  return {};
}

/** Any signed-in user changes their own password (needs the current one). Other sessions are signed out. */
export async function changeOwnPassword(_: ActionState, formData: FormData): Promise<ActionState> {
  const lang = langFrom(formData);
  const me = await requireUser(lang);
  const U = t(lang).users;
  const current = password(formData, "current");
  const pw = password(formData, "password");
  const confirm = password(formData, "confirm");
  const weak = passwordProblem(pw);
  if (weak) return { error: weak === "long" ? U.passwordLong : U.passwordShort };
  if (pw !== confirm) return { error: U.passwordMismatch };
  const db = await getDb();
  const [row] = await db.select({ hash: schema.users.passwordHash }).from(schema.users).where(eq(schema.users.id, me.id)).limit(1);
  if (!row || !(await bcrypt.compare(current, row.hash))) return { error: U.currentWrong };
  const [updated] = await db
    .update(schema.users)
    .set({ passwordHash: await bcrypt.hash(pw, 10), sessionVersion: sql`${schema.users.sessionVersion} + 1` })
    .where(eq(schema.users.id, me.id))
    .returning({ version: schema.users.sessionVersion });
  // Sign out every other browser, and give this one a fresh session.
  await endUserSessions(me.id);
  await createSession(me.id, updated.version, await currentMode());
  await audit("user.changeOwnPassword", { type: "user", id: me.id, label: me.email });
  return {};
}
