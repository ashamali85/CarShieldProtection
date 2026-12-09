"use server";

import { refresh } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { dbFor, schema, trainingEnabled } from "@/db";
import { legacyRole } from "@/lib/roles";
import { requireUser } from "@/lib/auth";
import { currentMode } from "@/lib/session-token";
import { refreshTrainingCopy } from "@/lib/training";
import { audit } from "@/lib/audit";
import type { ActionState } from "@/components/forms";
import { langFrom, str, t, UUID_RE } from "./helpers";

/** Admins of the real shop only: replaces the training copy with today's live data. */
export async function refreshTraining(_: ActionState, formData: FormData): Promise<ActionState> {
  const lang = langFrom(formData);
  const me = await requireUser(lang);
  const T = t(lang).training;
  if (!me.isAdmin || (await currentMode()) !== "live" || !trainingEnabled()) return { error: t(lang).users.notAllowed };
  try {
    const anonymize = formData.get("anonymize") === "on";
    const r = await refreshTrainingCopy({ anonymize });
    await audit("training.refresh", null, { anonymize, rows: r.rows });
  } catch {
    return { error: T.refreshFailed };
  }
  refresh();
  return {};
}

/**
 * Admins of the real shop only: picks the role a demo account practises with (any role in the
 * training copy, Admin included). The account is signed out so the new role applies at once.
 */
export async function setDemoRole(_: ActionState, formData: FormData): Promise<ActionState> {
  const lang = langFrom(formData);
  const me = await requireUser(lang);
  const dict = t(lang);
  if (!me.isAdmin || (await currentMode()) !== "live" || !trainingEnabled()) return { error: dict.users.notAllowed };
  const id = str(formData, "id");
  const roleId = str(formData, "roleId");
  if (!UUID_RE.test(id) || !UUID_RE.test(roleId)) return { error: dict.users.notAllowed };
  const training = await dbFor("training");
  const [user] = await training
    .select({ email: schema.users.email, roleName: schema.roles.nameEn })
    .from(schema.users)
    .innerJoin(schema.roles, eq(schema.roles.id, schema.users.roleId))
    .where(and(eq(schema.users.id, id), eq(schema.users.active, true)))
    .limit(1);
  const [role] = await training.select().from(schema.roles).where(eq(schema.roles.id, roleId)).limit(1);
  if (!user || !role) return { error: dict.users.notAllowed };
  await training
    .update(schema.users)
    .set({ roleId, role: legacyRole(role), sessionVersion: sql`${schema.users.sessionVersion} + 1` })
    .where(eq(schema.users.id, id));
  await training.delete(schema.sessions).where(eq(schema.sessions.userId, id));
  // Recorded in the real shop's log: a real admin made this change.
  await audit("training.demoRole", { type: "user", label: user.email }, { role: [user.roleName, role.nameEn] });
  refresh();
  return {};
}
