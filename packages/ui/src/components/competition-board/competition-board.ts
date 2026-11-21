import css from "./competition-board.css?raw";
import { formatDateTime, t } from "../../i18n/i18n.js";
import type { BoardAudienceView, BoardPostView, CompetitionBoardView } from "../../models/competition-views.js";
import { escapeHtml } from "../../utils/escape-html.js";
import { BaseComponent } from "../base-component/base-component.js";

/**
 * A competition's board (spec 4.7): posts in the order given (the backend puts pinned ones first), each with
 * its audience. With the `manage` attribute and `board.canPost`, admins get a post form (Participants / Public)
 * and pin / delete buttons. Never fetches; fires `board-post-submitted` `{ audience, body }`,
 * `board-pin-requested` `{ postId, pinned }` and `board-delete-requested` `{ postId }`.
 */
export class CompetitionBoard extends BaseComponent {
  static observedAttributes = ["manage"];

  #board: CompetitionBoardView | null = null;
  #busy = false;
  #error: string | null = null;

  set board(board: CompetitionBoardView | null) {
    this.#board = board;
    this.#draw();
  }

  get board(): CompetitionBoardView | null {
    return this.#board;
  }

  attributeChangedCallback(): void {
    this.#draw();
  }

  connectedCallback(): void {
    this.registerEvent<MouseEvent>(this.root, "click", (event) => {
      const target = event.target as HTMLElement;
      if (this.#busy) {
        return;
      }
      const post = target.closest<HTMLElement>(".post");
      if (target.closest("button.post-submit")) {
        event.preventDefault();
        this.#submit();
      } else if (post && target.closest("button.pin")) {
        this.#emit("board-pin-requested", { postId: post.dataset.id, pinned: !post.classList.contains("pinned") });
      } else if (post && target.closest("button.delete")) {
        this.#emit("board-delete-requested", { postId: post.dataset.id });
      }
    });
    this.registerEvent<SubmitEvent>(this.root, "submit", (event) => {
      event.preventDefault();
      this.#submit();
    });
    this.onLocaleChange(() => this.#draw());
    this.#draw();
  }

  setBusy(busy: boolean): void {
    this.#busy = busy;
    this.queryRootAll<HTMLButtonElement | HTMLTextAreaElement>("button, textarea").forEach((control) => {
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

  #manages(): boolean {
    return this.hasAttribute("manage") && this.#board?.canPost === true;
  }

  #draw(): void {
    const board = this.#board;
    if (!this.isConnected || !board) {
      return;
    }
    const draft = this.root.querySelector<HTMLTextAreaElement>("textarea")?.value ?? "";
    const audience = this.root.querySelector<HTMLInputElement>('input[name="audience"]:checked')?.value ?? "PARTICIPANTS";
    const manage = this.#manages();
    const posts =
      board.posts.length === 0
        ? `<p class="empty">${t("board.empty")}</p>`
        : `<ol class="posts">${board.posts.map((post) => this.#post(post, manage)).join("")}</ol>`;

    this.render(
      css,
      `<p class="eyebrow">${t("board.title")}</p>
      ${manage ? this.#form() : ""}
      <p class="error" role="alert" hidden></p>
      ${posts}`,
    );
    const input = this.root.querySelector<HTMLTextAreaElement>("textarea");
    if (input) {
      input.value = draft;
      const radio = this.root.querySelector<HTMLInputElement>(`input[name="audience"][value="${audience}"]`);
      if (radio) {
        radio.checked = true;
      }
    }
    this.setBusy(this.#busy);
    this.setError(this.#error);
  }

  #form(): string {
    return `<form class="composer">
      <textarea rows="3" maxlength="4000" aria-label="${escapeHtml(t("board.placeholder"))}" placeholder="${escapeHtml(t("board.placeholder"))}"></textarea>
      <div class="composer-row">
        <fieldset>
          <legend>${t("board.audience")}</legend>
          <label><input type="radio" name="audience" value="PARTICIPANTS" checked /> ${t("board.audience.PARTICIPANTS")}</label>
          <label><input type="radio" name="audience" value="PUBLIC" /> ${t("board.audience.PUBLIC")}</label>
        </fieldset>
        <button type="submit" class="post-submit">${t("board.post")}</button>
      </div>
      <p class="note">${t("board.note")}</p>
    </form>`;
  }

  #post(post: BoardPostView, manage: boolean): string {
    const actions = manage
      ? `<div class="actions">
          <button type="button" class="pin">${t(post.pinned ? "board.unpin" : "board.pin")}</button>
          <button type="button" class="delete">${t("board.delete")}</button>
        </div>`
      : "";
    return `<li class="post${post.pinned ? " pinned" : ""}" data-id="${escapeHtml(post.id)}">
      <p class="meta">
        ${post.pinned ? `<span class="pin-label">${t("board.pinned")}</span>` : ""}
        <span class="audience ${post.audience.toLowerCase()}">${t(`board.audience.${post.audience}` as const)}</span>
        <time datetime="${escapeHtml(post.createdAt)}">${formatDateTime(post.createdAt)}</time>
      </p>
      <p class="body">${escapeHtml(post.body)}</p>
      <p class="author">${escapeHtml(post.author?.name ?? t("board.formerAdmin"))}</p>
      ${actions}
    </li>`;
  }

  #submit(): void {
    const body = this.root.querySelector<HTMLTextAreaElement>("textarea")?.value.trim() ?? "";
    const audience = (this.root.querySelector<HTMLInputElement>('input[name="audience"]:checked')?.value ?? "PARTICIPANTS") as BoardAudienceView;
    if (this.#busy || body === "") {
      return;
    }
    this.#emit("board-post-submitted", { audience, body });
  }

  #emit(type: string, detail: unknown): void {
    this.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: true, detail }));
  }
}

if (!customElements.get("competition-board")) {
  customElements.define("competition-board", CompetitionBoard);
}

declare global {
  interface HTMLElementTagNameMap {
    "competition-board": CompetitionBoard;
  }
  interface HTMLElementEventMap {
    "board-post-submitted": CustomEvent<{ audience: BoardAudienceView; body: string }>;
    "board-pin-requested": CustomEvent<{ postId: string; pinned: boolean }>;
    "board-delete-requested": CustomEvent<{ postId: string }>;
  }
}
