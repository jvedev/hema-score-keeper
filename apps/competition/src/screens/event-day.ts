import { currentLocale, escapeHtml, qrSvg, t } from "@hema/ui";
import type { DayRing, DayTimeline, EventDayEvent } from "../api-types";
import type { AppContext } from "../app-context";
import { bracketTournaments } from "../mappers/day-overview";
import { eventDaySections, eventDaySummary, participantQrText, type EventDaySection, type EventDaySummary } from "../mappers/event-day";
import type { Translate } from "../mappers/translate";
import { SessionExpiredError } from "../participant-client";
import { href, type Route } from "../router";
import { wireNavLinks } from "./day-overview";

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

function navLink(route: Route, label: string, primary = false): string {
  return `<a class="button${primary ? " primary" : ""}" href="${escapeHtml(href(route))}" data-nav>${escapeHtml(label)}</a>`;
}

/**
 * What a section card does. `brackets`: the tournaments with a bracket phase on the timeline (null when the timeline
 * could not be loaded).
 */
export function sectionActionHtml(section: EventDaySection, eventId: string, brackets: Array<{ id: string; name: string }> | null): string {
  const open = t("app.eventDay.section.open");
  switch (section.kind) {
    case "my-code":
      return `<div class="row"><button type="button" class="primary show-code">${escapeHtml(t("app.eventDay.section.my-code.show"))}</button></div>`;
    case "my-matches":
      return `<div class="row">${navLink({ name: "day-my-matches", eventId }, open)}</div>`;
    case "my-duties":
      return `<div class="row">${navLink({ name: "day-my-duties", eventId }, open)}</div>`;
    case "ringmaster":
      return `<div class="row"><button type="button" class="open-ringmaster">${escapeHtml(t("app.eventDay.section.ringmaster.open"))}</button></div>`;
    case "arenas":
      return `<div class="row">${navLink({ name: "day-arenas", eventId }, open)}</div>`;
    case "timeline":
      return `<div class="row">${navLink({ name: "day-timeline", eventId }, open)}</div>`;
    case "results":
      return `<div class="row">${navLink({ name: "day-results", eventId }, open)}</div>`;
    case "event-admin":
      return `<div class="row">${navLink({ name: "day-manage", eventId }, open, true)}</div>`;
    case "head-referee":
      return `<p class="muted">${escapeHtml(t("app.eventDay.section.head-referee.how"))}</p>
        <div class="row">${navLink({ name: "day-arenas", eventId }, t("app.eventDay.section.arenas"))}${navLink({ name: "desk", eventId, mode: "check-in" }, t("app.eventDay.section.check-in-desk"))}</div>`;
    case "volunteer-coordinator":
      return `<div class="row">${navLink({ name: "day-volunteers", eventId }, t("app.volunteers.title"), true)}${navLink({ name: "day-messages", eventId }, t("app.sent.title"))}</div>`;
    case "director":
      return `<div class="row">${navLink({ name: "day-screens", eventId }, t("app.screens.title"), true)}</div>`;
    case "check-in-desk":
      return `<div class="row">${navLink({ name: "desk", eventId, mode: "check-in" }, open, true)}</div>`;
    case "gear-check":
      return `<div class="row">${navLink({ name: "desk", eventId, mode: "checks" }, open, true)}</div>`;
    case "brackets":
      return brackets && brackets.length > 0
        ? `<div class="row">${brackets.map((tournament) => navLink({ name: "day-bracket", eventId, tournamentId: tournament.id }, tournament.name)).join("")}</div>`
        : `<p class="later">${escapeHtml(t("app.eventDay.section.brackets.none"))}</p>`;
    default:
      return "";
  }
}

/**
 * "Open ring <arena>": a large button for each ring where the person has a running or coming duty, and a compact list
 * of the other rings they may open (admins and head referees: all; officials: rings whose phase is done).
 */
export function ringsHtml(rings: readonly DayRing[]): string {
  if (rings.length === 0) return "";
  const own = rings.filter((ring) => ring.assigned && ring.phase.status !== "DONE");
  const others = rings.filter((ring) => !own.includes(ring));
  const details = (ring: DayRing) =>
    [ring.tournament.name, ring.phase.slot.label, ring.activeKeeper ? t("app.eventDay.rings.keeper", { name: ring.activeKeeper.userName }) : ""].filter(Boolean).join(" · ");
  const button = (ring: DayRing, large: boolean) =>
    `<a class="button${large ? " primary ring-open" : ""}" href="${escapeHtml(href({ name: "ring", token: ring.keeperToken }))}" data-nav>${escapeHtml(t("app.eventDay.rings.open", { arena: ring.arena.name }))}</a>`;
  return `<section class="panel event-rings">
      <h2>${escapeHtml(t("app.eventDay.rings.title"))}</h2>
      ${own.map((ring) => `<div class="own-ring">${button(ring, true)}<p class="muted">${escapeHtml(details(ring))}</p></div>`).join("")}
      ${others.length > 0 ? `<ul class="other-rings">${others.map((ring) => `<li>${button(ring, false)}<span class="muted">${escapeHtml(details(ring))}</span></li>`).join("")}</ul>` : ""}
    </section>`;
}

/** The rings are an extra on the page: without them the rest still works. */
async function loadRings(context: AppContext, eventId: string): Promise<DayRing[]> {
  try {
    return await context.client.dayRings(eventId);
  } catch (error) {
    if (error instanceof SessionExpiredError) throw error;
    return [];
  }
}

/** The timeline only feeds the bracket links: without it the page still works. */
async function loadTimeline(context: AppContext, eventId: string): Promise<DayTimeline | null> {
  try {
    return await context.client.dayTimeline(eventId);
  } catch (error) {
    if (error instanceof SessionExpiredError) throw error;
    return null;
  }
}

/** `/events/:id`: the Event-day page, a section card per role the person has, plus the overviews. */
export async function renderEventDayScreen(container: HTMLElement, context: AppContext, eventId: string): Promise<void> {
  const [event, timeline, rings] = await Promise.all([loadEvent(context, eventId), loadTimeline(context, eventId), loadRings(context, eventId)]);
  if (!event) {
    notFound(container, context);
    return;
  }
  const summary = summaryOf(event);
  const sections = eventDaySections(event, translate);
  const brackets = timeline ? bracketTournaments(timeline) : null;
  container.innerHTML = `<div>
      <p class="eyebrow">${escapeHtml([summary.status, summary.when].filter(Boolean).join(" · "))}</p>
      <h1>${escapeHtml(summary.name)}</h1>
    </div>
    ${chipsHtml(summary.chips)}
    ${event.status === "FINISHED" ? "" : ringsHtml(rings)}
    <div class="event-sections">${sections
      .map(
        (section) => `<section class="panel event-section" data-section="${section.kind}">
          <h2>${escapeHtml(section.title)}</h2>
          <p class="muted">${escapeHtml(section.description)}</p>
          ${sectionActionHtml(section, eventId, brackets)}
        </section>`,
      )
      .join("")}</div>`;
  backButton(container, t("app.eventDay.back"), () => context.navigate({ name: "home" }));
  wireNavLinks(container, context);
  container.querySelector<HTMLButtonElement>("button.show-code")?.addEventListener("click", () => {
    context.navigate({ name: "my-code", eventId });
  });
  const ringmaster = container.querySelector<HTMLButtonElement>("button.open-ringmaster");
  ringmaster?.addEventListener("click", () => {
    ringmaster.disabled = true;
    void context.client
      .dayMe(eventId)
      .then((me) => {
        if (me.ringmasterArenaId) {
          context.navigate({ name: "day-arena", eventId, arenaId: me.ringmasterArenaId });
        } else {
          context.toast(t("app.eventDay.section.ringmaster.none"));
        }
      })
      .catch((error: unknown) => {
        if (error instanceof SessionExpiredError) context.sessionExpired();
        else context.toast(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        ringmaster.disabled = false;
      });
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
