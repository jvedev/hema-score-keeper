import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLocale } from "../../i18n/i18n.js";
import type { BoutChatView } from "../../models/competition-views.js";
import "./bout-chat.js";
import type { BoutChat } from "./bout-chat.js";

function chatView(overrides: Partial<BoutChatView> = {}): BoutChatView {
  return {
    open: true,
    readOnly: false,
    boutStatus: "OBJECTED",
    members: [
      { userId: "daan", name: "Daan Mulder", username: "daan", roles: ["FIGHTER"] },
      { userId: "tomas", name: "Tomas Kuiper", username: "tomas", roles: ["FIGHTER"] },
      { userId: "joris", name: "Joris Meijer", username: "joris", roles: ["REFEREE"] },
      { userId: "anna", name: "Anna de Vries", username: "anna", roles: ["ADMIN"] },
    ],
    messages: [
      {
        id: 1,
        kind: "SYSTEM",
        systemEvent: "OBJECTION",
        author: null,
        body: "Last exchange was a <double>",
        details: { side: "A", userId: "daan" },
        mentions: [],
        createdAt: "2026-10-15T19:00:00.000Z",
      },
      {
        id: 2,
        kind: "USER",
        systemEvent: null,
        author: { userId: "daan", name: "Daan Mulder" },
        body: "@anna the video shows it, ask @joris",
        details: null,
        mentions: [
          { userId: "anna", name: "Anna de Vries" },
          { userId: "joris", name: "Joris Meijer" },
        ],
        createdAt: "2026-10-15T19:05:00.000Z",
      },
      {
        id: 3,
        kind: "SYSTEM",
        systemEvent: "CORRECTED",
        author: null,
        body: "",
        details: { userId: "anna", from: { scoreA: 4, scoreB: 6, winnerSide: "B" }, to: { scoreA: 5, scoreB: 5, winnerSide: null } },
        mentions: [],
        createdAt: "2026-10-15T19:10:00.000Z",
      },
    ],
    ...overrides,
  };
}

let element: BoutChat;
let submitted: string[];
const $ = <T extends Element = HTMLElement>(selector: string) => element.shadowRoot!.querySelector<T>(selector);
const $$ = (selector: string) => [...element.shadowRoot!.querySelectorAll<HTMLElement>(selector)];

beforeEach(() => {
  submitted = [];
  element = document.createElement("bout-chat");
  element.addEventListener("chat-message-submitted", (event) => submitted.push(event.detail.body));
  element.currentUserId = "anna";
  element.chat = chatView();
  document.body.appendChild(element);
});

afterEach(() => {
  element.remove();
  setLocale("en");
});

describe("bout-chat", () => {
  it("shows system lines in words, with the reason escaped", () => {
    const lines = $$(".system").map((line) => line.textContent ?? "");
    expect(lines[0]).toContain("Daan Mulder objected");
    expect(lines[0]).toContain("Last exchange was a <double>");
    expect($(".system")!.innerHTML).not.toContain("<double>");
    expect(lines[1]).toContain("Anna de Vries corrected the score");
    expect(lines[1]).toContain("4–6");
    expect(lines[1]).toContain("5–5");
  });

  it("shows user messages with author and highlighted mentions, marking a mention of me", () => {
    const message = $(".message")!;
    expect(message.querySelector(".author")!.textContent).toContain("Daan Mulder");
    const mentions = [...message.querySelectorAll(".mention")].map((mention) => mention.textContent);
    expect(mentions).toEqual(["@anna", "@joris"]);
    expect(message.querySelector(".mention.me")!.textContent).toBe("@anna");
    expect(message.classList.contains("mentions-me")).toBe(true);
  });

  it("marks my own messages", () => {
    element.currentUserId = "daan";
    expect($(".message")!.classList.contains("mine")).toBe(true);
  });

  it("submits a trimmed message from the composer", () => {
    const input = $<HTMLTextAreaElement>("textarea")!;
    input.value = "  Looking into it  ";
    $<HTMLButtonElement>("button.send")!.click();
    expect(submitted).toEqual(["Looking into it"]);
    input.value = "   ";
    $<HTMLButtonElement>("button.send")!.click();
    expect(submitted).toHaveLength(1);
  });

  it("inserts a member's @username from the member list", () => {
    $<HTMLButtonElement>('button.member[data-username="joris"]')!.click();
    expect($<HTMLTextAreaElement>("textarea")!.value).toBe("@joris ");
  });

  it("clears the composer only when asked", () => {
    const input = $<HTMLTextAreaElement>("textarea")!;
    input.value = "Hi";
    element.chat = chatView();
    expect($<HTMLTextAreaElement>("textarea")!.value).toBe("Hi");
    element.clearComposer();
    expect($<HTMLTextAreaElement>("textarea")!.value).toBe("");
  });

  it("has no composer when read-only, and says why", () => {
    element.chat = chatView({ readOnly: true, boutStatus: "FINAL" });
    expect($("textarea")).toBeNull();
    expect($(".read-only")!.textContent).toContain("final");
    element.chat = chatView({ open: false, readOnly: true, boutStatus: "COUNTED", messages: [] });
    expect($(".read-only")!.textContent).toContain("objects");
  });

  it("speaks Dutch", () => {
    setLocale("nl");
    expect($(".system")!.textContent).toContain("maakte bezwaar");
  });
});

describe("connectBoutChat", () => {
  it("loads, posts, clears the composer and reloads; stops on request", async () => {
    const { connectBoutChat } = await import("./connect-bout-chat.js");
    const posted: string[] = [];
    let loads = 0;
    const stop = connectBoutChat(
      element,
      {
        load: async () => {
          loads += 1;
          return chatView();
        },
        post: async (body) => {
          posted.push(body);
        },
      },
      0,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(loads).toBe(1);
    const input = element.shadowRoot!.querySelector<HTMLTextAreaElement>("textarea")!;
    input.value = "Hello";
    element.shadowRoot!.querySelector<HTMLButtonElement>("button.send")!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(posted).toEqual(["Hello"]);
    expect(loads).toBe(2);
    expect(element.shadowRoot!.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("");
    stop();
    element.shadowRoot!.querySelector<HTMLTextAreaElement>("textarea")!.value = "Again";
    element.shadowRoot!.querySelector<HTMLButtonElement>("button.send")!.click();
    expect(posted).toEqual(["Hello"]);
  });

  it("shows a failed post and keeps the draft", async () => {
    const { connectBoutChat } = await import("./connect-bout-chat.js");
    connectBoutChat(element, { load: async () => chatView(), post: async () => Promise.reject(new Error("Read-only now")) }, 0);
    const input = element.shadowRoot!.querySelector<HTMLTextAreaElement>("textarea")!;
    input.value = "Late";
    element.shadowRoot!.querySelector<HTMLButtonElement>("button.send")!.click();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(element.shadowRoot!.querySelector(".error")!.textContent).toBe("Read-only now");
    expect(element.shadowRoot!.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("Late");
  });
});
