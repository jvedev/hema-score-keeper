import type { ApiDisplays, ApiDisplayScreen, ApiEvent } from "@hema/event-admin-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../../i18n/i18n.js";
import "./displays-view.js";
import type { DisplaysApi, DisplaysView } from "./displays-view.js";

const NOW = Date.parse("2026-11-21T12:00:00.000Z");

function screen(patch: Partial<ApiDisplayScreen> = {}): ApiDisplayScreen {
  return {
    id: "s1",
    eventId: "ev1",
    name: "Ring 1 board",
    kind: "HALL",
    arenaId: "a1",
    arenaName: "Ring 1",
    token: "tok-1",
    settings: {},
    lastSeenAt: new Date(NOW - 20_000).toISOString(),
    createdAt: "2026-11-21T09:00:00.000Z",
    rules: {},
    ...patch,
  };
}

function displays(): ApiDisplays {
  return {
    screens: [screen(), screen({ id: "s2", name: "OBS ring 1", kind: "OVERLAY", token: "tok-2", lastSeenAt: new Date(NOW - 120_000).toISOString() }), screen({ id: "s3", name: "Hall", arenaId: null, arenaName: null, token: "tok-3", lastSeenAt: null })],
    views: [],
    collections: [],
    logos: [{ id: "l1", fileName: "club.png", contentType: "image/png", bytes: 1200, createdAt: "2026-11-21T09:00:00.000Z", url: "/api/v1/logos/l1" }],
  };
}

class FakeApi implements DisplaysApi {
  calls: string[] = [];
  bodies: unknown[] = [];
  getEvent = vi.fn(async () => ({ id: "ev1", eventName: "Cup", arenas: [{ id: "a1", eventId: "ev1", name: "Ring 1" }, { id: "a2", eventId: "ev1", name: "Ring 2" }] }) as unknown as ApiEvent);
  getDisplays = vi.fn(async () => displays());
  createDisplayScreen = vi.fn(async (eventId: string, body: { name: string; kind: "HALL" | "OVERLAY"; arenaId: string | null }) => {
    this.calls.push(`create ${eventId}`);
    this.bodies.push(body);
    return screen({ id: "new", ...body });
  });
  updateDisplayScreen = vi.fn(async (id: string, body: object) => {
    this.calls.push(`update ${id}`);
    this.bodies.push(body);
    return screen({ id });
  });
  deleteDisplayScreen = vi.fn(async (id: string) => void this.calls.push(`delete ${id}`));
  rotateDisplayScreenToken = vi.fn(async (id: string) => {
    this.calls.push(`rotate ${id}`);
    return screen({ id, token: "tok-new" });
  });
  uploadLogo = vi.fn(async (eventId: string, file: Blob, fileName: string) => {
    this.calls.push(`upload ${eventId} ${fileName}`);
    return { id: "l2", fileName, contentType: file.type, bytes: file.size, createdAt: "", url: "/api/v1/logos/l2" };
  });
  deleteLogo = vi.fn(async (id: string) => void this.calls.push(`delete-logo ${id}`));
}

let api: FakeApi;
let view: DisplaysView;

async function mount(): Promise<void> {
  view = document.createElement("displays-view") as DisplaysView;
  view.api = api;
  view.now = () => NOW;
  view.setAttribute("display-url", "https://hema.example/display");
  view.setAttribute("event-id", "ev1");
  document.body.append(view);
  await vi.waitFor(() => expect(view.shadowRoot!.querySelectorAll(".screen-row")).toHaveLength(3));
}

const $ = <T extends Element = HTMLElement>(selector: string) => view.shadowRoot!.querySelector<T>(selector);
const $$ = <T extends Element = HTMLElement>(selector: string) => [...view.shadowRoot!.querySelectorAll<T>(selector)];

describe("<displays-view>", () => {
  beforeEach(async () => {
    setLocale("en");
    api = new FakeApi();
    await mount();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it("lists screens with connected state", () => {
    const rows = $$(".screen-row");
    expect(rows[0]!.textContent).toContain("Ring 1 board");
    expect(rows[0]!.querySelector(".screen-status")!.classList.contains("connected")).toBe(true);
    expect(rows[0]!.textContent).toContain("Connected");
    expect(rows[1]!.querySelector(".screen-status")!.classList.contains("connected")).toBe(false);
    expect(rows[1]!.textContent).toContain("Overlay");
    expect(rows[2]!.textContent).toContain("Free (label only)");
    expect(rows[2]!.textContent).toContain("Never");
    expect(rows[0]!.querySelector("invite-share")!.getAttribute("link")).toBe("https://hema.example/display/tok-1");
  });

  it("add screen sends name, kind and arena", async () => {
    $<HTMLInputElement>(".add-form [name=name]")!.value = "Ring 2 board";
    $<HTMLSelectElement>(".add-form [name=kind]")!.value = "OVERLAY";
    $<HTMLSelectElement>(".add-form [name=arenaId]")!.value = "a2";
    $<HTMLFormElement>(".add-form")!.requestSubmit();
    await vi.waitFor(() => expect(api.calls).toEqual(["create ev1"]));
    expect(api.bodies[0]).toEqual({ name: "Ring 2 board", kind: "OVERLAY", arenaId: "a2" });
    await vi.waitFor(() => expect(api.getDisplays).toHaveBeenCalledTimes(2));
  });

  it("a free screen sends no arena", async () => {
    $<HTMLInputElement>(".add-form [name=name]")!.value = "Hall 2";
    $<HTMLSelectElement>(".add-form [name=arenaId]")!.value = "";
    $<HTMLFormElement>(".add-form")!.requestSubmit();
    await vi.waitFor(() => expect(api.bodies[0]).toEqual({ name: "Hall 2", kind: "HALL", arenaId: null }));
  });

  it("regenerate asks for confirmation", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    $$<HTMLButtonElement>(".screen-row")[0]!.querySelector<HTMLButtonElement>("button.rotate")!.click();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(api.calls).toEqual([]);
    $$<HTMLButtonElement>(".screen-row")[0]!.querySelector<HTMLButtonElement>("button.rotate")!.click();
    await vi.waitFor(() => expect(api.calls).toEqual(["rotate s1"]));
  });

  it("delete asks for confirmation", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    $$(".screen-row")[1]!.querySelector<HTMLButtonElement>("button.delete")!.click();
    await vi.waitFor(() => expect(api.calls).toEqual(["delete s2"]));
  });

  it("rename saves name and ring", async () => {
    const row = $$(".screen-row")[0]!;
    row.querySelector<HTMLButtonElement>("button.edit")!.click();
    const form = $<HTMLFormElement>(".edit-form")!;
    form.querySelector<HTMLInputElement>("[name=name]")!.value = "Main ring";
    form.querySelector<HTMLSelectElement>("[name=arenaId]")!.value = "";
    form.requestSubmit();
    await vi.waitFor(() => expect(api.calls).toEqual(["update s1"]));
    expect(api.bodies[0]).toEqual({ name: "Main ring", arenaId: null });
  });

  it("logo upload refuses svg before sending", async () => {
    const input = $<HTMLInputElement>("input.logo-file")!;
    const svg = new File(["<svg></svg>"], "logo.svg", { type: "image/svg+xml" });
    Object.defineProperty(input, "files", { value: [svg], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect($(".logo-error")!.textContent).toContain("PNG, JPEG or WebP"));
    expect(api.uploadLogo).not.toHaveBeenCalled();
  });

  it("logo upload refuses a file over 2 MB before sending", async () => {
    const input = $<HTMLInputElement>("input.logo-file")!;
    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], "big.png", { type: "image/png" });
    Object.defineProperty(input, "files", { value: [big], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect($(".logo-error")!.textContent).toContain("2 MB"));
    expect(api.uploadLogo).not.toHaveBeenCalled();
  });

  it("uploads a png and deletes a logo", async () => {
    const input = $<HTMLInputElement>("input.logo-file")!;
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "club.png", { type: "image/png" });
    Object.defineProperty(input, "files", { value: [png], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(api.calls).toEqual(["upload ev1 club.png"]));
    // The page reloads after the upload; the next action waits for that.
    await vi.waitFor(() => expect(api.getDisplays).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    $<HTMLButtonElement>(".logo button.delete-logo")!.click();
    await vi.waitFor(() => expect(api.calls).toContain("delete-logo l1"));
    expect($<HTMLImageElement>(".logo img")!.getAttribute("src")).toBe("/api/v1/logos/l1");
  });
});
