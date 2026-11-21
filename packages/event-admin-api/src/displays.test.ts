import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApiClient } from "./index";

interface Call {
  url: string;
  method: string;
  contentType: string | null;
  body: unknown;
}

let calls: Call[];

beforeEach(() => {
  calls = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    const contentType = headers.get("Content-Type");
    const body = init.body === undefined ? undefined : contentType === "application/json" ? JSON.parse(String(init.body)) : init.body;
    calls.push({ url, method: init.method ?? "GET", contentType, body });
    return init.method === "DELETE" ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("display api calls", () => {
  const api = createApiClient("/test-api");

  it("reads the Event's displays", async () => {
    await api.getDisplays("ev 1");
    expect(calls).toEqual([{ url: "/test-api/events/ev%201/displays", method: "GET", contentType: null, body: undefined }]);
  });

  it("creates, updates, rotates and deletes a screen", async () => {
    await api.createDisplayScreen("ev1", { name: "Ring 1", kind: "HALL", arenaId: "a1" });
    await api.updateDisplayScreen("s1", { name: "Hall", arenaId: null });
    await api.rotateDisplayScreenToken("s1");
    await api.deleteDisplayScreen("s1");
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      "POST /test-api/events/ev1/display-screens",
      "PATCH /test-api/display-screens/s1",
      "POST /test-api/display-screens/s1/rotate-token",
      "DELETE /test-api/display-screens/s1",
    ]);
    expect(calls[0]!.body).toEqual({ name: "Ring 1", kind: "HALL", arenaId: "a1" });
    expect(calls[1]!.body).toEqual({ name: "Hall", arenaId: null });
  });

  it("uploads a logo as the raw file with its own type, and deletes one", async () => {
    const file = new Blob([new Uint8Array([0x89, 0x50])], { type: "image/png" });
    await api.uploadLogo("ev1", file, "club logo.png");
    await api.deleteLogo("l1");
    expect(calls[0]).toMatchObject({ method: "POST", url: "/test-api/events/ev1/logos?fileName=club%20logo.png", contentType: "image/png" });
    expect(calls[0]!.body).toBe(file);
    expect(`${calls[1]!.method} ${calls[1]!.url}`).toBe("DELETE /test-api/logos/l1");
  });
});
