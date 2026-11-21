import css from "./bout-chat.css?raw";
import { formatDateTime, t, type MessageKey } from "../../i18n/i18n.js";
import type { BoutChatMessageView, BoutChatRoleView, BoutChatView } from "../../models/competition-views.js";
import { escapeHtml } from "../../utils/escape-html.js";
import { BaseComponent } from "../base-component/base-component.js";

const MENTION = /(?<![\w@])@([\w.-]+)/g;

const SYSTEM_KEYS: Record<string, MessageKey> = {
  OBJECTION: "chat.system.objection",
  OBJECTION_WITHDRAWN: "chat.system.withdrawn",
  RESTORED: "chat.system.restored",
  CORRECTED: "chat.system.corrected",
  VOIDED: "chat.system.voided",
};

const ROLE_KEYS: Record<BoutChatRoleView, MessageKey> = {
  FIGHTER: "chat.role.FIGHTER",
  REFEREE: "chat.role.REFEREE",
  JURY: "chat.role.JURY",
  TABLE: "chat.role.TABLE",
  ADMIN: "chat.role.ADMIN",
};

/**
 * A bout's private chat (spec 4.5): the app's own lines (objection, withdrawal, restore, correction, void),
 * members' messages with @mentions highlighted, and a composer while the chat is open. Never fetches;
 * fires `chat-message-submitted` with `{ body }`. The app calls `clearComposer()` once the message is stored.
 */
export class BoutChat extends BaseComponent {
  #chat: BoutChatView | null = null;
  #currentUserId: string | null = null;
  #busy = false;
  #error: string | null = null;

  set chat(chat: BoutChatView | null) {
    this.#chat = chat;
    this.#draw();
  }

  get chat(): BoutChatView | null {
    return this.#chat;
  }

  set currentUserId(userId: string | null) {
    this.#currentUserId = userId;
    this.#draw();
  }

  connectedCallback(): void {
    this.registerEvent<MouseEvent>(this.root, "click", (event) => {
      const target = event.target as HTMLElement;
      const member = target.closest<HTMLButtonElement>("button.member");
      if (member) {
        this.#insertMention(member.dataset.username ?? "");
      } else if (target.closest("button.send")) {
        this.#submit();
      }
    });
    this.registerEvent<KeyboardEvent>(this.root, "keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && (event.target as HTMLElement).matches("textarea")) {
        event.preventDefault();
        this.#submit();
      }
    });
    this.onLocaleChange(() => this.#draw());
    this.#draw();
  }

  setBusy(busy: boolean): void {
    this.#busy = busy;
    this.queryRootAll<HTMLButtonElement | HTMLTextAreaElement>("button.send, textarea").forEach((control) => {
      control.disabled = busy;
    });
  }

  setError(message: string | null): void {
    this.#error = message;
    const error = this.root.querySelector<HTMLElement>(".error");
    if (error) {
      error.hidden = message === null;
      error.textContent = message ?? "";
    }
  }

  clearComposer(): void {
    const input = this.root.querySelector<HTMLTextAreaElement>("textarea");
    if (input) {
      input.value = "";
    }
  }

  #draw(): void {
    const chat = this.#chat;
    if (!this.isConnected || !chat) {
      return;
    }
    const draft = this.root.querySelector<HTMLTextAreaElement>("textarea")?.value ?? "";
    const names = this.#names(chat);

    const messages = chat.messages
      .map((message) => (message.kind === "SYSTEM" ? this.#systemLine(message, names) : this.#message(message, chat)))
      .join("");
    const members = chat.members
      .map(
        (member) =>
          `<li><button type="button" class="member" data-username="${escapeHtml(member.username)}"${chat.readOnly ? " disabled" : ""}>` +
          `<span class="name">${escapeHtml(member.name)}</span>` +
          `<span class="roles">${member.roles.map((role) => t(ROLE_KEYS[role])).join(" · ")}</span></button></li>`,
      )
      .join("");

    this.render(
      css,
      `<header>
        <p class="eyebrow">${t("chat.title")}</p>
        <details class="members-panel">
          <summary>${t("chat.members", { count: chat.members.length })}</summary>
          <ul class="members">${members}</ul>
        </details>
      </header>
      <ol class="messages" aria-live="polite">${messages}</ol>
      ${chat.readOnly ? `<p class="read-only">${t(this.#readOnlyKey(chat))}</p>` : this.#composer()}
      <p class="error" role="alert" hidden></p>`,
    );
    const input = this.root.querySelector<HTMLTextAreaElement>("textarea");
    if (input) {
      input.value = draft;
    }
    const list = this.queryRoot<HTMLElement>(".messages");
    list.scrollTop = list.scrollHeight;
    this.setBusy(this.#busy);
    this.setError(this.#error);
  }

  #composer(): string {
    return `<div class="composer">
      <textarea rows="2" maxlength="2000" aria-label="${escapeHtml(t("chat.placeholder"))}" placeholder="${escapeHtml(t("chat.placeholder"))}"></textarea>
      <button type="button" class="send">${t("chat.send")}</button>
    </div>`;
  }

  #readOnlyKey(chat: BoutChatView): MessageKey {
    if (!chat.open) {
      return "chat.notOpen";
    }
    return chat.boutStatus === "VOIDED" ? "chat.readOnlyVoided" : "chat.readOnlyFinal";
  }

  #names(chat: BoutChatView): Map<string, string> {
    const names = new Map(chat.members.map((member) => [member.userId, member.name]));
    for (const message of chat.messages) {
      if (message.author && !names.has(message.author.userId)) {
        names.set(message.author.userId, message.author.name);
      }
    }
    return names;
  }

  #systemLine(message: BoutChatMessageView, names: Map<string, string>): string {
    const details = message.details ?? {};
    const userId = typeof details.userId === "string" ? details.userId : null;
    const name = escapeHtml((userId !== null ? names.get(userId) : undefined) ?? t("chat.someone"));
    const key = (message.systemEvent ? SYSTEM_KEYS[message.systemEvent] : undefined) ?? "chat.system.unknown";
    const text = t(key, { name, reason: escapeHtml(message.body), from: score(details.from), to: score(details.to) });
    return `<li class="system ${(message.systemEvent ?? "").toLowerCase()}">
      <span class="text">${text}</span>
      <time datetime="${escapeHtml(message.createdAt)}">${formatDateTime(message.createdAt)}</time>
    </li>`;
  }

  #message(message: BoutChatMessageView, chat: BoutChatView): string {
    const me = this.#currentUserId;
    const mine = message.author !== null && message.author.userId === me;
    const mentionsMe = me !== null && message.mentions.some((mention) => mention.userId === me);
    const classes = ["message", mine ? "mine" : "", mentionsMe ? "mentions-me" : ""].filter(Boolean).join(" ");
    return `<li class="${classes}">
      <p class="meta"><span class="author">${escapeHtml(message.author?.name ?? t("chat.someone"))}</span>
      <time datetime="${escapeHtml(message.createdAt)}">${formatDateTime(message.createdAt)}</time></p>
      <p class="body">${this.#body(message, chat)}</p>
    </li>`;
  }

  /** Escaped text with each `@username` of a mentioned member wrapped, and the reader's own mention marked. */
  #body(message: BoutChatMessageView, chat: BoutChatView): string {
    const mentioned = new Set(message.mentions.map((mention) => mention.userId));
    const byUsername = new Map(chat.members.map((member) => [member.username.toLowerCase(), member.userId]));
    let html = "";
    let last = 0;
    for (const match of message.body.matchAll(MENTION)) {
      const username = match[1]!.replace(/[.-]+$/, "");
      const userId = byUsername.get(username.toLowerCase());
      if (userId === undefined || !mentioned.has(userId)) {
        continue;
      }
      const start = match.index;
      const end = start + 1 + username.length;
      html += escapeHtml(message.body.slice(last, start));
      html += `<span class="mention${userId === this.#currentUserId ? " me" : ""}">${escapeHtml(message.body.slice(start, end))}</span>`;
      last = end;
    }
    return html + escapeHtml(message.body.slice(last));
  }

  #insertMention(username: string): void {
    const input = this.root.querySelector<HTMLTextAreaElement>("textarea");
    if (!input || username === "") {
      return;
    }
    const before = input.value;
    input.value = `${before}${before === "" || before.endsWith(" ") ? "" : " "}@${username} `;
    input.focus();
  }

  #submit(): void {
    const body = this.root.querySelector<HTMLTextAreaElement>("textarea")?.value.trim() ?? "";
    if (this.#busy || body === "") {
      return;
    }
    this.dispatchEvent(new CustomEvent("chat-message-submitted", { bubbles: true, composed: true, detail: { body } }));
  }
}

function score(value: unknown): string {
  if (typeof value !== "object" || value === null) {
    return "";
  }
  const { scoreA, scoreB } = value as { scoreA?: unknown; scoreB?: unknown };
  return `${String(scoreA)}–${String(scoreB)}`;
}

if (!customElements.get("bout-chat")) {
  customElements.define("bout-chat", BoutChat);
}

declare global {
  interface HTMLElementTagNameMap {
    "bout-chat": BoutChat;
  }
  interface HTMLElementEventMap {
    "chat-message-submitted": CustomEvent<{ body: string }>;
  }
}
