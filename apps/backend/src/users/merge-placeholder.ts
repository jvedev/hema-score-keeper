import { sql, type Transaction } from "kysely";
import type { BackendDatabase } from "../db.js";
import { HttpError, isSqliteConstraintError } from "../http.js";

/**
 * Rows that belong to the placeholder's own login and profile, not to the person's Event history: they are dropped,
 * not moved (plan 2026-12-20 decision 4). A placeholder has no password, so it has no real sessions or tokens anyway.
 */
const DROPPED_WITH_PLACEHOLDER = ["UserSession", "EnrollmentToken", "PasswordResetToken", "LivePushSubscription", "Skill"] as const;

interface ForeignKeyRow {
  table: string;
  from: string;
  to: string | null;
}

/** Every (table, column) that references `User.id`, read from the live schema so new tables are covered by themselves. */
async function columnsReferencingUser(trx: Transaction<BackendDatabase>): Promise<Array<{ table: string; column: string }>> {
  const tables = await sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`.execute(trx);
  const columns: Array<{ table: string; column: string }> = [];
  for (const { name } of tables.rows) {
    const keys = await sql<ForeignKeyRow>`SELECT * FROM pragma_foreign_key_list(${name})`.execute(trx);
    for (const key of keys.rows) {
      if (key.table === "User" && (key.to === null || key.to === "id")) columns.push({ table: name, column: key.from });
    }
  }
  return columns;
}

/**
 * Merges an admin-made placeholder User (no password) into a real account, inside the caller's transaction: every
 * column that references the placeholder now references the account, the placeholder's own login rows are dropped and
 * the placeholder is deleted. A unique clash (the account already takes part in the same Event, tournament,
 * competition or phase) throws 409 ALREADY_PARTICIPANT; the caller's transaction then rolls everything back.
 */
export async function mergePlaceholderInto(trx: Transaction<BackendDatabase>, placeholderId: string, accountId: string): Promise<void> {
  if (placeholderId === accountId) return;
  for (const table of DROPPED_WITH_PLACEHOLDER) {
    await trx.deleteFrom(table).where("userId", "=", placeholderId).execute();
  }
  for (const { table, column } of await columnsReferencingUser(trx)) {
    try {
      await sql`UPDATE ${sql.table(table)} SET ${sql.ref(column)} = ${accountId} WHERE ${sql.ref(column)} = ${placeholderId}`.execute(trx);
    } catch (error) {
      if (isSqliteConstraintError(error) && (error.code === "SQLITE_CONSTRAINT_UNIQUE" || error.code === "SQLITE_CONSTRAINT_PRIMARYKEY")) {
        throw new HttpError(409, "This account already takes part in the same event, tournament or competition.", undefined, {
          reason: "ALREADY_PARTICIPANT",
        });
      }
      throw error;
    }
  }
  await trx.deleteFrom("User").where("id", "=", placeholderId).execute();
}
