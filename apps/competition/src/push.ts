/**
 * Web push for this device (spec 4.8): one subscription per device and account, used for every notification
 * (competition events and live on-deck alerts). Allowing notifications in the browser is the only switch.
 * The browser APIs are passed in so the logic can be tested without a browser.
 */

export interface PushApi {
  /** Whether this browser can receive background notifications at all. */
  supported: boolean;
  permission(): NotificationPermission;
  requestPermission(): Promise<NotificationPermission>;
  /** The service worker's push manager, or null when no service worker is registered (e.g. in dev). */
  pushManager(): Promise<PushManager | null>;
}

export interface PushServer {
  pushPublicKey(): Promise<string>;
  savePushSubscription(subscription: { endpoint: string; keys: { p256dh: string; auth: string } }): Promise<unknown>;
  removePushSubscription(endpoint: string): Promise<unknown>;
}

/** `no-worker`: the browser could, but the app runs without its service worker (dev, or not over HTTPS). */
export type PushState = "unsupported" | "no-worker" | "denied" | "on" | "off";

export function browserPushApi(): PushApi {
  const supported = typeof navigator !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  return {
    supported,
    permission: () => Notification.permission,
    requestPermission: () => Notification.requestPermission(),
    pushManager: async () => (await navigator.serviceWorker.getRegistration())?.pushManager ?? null,
  };
}

export async function pushState(api: PushApi): Promise<PushState> {
  if (!api.supported) {
    return "unsupported";
  }
  const manager = await api.pushManager();
  if (!manager) {
    return "no-worker";
  }
  if (api.permission() === "denied") {
    return "denied";
  }
  return (await manager.getSubscription()) ? "on" : "off";
}

/** Asks permission, subscribes this device and stores it on the account. Resolves the resulting state. */
export async function enablePush(api: PushApi, server: PushServer, failedText: string): Promise<PushState> {
  if (!api.supported) {
    return "unsupported";
  }
  const manager = await api.pushManager();
  if (!manager) {
    return "no-worker";
  }
  const permission = await api.requestPermission();
  if (permission !== "granted") {
    return permission === "denied" ? "denied" : "off";
  }
  const key = await server.pushPublicKey();
  const subscription = (await manager.getSubscription()) ?? (await manager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeApplicationServerKey(key) }));
  const keys = subscription.toJSON().keys;
  if (!keys?.p256dh || !keys.auth) {
    throw new Error(failedText);
  }
  try {
    await server.savePushSubscription({ endpoint: subscription.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } });
  } catch (error) {
    await subscription.unsubscribe();
    throw error;
  }
  return "on";
}

/** Removes this device from the account and unsubscribes it. */
export async function disablePush(api: PushApi, server: PushServer): Promise<PushState> {
  const manager = await api.pushManager();
  const subscription = manager ? await manager.getSubscription() : null;
  if (subscription) {
    await server.removePushSubscription(subscription.endpoint);
    await subscription.unsubscribe();
  }
  return pushState(api);
}

export function decodeApplicationServerKey(key: string): Uint8Array<ArrayBuffer> {
  const standard = key.replace(/-/g, "+").replace(/_/g, "/");
  const bytes = atob(standard.padEnd(Math.ceil(standard.length / 4) * 4, "="));
  const decoded = new Uint8Array(new ArrayBuffer(bytes.length));
  for (let index = 0; index < bytes.length; index += 1) decoded[index] = bytes.charCodeAt(index);
  return decoded;
}

export interface PushPanelTexts {
  title: string;
  info: string;
  enabled: string;
  unsupported: string;
  noWorker: string;
  denied: string;
  enable: string;
  disable: string;
  failed: string;
}

/**
 * A panel with the device's notification state and an on/off button. Returns the element and a function that
 * removes its listener. Errors (e.g. no push service configured) show under the button.
 */
export function pushSettingsPanel(server: PushServer, texts: PushPanelTexts, api: PushApi = browserPushApi()): { element: HTMLElement; dispose(): void } {
  const element = document.createElement("section");
  element.className = "panel push-settings";
  element.innerHTML = `<div><strong data-push-title></strong><p class="muted" data-push-status></p></div>
    <button type="button" data-push></button>
    <p class="error" data-push-error role="alert" hidden></p>`;
  element.querySelector<HTMLElement>("[data-push-title]")!.textContent = texts.title;
  const status = element.querySelector<HTMLElement>("[data-push-status]")!;
  const button = element.querySelector<HTMLButtonElement>("[data-push]")!;
  const error = element.querySelector<HTMLElement>("[data-push-error]")!;
  let state: PushState = "off";

  const show = (next: PushState) => {
    state = next;
    status.textContent = { unsupported: texts.unsupported, "no-worker": texts.noWorker, denied: texts.denied, on: texts.enabled, off: texts.info }[next];
    button.textContent = next === "on" ? texts.disable : texts.enable;
    button.disabled = next === "unsupported" || next === "no-worker" || next === "denied";
  };
  const showError = (caught: unknown) => {
    error.textContent = caught instanceof Error ? caught.message : String(caught);
    error.hidden = false;
  };

  const toggle = async () => {
    button.disabled = true;
    error.hidden = true;
    try {
      show(state === "on" ? await disablePush(api, server) : await enablePush(api, server, texts.failed));
    } catch (caught) {
      showError(caught);
      show(await pushState(api).catch(() => state));
    }
  };
  const onClick = () => void toggle();
  button.addEventListener("click", onClick);
  show("off");
  button.disabled = true;
  void pushState(api).then(show, (caught: unknown) => {
    showError(caught);
    show("unsupported");
  });
  return { element, dispose: () => button.removeEventListener("click", onClick) };
}
