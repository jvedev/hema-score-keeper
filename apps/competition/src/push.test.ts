import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodeApplicationServerKey, disablePush, enablePush, pushState, type PushApi, type PushServer } from "./push";

interface FakeSubscription {
  endpoint: string;
  unsubscribe: ReturnType<typeof vi.fn>;
  toJSON(): { keys?: { p256dh?: string; auth?: string } };
}

let subscription: FakeSubscription | null;
let permission: NotificationPermission;
let requested: NotificationPermission;
let api: PushApi;
let server: PushServer & { saved: unknown[]; removed: string[] };
let subscribe: ReturnType<typeof vi.fn>;

function fakeSubscription(keys: { p256dh?: string; auth?: string } = { p256dh: "p", auth: "a" }): FakeSubscription {
  return { endpoint: "https://fcm.googleapis.com/device-1", unsubscribe: vi.fn(async () => { subscription = null; return true; }), toJSON: () => ({ keys }) };
}

beforeEach(() => {
  subscription = null;
  permission = "default";
  requested = "granted";
  subscribe = vi.fn(async () => {
    subscription = fakeSubscription();
    return subscription;
  });
  const manager = { getSubscription: async () => subscription, subscribe } as unknown as PushManager;
  api = {
    supported: true,
    permission: () => permission,
    requestPermission: async () => {
      permission = requested;
      return requested;
    },
    pushManager: async () => manager,
  };
  const saved: unknown[] = [];
  const removed: string[] = [];
  server = {
    saved,
    removed,
    pushPublicKey: async () => "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U",
    savePushSubscription: async (input) => {
      saved.push(input);
    },
    removePushSubscription: async (endpoint) => {
      removed.push(endpoint);
    },
  };
});

describe("push on this device", () => {
  it("reports unsupported browsers and missing service workers", async () => {
    expect(await pushState({ ...api, supported: false })).toBe("unsupported");
    expect(await pushState({ ...api, pushManager: async () => null })).toBe("no-worker");
    expect(await enablePush({ ...api, pushManager: async () => null }, server, "failed")).toBe("no-worker");
  });

  it("reports blocked, off and on", async () => {
    permission = "denied";
    expect(await pushState(api)).toBe("denied");
    permission = "granted";
    expect(await pushState(api)).toBe("off");
    subscription = fakeSubscription();
    expect(await pushState(api)).toBe("on");
  });

  it("asks permission, subscribes with the server key and stores the subscription", async () => {
    expect(await enablePush(api, server, "failed")).toBe("on");
    expect(subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }));
    expect(server.saved).toEqual([{ endpoint: "https://fcm.googleapis.com/device-1", keys: { p256dh: "p", auth: "a" } }]);
  });

  it("reuses an existing subscription (e.g. made for a live tournament)", async () => {
    subscription = fakeSubscription();
    await enablePush(api, server, "failed");
    expect(subscribe).not.toHaveBeenCalled();
    expect(server.saved).toHaveLength(1);
  });

  it("stops when permission is not granted", async () => {
    requested = "denied";
    expect(await enablePush(api, server, "failed")).toBe("denied");
    requested = "default";
    expect(await enablePush(api, server, "failed")).toBe("off");
    expect(server.saved).toEqual([]);
  });

  it("unsubscribes again when the server refuses to store it", async () => {
    server.savePushSubscription = async () => {
      throw new Error("Push notifications are not configured.");
    };
    await expect(enablePush(api, server, "failed")).rejects.toThrow("not configured");
    expect(subscription).toBeNull();
  });

  it("fails clearly without subscription keys", async () => {
    subscribe.mockImplementation(async () => (subscription = fakeSubscription({})));
    await expect(enablePush(api, server, "No keys")).rejects.toThrow("No keys");
  });

  it("removes the device from the account and unsubscribes", async () => {
    permission = "granted";
    subscription = fakeSubscription();
    expect(await disablePush(api, server)).toBe("off");
    expect(server.removed).toEqual(["https://fcm.googleapis.com/device-1"]);
  });

  it("decodes a base64url VAPID key", () => {
    expect([...decodeApplicationServerKey("AQID_-8")]).toEqual([1, 2, 3, 255, 239]);
  });
});
