import type { DbExecutor } from "../db.js";

/** A username from the name, made unique with a number ("Ann Smith", "Ann Smith 2", ...); `ownerId` may keep theirs. */
export async function uniqueUsername(executor: DbExecutor, name: string, ownerId?: string): Promise<string> {
  for (let number = 1; ; number += 1) {
    const candidate = number === 1 ? name : `${name} ${number}`;
    const holder = await executor.selectFrom("User").select("id").where("username", "=", candidate).executeTakeFirst();
    if (!holder || holder.id === ownerId) return candidate;
  }
}
