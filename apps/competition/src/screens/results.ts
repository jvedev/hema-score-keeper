import { currentLocale, escapeHtml, t } from "@hema/ui";
import type { EventResults, PublicEvent, PublicPhase, RankingRow, TournamentResults } from "../api-types";
import type { AppContext } from "../app-context";
import { eventWhen } from "../mappers/event-day";
import { mapUrl, splitRanking } from "../mappers/results";
import { ApiError } from "../participant-client";
import { href } from "../router";
import { bracketStagesHtml, chipHtml, fightersHtml, overviewScreen, phaseFactsHtml, standingsHtml } from "./day-overview";
import { matchStatusChip, phaseStatusChip } from "../mappers/day-overview";
import type { Translate } from "../mappers/translate";

/**
 * Results per tournament (plan 2026-12-23 phase 10): in the Event for its people, and on the public page of an Event,
 * which anybody opens without signing in. The `...Html` builders are pure, for the tests.
 */

const translate = t as Translate;

function rankingRowsHtml(rows: readonly RankingRow[]): string {
  return rows
    .map((row) => `<tr${row.place <= 3 ? ` data-place="${row.place}"` : ""}><td>${row.place}</td><td class="name">${escapeHtml(row.name)}</td><td class="name muted">${escapeHtml(row.club ?? "")}</td></tr>`)
    .join("");
}

function rankingTableHtml(rows: readonly RankingRow[]): string {
  return `<div class="day-table-wrap"><table class="day-table ranking-table"><thead><tr>
      <th scope="col">${escapeHtml(t("app.results.place"))}</th><th scope="col" class="name">${escapeHtml(t("app.eventDay.standings.name"))}</th><th scope="col" class="name">${escapeHtml(t("app.results.club"))}</th>
    </tr></thead><tbody>${rankingRowsHtml(rows)}</tbody></table></div>`;
}

function rankingHtml(tournament: TournamentResults): string {
  const { complete, rows } = tournament.ranking;
  const title = `<h3>${escapeHtml(t(complete ? "app.results.finalRanking" : "app.results.ranking"))}</h3>`;
  if (rows.length === 0) return `${title}<p class="muted">${escapeHtml(t("app.results.noRanking"))}</p>`;
  const { top, rest } = splitRanking(rows);
  return `${title}
    ${complete ? "" : `<p class="muted">${escapeHtml(t("app.results.soFar"))}</p>`}
    ${rankingTableHtml(top)}
    ${rest.length > 0 ? `<details data-keep-open="ranking-${escapeHtml(tournament.id)}"><summary>${escapeHtml(t("app.results.more", { count: rest.length }))}</summary>${rankingTableHtml(rest)}</details>` : ""}`;
}

function poolHtml(pool: TournamentResults["pools"][number]): string {
  return `<details class="result-pool" data-keep-open="pool-${escapeHtml(pool.id)}">
      <summary><span>${escapeHtml(`${pool.stage} · ${pool.arena} · ${pool.slot}`)}</span> ${chipHtml(phaseStatusChip(pool.status, translate))}</summary>
      ${standingsHtml(pool.standings)}
      <h4>${escapeHtml(t("app.eventDay.arena.matches"))}</h4>
      <ol class="day-matches">${pool.matches
        .map((match) => `<li><div class="day-match" data-status="${match.status}"><span class="day-order">${match.order ?? ""}</span><span class="day-match-fighters">${fightersHtml(match)}</span>${match.status === "DONE" ? "" : chipHtml(matchStatusChip(match.status, translate))}</div></li>`)
        .join("")}</ol>
    </details>`;
}

/** The tournaments one after the other: ranking, bracket, pools. Matches open their detail when `eventId` is given. */
export function tournamentResultsHtml(data: EventResults, eventId: string | null): string {
  if (data.tournaments.length === 0) return `<p class="muted">${escapeHtml(t("app.results.none"))}</p>`;
  return data.tournaments
    .map((tournament) => {
      const bracket = bracketStagesHtml({ stages: tournament.bracket }, eventId, "h4");
      return `<section class="panel tournament-results">
          <h2>${escapeHtml(tournament.name)}</h2>
          ${rankingHtml(tournament)}
          ${bracket ? `<h3>${escapeHtml(t("app.results.bracket"))}</h3>${bracket}` : ""}
          ${tournament.pools.length > 0 ? `<h3>${escapeHtml(t("app.results.pools"))}</h3>${tournament.pools.map(poolHtml).join("")}` : ""}
        </section>`;
    })
    .join("");
}

/** `/events/:id/results`. */
export function resultsHtml(data: EventResults, eventId: string): string {
  return `<div>
      <p class="eyebrow">${escapeHtml(t("app.eventDay.title"))}</p>
      <h1>${escapeHtml(t("app.eventDay.section.results"))}</h1>
    </div>${tournamentResultsHtml(data, eventId)}`;
}

function publicPhaseHtml(phase: PublicPhase, withArena: boolean): string {
  return `<strong>${escapeHtml(`${phase.tournament} · ${phase.stage}`)}</strong>${withArena ? `<span class="muted">${escapeHtml(phase.arena)}</span>` : ""}${phaseFactsHtml(phase)}`;
}

function arenasNowHtml(event: PublicEvent): string {
  if (event.status !== "LIVE" || event.arenas.length === 0) return "";
  const cards = event.arenas.map((arena) => `<div class="day-card">
      <span class="event-card-head"><strong>${escapeHtml(arena.name)}</strong></span>
      ${arena.phase ? publicPhaseHtml(arena.phase, false) : `<span class="muted">${escapeHtml(t("app.eventDay.arenas.nothing"))}</span>`}
      ${arena.running ? `<span class="day-now"><span class="day-label">${escapeHtml(t("app.eventDay.arenas.now"))}</span><span class="day-match-fighters">${fightersHtml(arena.running)}</span></span>` : ""}
      ${arena.next.length > 0
        ? `<span class="day-label">${escapeHtml(t("app.eventDay.arenas.next"))}</span><ol class="day-next">${arena.next.map((match) => `<li><span class="day-match-fighters">${fightersHtml(match)}</span></li>`).join("")}</ol>`
        : ""}
    </div>`);
  return `<section class="block"><h2>${escapeHtml(t("app.public.now"))}</h2><div class="day-cards">${cards.join("")}</div></section>`;
}

function programmeHtml(event: PublicEvent): string {
  const slots = event.programme.map((slot) => `<li class="day-slot"${slot.id === event.currentSlotId ? " data-current" : ""}${slot.isBreak ? ' data-kind="break"' : slot.isCheckIn ? ' data-kind="check-in"' : ""}>
      <div class="day-slot-head"><span class="day-slot-time">${escapeHtml(slot.startTime)}</span><strong>${escapeHtml(slot.label)}</strong></div>
      ${slot.phases.length > 0 ? `<ul class="day-slot-phases">${slot.phases.map((phase) => `<li><div class="day-slot-phase">${publicPhaseHtml(phase, true)}</div></li>`).join("")}</ul>` : ""}
    </li>`);
  return `<section class="block"><h2>${escapeHtml(t("app.public.programme"))}</h2>
      ${slots.length > 0 ? `<ol class="day-timeline">${slots.join("")}</ol>` : `<p class="muted">${escapeHtml(t("app.public.noProgramme"))}</p>`}
    </section>`;
}

/** The public page: what is on now first while the Event is live, the programme first before it. */
export function publicEventHtml(event: PublicEvent): string {
  const day = eventWhen({ date: event.date, startTime: "" }, currentLocale());
  const time = event.endTime ? t("app.public.time", { start: event.startTime, end: event.endTime }) : event.startTime;
  const map = mapUrl(event);
  const place = [event.venueName, event.address].filter(Boolean).join(", ");
  const results = tournamentResultsHtml(event, null);
  const started = event.status === "LIVE" || event.status === "FINISHED" || event.status === "ARCHIVED";
  return `<div>
      <p class="eyebrow">${escapeHtml(t(`events.status.${event.status}`))}</p>
      <h1>${escapeHtml(event.name)}</h1>
      <p>${escapeHtml([day, time].filter(Boolean).join(" · "))}</p>
      ${place ? `<p class="public-place"><span>${escapeHtml(place)}</span>${map ? ` <a href="${escapeHtml(map)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t("app.public.map"))}</a>` : ""}</p>` : ""}
    </div>
    ${arenasNowHtml(event)}
    ${started ? results + programmeHtml(event) : programmeHtml(event) + results}`;
}

export function renderDayResultsScreen(container: HTMLElement, context: AppContext, eventId: string): Promise<() => void> {
  return overviewScreen(container, context, {
    load: () => context.client.dayResults(eventId),
    html: (data) => resultsHtml(data, eventId),
    back: { label: t("app.eventDay.backToEvent"), route: { name: "event-day", eventId } },
  });
}

/** The public page inside the app, for somebody signed in. */
export async function renderPublicEventScreen(container: HTMLElement, context: AppContext, eventId: string): Promise<() => void> {
  try {
    return await overviewScreen(container, context, { load: () => context.client.publicEvent(eventId), html: publicEventHtml, back: null });
  } catch (error) {
    const missing = error instanceof ApiError && error.status === 404;
    const text = missing ? t("app.public.missing") : error instanceof Error ? error.message : String(error);
    container.innerHTML = `<p class="error" role="alert">${escapeHtml(text)}</p>
      ${missing ? "" : `<div class="row"><button type="button" class="retry">${escapeHtml(t("app.eventDay.refresh"))}</button></div>`}`;
    container.querySelector(".retry")?.addEventListener("click", () => window.location.reload());
    return () => undefined;
  }
}

/** The public page on its own, signed out: no tabs, only a way to sign in. */
export async function renderPublicEventPage(root: HTMLElement, context: AppContext, eventId: string): Promise<() => void> {
  root.innerHTML = `<main class="public-page">
      <div class="public-bar"><a class="button" href="${escapeHtml(href({ name: "home" }))}">${escapeHtml(t("app.public.signIn"))}</a></div>
      <div class="screen"><p class="loading">${escapeHtml(t("app.loading"))}</p></div>
    </main>`;
  return renderPublicEventScreen(root.querySelector<HTMLElement>(".screen")!, context, eventId);
}
