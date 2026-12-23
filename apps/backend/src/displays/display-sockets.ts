import type { FastifyInstance } from "fastify";
import type { Kysely } from "kysely";
import type { BackendDatabase } from "../db.js";
import { displayData } from "./display-data.js";

/**
 * The open screens (plan 2026-12-23 phase 9 decision 7). A screen polls its data every second; over this socket it
 * gets the same data at once when somebody changes what it shows. A WebSocket, because a browser allows only six open
 * HTTP connections to a server and one computer may show more screens than that.
 */

interface ScreenSocket {
  readyState: number;
  send(message: string): void;
  close(): void;
  on(event: "close", listener: () => void): void;
}

const sockets = new Map<string, Set<ScreenSocket>>();

/** Sends these screens what they show now. Call it after the transaction. */
export async function pushScreens(database: Kysely<BackendDatabase>, screenIds: readonly string[], now: Date): Promise<void> {
  await Promise.all(
    screenIds.map(async (id) => {
      const open = [...(sockets.get(id) ?? [])].filter((socket) => socket.readyState === 1);
      if (open.length === 0) return;
      const data = await database.transaction().execute(async (trx) => {
        const screen = await trx.selectFrom("DisplayScreen").selectAll().where("id", "=", id).executeTakeFirst();
        return screen ? displayData(trx, screen, now) : null;
      });
      if (!data) return;
      const message = JSON.stringify({ type: "data", data });
      for (const socket of open) {
        try {
          socket.send(message);
        } catch {
          // A socket that just closed: the screen's next poll brings the same data.
        }
      }
    }),
  );
}

/** The screen was deleted or got a new link: the old link must not hear anything any more. */
export function closeScreenSockets(screenId: string): void {
  for (const socket of sockets.get(screenId) ?? []) socket.close();
}

export function registerDisplaySocket(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  app.register(async (fastify) => {
    fastify.get("/ws/display/:token", { websocket: true }, async (raw, request) => {
      const socket = raw as unknown as ScreenSocket;
      const { token } = request.params as { token: string };
      const screen = await database.selectFrom("DisplayScreen").select("id").where("token", "=", token).executeTakeFirst();
      if (!screen) {
        socket.close();
        return;
      }
      if (socket.readyState !== 1) return;
      const own = sockets.get(screen.id) ?? new Set();
      sockets.set(screen.id, own.add(socket));
      socket.on("close", () => {
        own.delete(socket);
        if (own.size === 0 && sockets.get(screen.id) === own) sockets.delete(screen.id);
      });
    });
  });
}
