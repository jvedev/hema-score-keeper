import type { FastifyInstance } from "fastify";
import type { Kysely } from "kysely";
import type { BackendDatabase } from "../db.js";

const rooms = new Map<string, Set<any>>();

export function broadcastToRing(ringId: string, message: string): void {
  const room = rooms.get(ringId);
  if (!room) return;
  for (const socket of room) {
    if (socket.readyState === 1) {
      try { socket.send(message); } catch { /* ignore */ }
    }
  }
}

async function ringIdForToken(db: Kysely<BackendDatabase>, token: string): Promise<string | null> {
  const row = await db
    .selectFrom("LiveRing")
    .select("id")
    .where((eb) => eb.or([eb("keeperToken", "=", token), eb("scoreboardToken", "=", token)]))
    .executeTakeFirst();
  return row?.id ?? null;
}

export function registerWebSocket(app: FastifyInstance, database: Kysely<BackendDatabase>): void {
  app.register(async function (fastify) {
    fastify.get("/ws/ring/:token", { websocket: true }, async (socket, request) => {
      const match = (request.url || "").match(/\/ws\/ring\/([^/?]+)/);
      const token = match && match[1] ? decodeURIComponent(match[1]) : "";
      const ringId = await ringIdForToken(database, token);
      if (!ringId) {
        try { socket.close(); } catch { /* ignore */ }
        return;
      }
      if (!rooms.has(ringId)) rooms.set(ringId, new Set());
      const room = rooms.get(ringId)!;
      room.add(socket);
      socket.on("message", (raw: any) => {
        const text = typeof raw === "string" ? raw : raw.toString();
        for (const other of room) {
          if (other !== socket && other.readyState === 1) {
            try { other.send(text); } catch { /* ignore */ }
          }
        }
      });
      socket.on("close", () => {
        room.delete(socket);
        if (room.size === 0) rooms.delete(ringId);
      });
    });
  });
}