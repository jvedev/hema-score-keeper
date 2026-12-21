import { currentLocale, escapeHtml, qrSvg, t } from "@hema/ui";
import type { EventDayEvent } from "../api-types";
import type { AppContext } from "../app-context";
import { eventDaySections, eventDaySummary, participantQrText, type EventDaySummary } from "../mappers/event-day";
import type { Translate } from "../mappers/translate";
import { href } from "../router";

const translate = t as Translate;

function summaryOf(event: EventDayEvent): EventDaySummary {
  return eventDaySummary(event, translate, currentLocale());
}

function chipsHtml(chips: string[]): string {
  return chips.length > 0 ? `<ul class="role-chips">${chips.map((chip) => `<li>${escapeHtml(chip)}</li>`).join("")}</ul>` : "";
}

/** Home's "Event day" block: one card per Event the person takes part in (decision 8); null when there are none. */
export function eventDayHomeBlock(events: EventDayEvent[], context: AppContext): HTMLElement | null {
  if (events.length === 0) {
    return null;
  }
  const section = document.createElement("section");
  section.className = "block event-day-block";
  section.innerHTML = `<h2>${escapeHtml(t("app.eventDay.title"))}</h2>${events
    .map((event) => {
      const summary = summaryOf(event);
      return `<a class="event-card" href="${escapeHtml(href({ name: "event-day", eventId: event.id }))}" data-event="${escapeHtml(event.id)}">
        <span class="event-card-head"><strong>${escapeHtml(summary.name)}</strong><span class="chip">${escapeHtml(summary.status)}</span></span>
        ${summary.when ? `<span class="muted">${escapeHtml(summary.when)}</span>` : ""}
        ${chipsHtml(summary.chips)}
      </a>`;
    })
    .join("")}`;
  section.querySelectorAll<HTMLAnchorElement>("a[data-event]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      context.navigate({ name: "event-day", eventId: link.dataset.event! });
    });
  });
  return section;
}

async function loadEvent(context: AppContext, eventId: string): Promise<EventDayEvent | null> {
  return (await context.client.eventDay()).find((event) => event.id === eventId) ?? null;
}

function backButton(container: HTMLElement, label: string, onClick: () => void): void {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "back-link";
  button.textContent = `← ${label}`;
  button.addEventListener("click", onClick);
  container.prepend(button);
}

function notFound(container: HTMLElement, context: AppContext): void {
  container.innerHTML = `<p class="muted">${escapeHtml(t("app.eventDay.notFound"))}</p>`;
  backButton(container, t("app.eventDay.back"), () => context.navigate({ name: "home" }));
}

/** `/events/:id`: the Event-day page, a section card per role the person has. */
export async function renderEventDayScreen(container: HTMLElement, context: AppContext, eventId: string): Promise<void> {
  const event = await loadEvent(context, eventId);
  if (!event) {
    notFound(container, context);
    return;
  }
  const summary = summaryOf(event);
  const sections = eventDaySections(event, translate);
  container.innerHTML = `<div>
      <p class="eyebrow">${escapeHtml([summary.status, summary.when].filter(Boolean).join(" · "))}</p>
      <h1>${escapeHtml(summary.name)}</h1>
    </div>
    ${chipsHtml(summary.chips)}
    <div class="event-sections">${sections
      .map(
        (section) => `<section class="panel event-section" data-section="${section.kind}">
          <h2>${escapeHtml(section.title)}</h2>
          <p class="muted">${escapeHtml(section.description)}</p>
          ${
            section.later
              ? `<p class="later">${escapeHtml(t("app.eventDay.later"))}</p>`
              : `<div class="row"><button type="button" class="primary show-code">${escapeHtml(t("app.eventDay.section.my-code.show"))}</button></div>`
          }
        </section>`,
      )
      .join("")}</div>`;
  backButton(container, t("app.eventDay.back"), () => context.navigate({ name: "home" }));
  container.querySelector<HTMLButtonElement>("button.show-code")?.addEventListener("click", () => {
    context.navigate({ name: "my-code", eventId });
  });
}

/** `/events/:id/my-code`: a large QR of `hema-ep:<participantId>` (decision 9) with the person's name. */
export async function renderMyCodeScreen(container: HTMLElement, context: AppContext, eventId: string): Promise<void> {
  const event = await loadEvent(context, eventId);
  if (!event) {
    notFound(container, context);
    return;
  }
  const back = () => context.navigate({ name: "event-day", eventId });
  if (event.participantId === null) {
    container.innerHTML = `<p class="muted">${escapeHtml(t("app.eventDay.myCode.none"))}</p>`;
    backButton(container, t("app.eventDay.myCode.back"), back);
    return;
  }
  const name = context.client.currentSession()?.user.name ?? "";
  container.innerHTML = `<div class="my-code">
      <p class="eyebrow">${escapeHtml(t("app.eventDay.myCode.title"))}</p>
      <h1>${escapeHtml(name)}</h1>
      <p class="muted">${escapeHtml(event.name)}</p>
      <div class="qr-plate">${qrSvg(participantQrText(event.participantId), t("app.eventDay.myCode.qr", { event: event.name }))}</div>
      <p>${escapeHtml(t("app.eventDay.myCode.hint"))}</p>
    </div>`;
  backButton(container, t("app.eventDay.myCode.back"), back);
}
