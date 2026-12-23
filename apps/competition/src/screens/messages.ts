import { escapeHtml, t } from "@hema/ui";
import type { AudienceType, Inbox, InboxMessage, MessageAnswer, MessageAudience, SentMessage, SentMessageDetail } from "../api-types";
import type { AppContext } from "../app-context";
import { controlRefusal } from "../mappers/match-control";
import type { Translate } from "../mappers/translate";
import { SessionExpiredError } from "../participant-client";
import { href } from "../router";
import { overviewScreen } from "./day-overview";
import { controlDialog } from "./match-control";

/** Messages (plan 2026-12-23 phase 8): `/messages`, everybody's inbox, and `/events/:id/messages`, writing them. */

const translate = t as Translate;
const k = (key: string, params?: Record<string, string | number>): string => escapeHtml(translate(key, params));
const MAX_BODY = 500;

// ---------- inbox ----------

/** Yes and No for a question or duty request, or the answer with a way to change it. */
export function answerHtml(message: Pick<InboxMessage, "id" | "answer" | "canAnswer" | "recordedBy">): string {
  const button = (answer: MessageAnswer, label: string, primary = false) =>
    `<button type="button"${primary ? ' class="primary"' : ""} data-answer="${answer}" data-message="${escapeHtml(message.id)}">${k(label)}</button>`;
  if (message.answer === null) {
    return message.canAnswer ? `<div class="row">${button("YES", "app.messages.yes", true)}${button("NO", "app.messages.no")}</div>` : "";
  }
  const said = message.recordedBy
    ? k(`app.messages.recorded.${message.answer}`, { name: message.recordedBy })
    : k(`app.messages.said.${message.answer}`);
  const other = message.answer === "YES" ? button("NO", "app.messages.change.NO") : button("YES", "app.messages.change.YES");
  return `<div class="row"><span class="day-chip" data-tone="${message.answer === "YES" ? "good" : "bad"}">${said}</span>${message.canAnswer ? other : ""}</div>`;
}

export function inboxHtml(inbox: Inbox): string {
  const several = new Set(inbox.messages.map((message) => message.eventId)).size > 1;
  const items = inbox.messages.map((message) => {
    const arena = message.arenaId === null
      ? ""
      : `<a href="${escapeHtml(href({ name: "day-arena", eventId: message.eventId, arenaId: message.arenaId }))}" data-nav>${k("app.messages.openArena")}</a>`;
    return `<li class="message"${message.seen ? "" : " data-new"}>
        <p class="message-head"><strong>${escapeHtml(message.title)}</strong><time class="muted" datetime="${escapeHtml(message.at)}">${escapeHtml(message.time)}</time></p>
        <p class="message-body">${escapeHtml(message.body)}</p>
        ${several ? `<p class="muted">${escapeHtml(message.eventName)}</p>` : ""}
        ${answerHtml(message)}
        ${arena}
      </li>`;
  });
  return `<h1>${k("app.messages")}</h1>${items.length > 0 ? `<ol class="message-list">${items.join("")}</ol>` : `<p class="muted">${k("app.messages.empty")}</p>`}`;
}

/** Sends an answer; a refusal (the duty changed, the phase is over) is told in a toast. True once stored. */
export async function answerMessage(context: AppContext, messageId: string, answer: MessageAnswer): Promise<boolean> {
  try {
    await context.client.answerMessage(messageId, answer);
    return true;
  } catch (error) {
    if (error instanceof SessionExpiredError) context.sessionExpired();
    else context.toast(controlRefusal(error, translate));
    return false;
  }
}

/** The answer button that was pressed, if it was one. */
export function pressedAnswer(target: Element): { messageId: string; answer: MessageAnswer } | null {
  const button = target.closest<HTMLElement>("[data-answer][data-message]");
  return button ? { messageId: button.dataset.message!, answer: button.dataset.answer as MessageAnswer } : null;
}

export function renderInboxScreen(container: HTMLElement, context: AppContext): Promise<() => void> {
  return overviewScreen<Inbox>(container, context, {
    load: async () => {
      const inbox = await context.client.inbox();
      const ids = inbox.messages.filter((message) => !message.seen).map((message) => message.id);
      if (ids.length > 0) void context.client.markMessagesSeen(ids).then(() => context.inboxRead()).catch(() => undefined);
      return inbox;
    },
    html: inboxHtml,
    back: null,
    onClick: async (target, _data, refresh) => {
      const pressed = pressedAnswer(target);
      if (!pressed) return;
      await answerMessage(context, pressed.messageId, pressed.answer);
      await refresh();
    },
  });
}

// ---------- writing ----------

export function audienceName(audience: Pick<MessageAudience, "type" | "id" | "name">): string {
  if (audience.type === "ROLE") {
    const duty = ["JUDGE", "JURY", "TABLE", "FACILITATOR"].includes(audience.id ?? "");
    return translate(duty ? `app.eventDay.duty.${audience.id}` : audience.id === "HEAD_REFEREE" ? "app.eventDay.section.head-referee" : `app.eventDay.role.${audience.id}`);
  }
  return audience.name ?? translate(`app.sent.audience.${audience.type}`);
}

const GROUPS: ReadonlyArray<{ label: string; types: readonly AudienceType[] }> = [
  { label: "app.sent.group.many", types: ["EVERYONE", "VOLUNTEERS"] },
  { label: "app.sent.group.role", types: ["ROLE"] },
  { label: "app.sent.group.arena", types: ["ARENA"] },
  { label: "app.sent.group.tournament", types: ["TOURNAMENT"] },
  { label: "app.sent.group.person", types: ["PERSON"] },
];

/** The options carry their place in `audiences` as value. */
export function composeHtml(audiences: readonly MessageAudience[]): string {
  const groups = GROUPS.map(({ label, types }) => {
    const options = audiences.flatMap((audience, index) =>
      types.includes(audience.type)
        ? [`<option value="${index}">${escapeHtml(audience.type === "PERSON" ? audienceName(audience) : `${audienceName(audience)} (${audience.count})`)}</option>`]
        : []);
    return options.length > 0 ? `<optgroup label="${k(label)}">${options.join("")}</optgroup>` : "";
  }).join("");
  return `<label class="field"><span>${k("app.sent.to")}</span><select name="audience">${groups}</select></label>
    <label class="field"><span>${k("app.sent.text")}</span><textarea name="body" rows="4" maxlength="${MAX_BODY}" required></textarea></label>
    <label class="check"><input type="checkbox" name="question" /> <span>${k("app.sent.question")}</span></label>`;
}

export interface SentData {
  messages: SentMessage[];
  /** The message whose recipients are shown. */
  open: SentMessageDetail | null;
}

function recipientsHtml(message: SentMessageDetail): string {
  return `<ul class="recipient-list">${message.recipients
    .map((recipient) => {
      const state = recipient.answer
        ? `<span class="day-chip" data-tone="${recipient.answer === "YES" ? "good" : "bad"}">${k(`app.messages.${recipient.answer === "YES" ? "yes" : "no"}`)}</span>`
        : `<span class="day-chip">${k(!recipient.hasAccount ? "app.sent.noAccount" : recipient.seen ? "app.sent.seen" : "app.sent.notSeen")}</span>`;
      const record = (answer: MessageAnswer) =>
        `<button type="button" data-record="${answer}" data-recipient="${escapeHtml(recipient.id)}">${k(`app.volunteers.said.${answer}`)}</button>`;
      return `<li><span class="recipient-name">${escapeHtml(recipient.name)}${recipient.recordedBy ? ` <small class="muted">${k("app.volunteers.recordedBy", { name: recipient.recordedBy })}</small>` : ""}</span>
        ${state}${message.question && recipient.answer === null ? `<span class="row">${record("YES")}${record("NO")}</span>` : ""}</li>`;
    })
    .join("")}</ul>`;
}

export function sentHtml({ messages, open }: SentData): string {
  const items = messages.map((message) => {
    const isOpen = open?.id === message.id;
    const counts = [
      translate("app.sent.count.seen", { seen: message.seen, total: message.total }),
      ...(message.question ? [translate("app.sent.count.answers", { yes: message.yes, no: message.no, open: message.total - message.yes - message.no })] : []),
    ].join(" · ");
    return `<li class="message">
        <p class="message-head"><strong>${k("app.sent.toWho", { name: audienceName(message.audience) })}</strong><time class="muted" datetime="${escapeHtml(message.at)}">${escapeHtml(message.time)}</time></p>
        <p class="message-body">${escapeHtml(message.body)}</p>
        <p class="muted">${escapeHtml([message.byName, counts].filter(Boolean).join(" · "))}</p>
        <div class="row"><button type="button" data-open-message="${escapeHtml(message.id)}" aria-expanded="${isOpen}">${k(isOpen ? "app.sent.hide" : "app.sent.who")}</button></div>
        ${isOpen ? recipientsHtml(open) : ""}
      </li>`;
  });
  return `<div><p class="eyebrow">${k("app.eventDay.title")}</p><h1>${k("app.sent.title")}</h1></div>
    <div class="row"><button type="button" class="primary" data-compose>${k("app.sent.new")}</button></div>
    ${items.length > 0 ? `<ol class="message-list">${items.join("")}</ol>` : `<p class="muted">${k("app.sent.empty")}</p>`}`;
}

async function compose(context: AppContext, eventId: string): Promise<boolean> {
  const audiences = await context.client.messageAudiences(eventId);
  if (audiences.length === 0) {
    context.toast(translate("app.control.refusal.NO_RECIPIENTS"));
    return false;
  }
  return controlDialog(context, {
    title: translate("app.sent.new"),
    body: composeHtml(audiences),
    submitLabel: translate("app.sent.send"),
    submit: async (form) => {
      const values = new FormData(form);
      const body = String(values.get("body") ?? "").trim();
      if (body === "") return translate("app.control.refusal.BODY_REQUIRED");
      const { type, id } = audiences[Number(values.get("audience"))]!;
      await context.client.sendMessage(eventId, { audience: { type, id }, body, question: values.has("question") });
      return null;
    },
  });
}

export function renderSentMessagesScreen(container: HTMLElement, context: AppContext, eventId: string): Promise<() => void> {
  let openId: string | null = null;
  return overviewScreen<SentData>(container, context, {
    load: async () => {
      const [messages, open] = await Promise.all([context.client.sentMessages(eventId), openId ? context.client.sentMessage(eventId, openId) : null]);
      return { messages, open };
    },
    html: sentHtml,
    back: { label: t("app.eventDay.backToEvent"), route: { name: "event-day", eventId } },
    onClick: async (target, data, refresh) => {
      const toggle = target.closest<HTMLElement>("[data-open-message]")?.dataset.openMessage;
      const record = target.closest<HTMLElement>("[data-record]");
      if (target.closest("[data-compose]")) {
        if (!(await compose(context, eventId))) return;
        context.toast(translate("app.sent.sent"));
      } else if (toggle) {
        openId = openId === toggle ? null : toggle;
      } else if (record && data.open) {
        await context.client.recordMessageAnswer(eventId, data.open.id, record.dataset.recipient!, record.dataset.record as MessageAnswer);
      } else {
        return;
      }
      await refresh();
    },
  });
}
