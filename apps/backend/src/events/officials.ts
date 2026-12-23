import type { AccessUser } from "../access-user.js";
import type { DbExecutor } from "../db.js";
import { isEventAdmin } from "./access.js";
import { hasEventRole } from "./event-roles.js";

/** Replacing an official: Event admins and the volunteer coordinator (spec 2026-12-08 section 3.5b). */
export async function mayReplaceOfficials(executor: DbExecutor, eventId: string, user: AccessUser): Promise<boolean> {
  return (await isEventAdmin(executor, eventId, user)) || (await hasEventRole(executor, eventId, user.id, ["VOLUNTEER_COORDINATOR"]));
}
