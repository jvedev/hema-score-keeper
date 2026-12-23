import type { FastifyInstance } from "fastify";
import type { Kysely } from "kysely";
import { verifyJwt } from "../auth.js";
import type { BackendDatabase } from "../db.js";

/**
 * The open apps of each person (plan 2026-12-23 phase 8 decision 10). A socket signs in with its first message
 * (`{type: "auth", token}`), so the token is never in an address or a log. It only ever hears that something changed;
 * what changed is read through the API.
 */

const AUTH_TIMEOUT_MS = 10_000;

interface UserSocket {
  readyState: number;
  send(message: string): void;
  close(): void;
  on(event: "message", listener: (raw: unknown) => void): void;
  on(event: "close", listener: () => void): void;
}

const sockets = new Map<string, Set<UserSocket>>();

/** Tells the open apps of these people to read their messages again. Call it after the transaction. */
export function nudgeUsers(userIds: Iterable<string>): void {
  for (const userId of new Set(userIds)) {
    for (const socket of sockets.get(userId) ?? []) {
      if (socket.readyState !== 1) continue;
      try {
        socket.send(JSON.stringify({ type: "messages" }));
      } catch {
        // A socket that just closed: the app reads its messages when it reconnects.
      }
    }
  }
}

export function registerUserSocket(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  app.register(async (fastify) => {
    fastify.get("/ws/me", { websocket: true }, (raw) => {
      const socket = raw as unknown as UserSocket;
      let userId: string | null = null;
      const timer = setTimeout(() => {
        if (userId === null) socket.close();
      }, AUTH_TIMEOUT_MS);
      timer.unref?.();
      const signIn = async (text: string): Promise<void> => {
        const message = JSON.parse(text) as { type?: unknown; token?: unknown };
        if (message.type !== "auth" || typeof message.token !== "string") throw new Error("Sign in first.");
        const claims = verifyJwt(message.token, "access");
        const user = await database.selectFrom("User").select("id").where("id", "=", claims.sub).executeTakeFirst();
        if (!user) throw new Error("Unknown user.");
        if (socket.readyState !== 1 || userId !== null) return;
        userId = user.id;
        sockets.set(userId, (sockets.get(userId) ?? new Set()).add(socket));
        socket.send(JSON.stringify({ type: "ready" }));
      };
      socket.on("message", (data) => {
        if (userId !== null) return;
        void signIn(String(data)).catch(() => socket.close());
      });
      socket.on("close", () => {
        clearTimeout(timer);
        if (userId === null) return;
        const own = sockets.get(userId);
        own?.delete(socket);
        if (own?.size === 0) sockets.delete(userId);
      });
    });
  });
}
