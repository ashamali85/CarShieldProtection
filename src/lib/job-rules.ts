import type { JobStatus } from "@/db/schema";

/** Materials are recorded during the work; afterwards (quality check, ready, delivered) only an Admin may correct them. Pure module. */
export function materialsEditable(user: { isAdmin: boolean }, status: JobStatus): boolean {
  if (status === "in_progress") return true;
  return user.isAdmin && (status === "quality_check" || status === "completed" || status === "delivered");
}
