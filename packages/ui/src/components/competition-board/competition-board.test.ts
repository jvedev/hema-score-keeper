import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLocale } from "../../i18n/i18n.js";
import type { CompetitionBoardView } from "../../models/competition-views.js";
import "./competition-board.js";
import type { CompetitionBoard } from "./competition-board.js";

function boardView(overrides: Partial<CompetitionBoardView> = {}): CompetitionBoardView {
  return {
    canPost: true,
    posts: [
      {
        id: "p2",
        audience: "PUBLIC",
        body: "Finals on <Sunday>\nat 14:00",
        pinned: true,
        author: { userId: "anna", name: "Anna de Vries" },
        createdAt: "2026-10-15T19:00:00.000Z",
      },
      {
        id: "p1",
        audience: "PARTICIPANTS",
        body: "Bring your own mask.",
        pinned: false,
        author: null,
        createdAt: "2026-10-14T19:00:00.000Z",
      },
    ],
    ...overrides,
  };
}

let element: CompetitionBoard;
let events: Array<{ type: string; detail: unknown }>;
const $ = <T extends Element = HTMLElement>(selector: string) => element.shadowRoot!.querySelector<T>(selector);
const $$ = (selector: string) => [...element.shadowRoot!.querySelectorAll<HTMLElement>(selector)];

beforeEach(() => {
  events = [];
  element = document.createElement("competition-board");
  for (const type of ["board-post-submitted", "board-pin-requested", "board-delete-requested"]) {
    element.addEventListener(type, (event) => events.push({ type, detail: (event as CustomEvent).detail }));
  }
  element.board = boardView();
  document.body.appendChild(element);
});

afterEach(() => {
  element.remove();
  setLocale("en");
});

describe("competition-board", () => {
  it("shows posts in the given order with pin and audience labels, text escaped and line breaks kept", () => {
    const posts = $$(".post");
    expect(posts).toHaveLength(2);
    expect(posts[0]!.classList.contains("pinned")).toBe(true);
    expect(posts[0]!.querySelector(".pin-label")!.textContent).toContain("Pinned");
    expect(posts[0]!.querySelector(".audience")!.textContent).toBe("Public");
    expect(posts[1]!.querySelector(".audience")!.textContent).toBe("Participants");
    expect(posts[0]!.querySelector(".body")!.textContent).toBe("Finals on <Sunday>\nat 14:00");
    expect(posts[0]!.querySelector(".author")!.textContent).toContain("Anna de Vries");
  });

  it("has no form and no manage buttons without the manage attribute", () => {
    expect($("form")).toBeNull();
    expect($("button.pin")).toBeNull();
    expect($("button.delete")).toBeNull();
  });

  it("says so when there are no posts", () => {
    element.board = boardView({ posts: [] });
    expect($(".empty")!.textContent).toContain("No posts yet");
  });

  describe("managed (admin app)", () => {
    beforeEach(() => {
      element.setAttribute("manage", "");
    });

    it("posts for the chosen audience, trimmed", () => {
      $<HTMLTextAreaElement>("textarea")!.value = "  New schedule  ";
      $<HTMLInputElement>('input[value="PUBLIC"]')!.checked = true;
      $<HTMLButtonElement>("button.post-submit")!.click();
      expect(events).toEqual([{ type: "board-post-submitted", detail: { audience: "PUBLIC", body: "New schedule" } }]);
    });

    it("defaults to participants and ignores an empty text", () => {
      $<HTMLButtonElement>("button.post-submit")!.click();
      expect(events).toEqual([]);
      $<HTMLTextAreaElement>("textarea")!.value = "Hi";
      $<HTMLButtonElement>("button.post-submit")!.click();
      expect(events[0]!.detail).toEqual({ audience: "PARTICIPANTS", body: "Hi" });
    });

    it("pins, unpins and deletes", () => {
      $$("button.pin")[0]!.click();
      $$("button.pin")[1]!.click();
      $$("button.delete")[1]!.click();
      expect(events).toEqual([
        { type: "board-pin-requested", detail: { postId: "p2", pinned: false } },
        { type: "board-pin-requested", detail: { postId: "p1", pinned: true } },
        { type: "board-delete-requested", detail: { postId: "p1" } },
      ]);
    });

    it("hides the form when the reader may not post", () => {
      element.board = boardView({ canPost: false });
      expect($("form")).toBeNull();
      expect($("button.pin")).toBeNull();
    });

    it("keeps the draft over a redraw and clears it on request", () => {
      $<HTMLTextAreaElement>("textarea")!.value = "Draft";
      element.board = boardView();
      expect($<HTMLTextAreaElement>("textarea")!.value).toBe("Draft");
      element.clearComposer();
      expect($<HTMLTextAreaElement>("textarea")!.value).toBe("");
    });
  });

  it("speaks Dutch", () => {
    setLocale("nl");
    expect($(".post .audience")!.textContent).toBe("Openbaar");
  });
});
