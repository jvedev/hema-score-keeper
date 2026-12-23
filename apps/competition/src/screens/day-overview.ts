import { currentLocale, escapeHtml, t } from "@hema/ui";
import type { DayArena, DayArenas, DayBracket, DayMatch, DayMatchDetail, DayMe, DayPhase, DayStanding, DayTimeline } from "../api-types";
import type { AppContext } from "../app-context";
import {
  behindChip,
  bracketView,
  dutyRoleText,
  exchangeRows,
  expectedStartText,
  fighterName,
  matchStatusChip,
  phaseStatusChip,
  phaseTimeText,
  progressText,
  scoreText,
  type Chip,
} from "../mappers/day-overview";
import type { MatchAction } from "../mappers/match-control";
import type { Translate } from "../mappers/translate";
import { SessionExpiredError } from "../participant-client";
import { href, parseRoute, type Route } from "../router";
import { changesHtml, matchControlHtml, runMatchAction } from "./match-control";
import { answerHtml, answerMessage, pressedAnswer } from "./messages";
import { officialAction, officialsHtml } from "./volunteers";

/**
 * The Event-day overviews (plan phase 4, task 3): arenas, one arena, the timeline, own matches and duties, a match and
 * a bracket. Each screen polls every 15 seconds while open (decision 12) and has a refresh button.
 * The `...Html` builders are pure (server data in, HTML out) so they can be tested without a browser.
 */

const translate = t as Translate;
export const DAY_REFRESH_MS = 15_000;
/** Fired on `window` when the server says there is something new for this person. */
export const MESSAGES_CHANGED = "hema:messages";

// ---------- small HTML parts ----------

export function chipHtml(chip: Chip | null): string {
  return chip ? `<span class="day-chip" data-tone="${chip.tone}">${escapeHtml(chip.text)}</span>` : "";
}

function link(route: Route, inner: string, className: string, extra = ""): string {
  return `<a class="${className}" href="${escapeHtml(href(route))}" data-nav${extra}>${inner}</a>`;
}

/** Status, progress, the clock and ahead/behind of a phase on one wrapping line. */
export function phaseFactsHtml(
  phase: Pick<DayPhase, "status" | "fought" | "total" | "expectedStartTime" | "expectedEndTime" | "endedTime" | "behindMinutes">,
): string {
  return `<span class="day-facts">
    ${chipHtml(phaseStatusChip(phase.status, translate))}
    <span>${escapeHtml(progressText(phase, translate))}</span>
    <span>${escapeHtml(phaseTimeText(phase, translate))}</span>
    ${phase.status === "DONE" ? "" : chipHtml(behindChip(phase.behindMinutes, translate))}
  </span>`;
}

function phaseTitle(phase: DayPhase): string {
  return `${phase.tournament.name} · ${phase.stage.name}`;
}

function expectedHtml(expectedTime: string, plannedTime: string | null): string {
  const text = expectedStartText(expectedTime, plannedTime, translate);
  return `<span class="day-expected"><strong>${escapeHtml(text.expected)}</strong>${
    text.planned ? ` <small class="muted">${escapeHtml(text.planned)}</small>` : ""
  }</span>`;
}

export function fightersHtml(match: DayMatch): string {
  const name = (side: "A" | "B") => {
    const fighter = side === "A" ? match.fighterA : match.fighterB;
    const won = fighter !== null && match.winnerEntryId === fighter.entryId;
    const withdrawn = fighter !== null && (match.withdrawnEntryId === fighter.entryId || match.disqualifiedEntryId === fighter.entryId);
    return `<span class="day-fighter"${won ? " data-won" : ""}${withdrawn ? " data-withdrawn" : ""}>${escapeHtml(fighterName(fighter, translate))}</span>`;
  };
  return `${name("A")}<span class="day-score">${escapeHtml(scoreText(match))}</span>${name("B")}`;
}

/** A match line that opens the match detail. */
function matchLinkHtml(eventId: string, match: DayMatch): string {
  return link(
    { name: "day-match", eventId, matchId: match.id },
    `<span class="day-order">${match.order ?? ""}</span>
     <span class="day-match-fighters">${fightersHtml(match)}</span>
     ${chipHtml(matchStatusChip(match.status, translate))}`,
    "day-match",
    `${match.mine ? " data-mine" : ""} data-status="${match.status}"`,
  );
}

function emptyHtml(key: string): string {
  return `<p class="muted">${escapeHtml(t(key as Parameters<typeof t>[0]))}</p>`;
}

// ---------- pure builders ----------

/** `/events/:id/arenas`: a card per arena with its current (or next) phase, the running match and the next two. */
export function arenasHtml(data: DayArenas, eventId: string): string {
  const head = `<div>
      <p class="eyebrow">${escapeHtml(t("app.eventDay.title"))}</p>
      <h1>${escapeHtml(t("app.eventDay.section.arenas"))}</h1>
      ${data.currentSlot ? `<p class="muted">${escapeHtml(t("app.eventDay.arenas.currentSlot", { label: data.currentSlot.label }))}</p>` : ""}
    </div>`;
  if (data.arenas.length === 0) return head + emptyHtml("app.eventDay.arenas.empty");
  const cards = data.arenas
    .map((arena) => {
      const phase = arena.phase;
      const body = phase
        ? `<span class="muted">${escapeHtml(`${phaseTitle(phase)} · ${phase.slot.label}`)}</span>
           ${phaseFactsHtml(phase)}
           ${
             arena.running
               ? `<span class="day-now"><span class="day-label">${escapeHtml(t("app.eventDay.arenas.now"))}</span><span class="day-match-fighters">${fightersHtml(arena.running)}</span></span>`
               : ""
           }
           ${
             arena.next.length > 0
               ? `<span class="day-label">${escapeHtml(t("app.eventDay.arenas.next"))}</span><ol class="day-next">${arena.next
                   .map((match) => `<li${match.mine ? " data-mine" : ""}><span class="day-match-fighters">${fightersHtml(match)}</span></li>`)
                   .join("")}</ol>`
               : ""
           }`
        : `<span class="muted">${escapeHtml(t("app.eventDay.arenas.nothing"))}</span>`;
      const officials = arena.officials
        ? chipHtml({ text: t("app.eventDay.arenas.confirmed", arena.officials), tone: arena.officials.confirmed === arena.officials.total ? "good" : "neutral" })
        : "";
      return link(
        { name: "day-arena", eventId, arenaId: arena.id },
        `<span class="event-card-head"><strong>${escapeHtml(arena.name)}</strong>${phase ? chipHtml(phaseStatusChip(phase.status, translate)) : ""}</span>${body}${officials}`,
        "day-card",
      );
    })
    .join("");
  return `${head}<div class="day-cards">${cards}</div>`;
}

export function standingsHtml(standings: DayStanding[]): string {
  if (standings.length === 0) return "";
  const head = ["rank", "name", "wins", "ties", "losses", "net", "points"]
    .map((column) => `<th scope="col"${column === "name" ? ' class="name"' : ""}>${escapeHtml(t(`app.eventDay.standings.${column}` as Parameters<typeof t>[0]))}</th>`)
    .join("");
  const rows = standings
    .map(
      (row) => `<tr>
        <td>${row.rank}</td><td class="name">${escapeHtml(row.name)}</td><td>${row.wins}</td><td>${row.ties}</td><td>${row.losses}</td>
        <td>${row.netPoints > 0 ? "+" : row.netPoints < 0 ? "−" : ""}${Math.abs(row.netPoints)}</td><td>${row.matchPoints}</td>
      </tr>`,
    )
    .join("");
  return `<h3>${escapeHtml(t("app.eventDay.arena.standings"))}</h3>
    <div class="day-table-wrap"><table class="day-table"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** `/events/:id/arenas/:arenaId`: the arena's phases in order, each with progress, standings (pools) and matches. */
export function arenaHtml(data: DayArena, eventId: string): string {
  const head = `<div>
      <p class="eyebrow">${escapeHtml(t("app.eventDay.section.arenas"))}</p>
      <h1>${escapeHtml(data.arena.name)}</h1>
    </div>`;
  if (data.phases.length === 0) return head + emptyHtml("app.eventDay.arena.empty");
  return (
    head +
    data.phases
      .map(
        (phase) => `<section class="panel day-phase" data-status="${phase.status}">
          <div>
            <h2>${escapeHtml(phaseTitle(phase))}</h2>
            <p class="muted">${escapeHtml(phase.slot.label)}</p>
          </div>
          ${phaseFactsHtml(phase)}
          ${phase.standings ? standingsHtml(phase.standings) : ""}
          <h3>${escapeHtml(t("app.eventDay.arena.matches"))}</h3>
          ${
            phase.matches.length > 0
              ? `<ol class="day-matches">${phase.matches.map((match) => `<li>${matchLinkHtml(eventId, match)}</li>`).join("")}</ol>`
              : emptyHtml("app.eventDay.arena.noMatches")
          }
          ${officialsHtml(phase.officials, phase.status === "DONE")}
        </section>`,
      )
      .join("")
  );
}

/** `/events/:id/timeline`: per time slot what happens on which arena. */
export function timelineHtml(data: DayTimeline, eventId: string): string {
  const head = `<div>
      <p class="eyebrow">${escapeHtml(t("app.eventDay.title"))}</p>
      <h1>${escapeHtml(t("app.eventDay.section.timeline"))}</h1>
    </div>`;
  if (data.slots.length === 0) return head + emptyHtml("app.eventDay.timeline.empty");
  const slots = data.slots
    .map((slot) => {
      const current = slot.id === data.currentSlotId;
      const kind = slot.isCheckIn ? "check-in" : slot.isBreak ? "break" : "fight";
      const tags = [
        current ? chipHtml({ text: t("app.eventDay.timeline.now"), tone: "live" }) : "",
        slot.isCheckIn ? chipHtml({ text: t("app.eventDay.timeline.checkIn"), tone: "neutral" }) : "",
        slot.isBreak ? chipHtml({ text: t("app.eventDay.timeline.break"), tone: "neutral" }) : "",
      ].join("");
      const phases =
        slot.phases.length > 0
          ? `<ul class="day-slot-phases">${slot.phases
              .map(
                (phase) => `<li>${link(
                  { name: "day-arena", eventId, arenaId: phase.arena.id },
                  `<span><strong>${escapeHtml(phase.arena.name)}</strong> · ${escapeHtml(phaseTitle(phase))}</span>${phaseFactsHtml(phase)}`,
                  "day-slot-phase",
                )}</li>`,
              )
              .join("")}</ul>`
          : kind === "fight"
            ? emptyHtml("app.eventDay.timeline.noPhases")
            : "";
      return `<li class="day-slot" data-kind="${kind}"${current ? " data-current" : ""}>
          <div class="day-slot-head"><span class="day-slot-time">${escapeHtml(slot.plannedStartTime)}</span><strong>${escapeHtml(slot.label)}</strong>${tags}</div>
          ${phases}
        </li>`;
    })
    .join("");
  return `${head}<ol class="day-timeline">${slots}</ol>`;
}

/** `/events/:id/me/matches`: own pools with their expected start, and own matches. */
export function myMatchesHtml(data: DayMe, eventId: string): string {
  const head = `<div>
      <p class="eyebrow">${escapeHtml(t("app.eventDay.title"))}</p>
      <h1>${escapeHtml(t("app.eventDay.section.my-matches"))}</h1>
    </div>`;
  const pools =
    data.phases.length > 0
      ? `<div class="day-cards">${data.phases
          .map((phase) =>
            link(
              { name: "day-arena", eventId, arenaId: phase.arena.id },
              `<span class="event-card-head"><strong>${escapeHtml(phaseTitle(phase))}</strong>${chipHtml(phaseStatusChip(phase.status, translate))}</span>
               <span class="muted">${escapeHtml(`${phase.arena.name} · ${phase.slot.label}`)}</span>
               ${phase.status === "NOT_STARTED" ? expectedHtml(phase.expectedStartTime, phase.plannedStartTime) : phaseFactsHtml(phase)}`,
              "day-card",
            ),
          )
          .join("")}</div>`
      : emptyHtml("app.eventDay.myMatches.noPools");
  const matches =
    data.matches.length > 0
      ? `<ol class="day-matches">${data.matches
          .map((match) => {
            const own = match.side === "A" ? match.scoreA : match.scoreB;
            const other = match.side === "A" ? match.scoreB : match.scoreA;
            const score = own === null || other === null ? "–" : `${own} : ${other}`;
            const where = [match.tournament.name, match.stage.name, match.arena?.name].filter(Boolean).join(" · ");
            return `<li>${link(
              { name: "day-match", eventId, matchId: match.id },
              `<span class="day-my-match">
                 <strong>${escapeHtml(t("app.eventDay.myMatches.vs", { name: fighterName(match.opponent, translate) }))}</strong>
                 <span class="muted">${escapeHtml(where)}</span>
                 ${match.status === "UPCOMING" && match.expectedStartTime ? expectedHtml(match.expectedStartTime, null) : ""}
               </span>
               <span class="day-score">${escapeHtml(score)}</span>
               ${chipHtml(matchStatusChip(match.status, translate))}`,
              "day-match",
              ` data-status="${match.status}"`,
            )}</li>`;
          })
          .join("")}</ol>`
      : emptyHtml("app.eventDay.myMatches.noMatches");
  return `${head}
    <section class="block"><h2>${escapeHtml(t("app.eventDay.myMatches.pools"))}</h2>${pools}</section>
    <section class="block"><h2>${escapeHtml(t("app.eventDay.myMatches.matches"))}</h2>${matches}</section>`;
}

/** `/events/:id/me/duties`: role (FACILITATOR as Ringmaster), where and when. */
export function myDutiesHtml(data: DayMe, eventId: string): string {
  const head = `<div>
      <p class="eyebrow">${escapeHtml(t("app.eventDay.title"))}</p>
      <h1>${escapeHtml(t("app.eventDay.section.my-duties"))}</h1>
    </div>`;
  if (data.duties.length === 0) return head + emptyHtml("app.eventDay.duties.empty");
  return `${head}<div class="day-cards">${data.duties
    .map(({ id, role, phase, confirmation }) => {
      const card = link(
        { name: "day-arena", eventId, arenaId: phase.arena.id },
        `<span class="event-card-head"><strong>${escapeHtml(dutyRoleText(role, translate))}</strong>${chipHtml(phaseStatusChip(phase.status, translate))}</span>
         <span>${escapeHtml(phaseTitle(phase))}</span>
         <span class="muted">${escapeHtml(`${phase.arena.name} · ${phase.slot.label}`)}</span>
         ${phase.status === "NOT_STARTED" ? expectedHtml(phase.expectedStartTime, phase.plannedStartTime) : phaseFactsHtml(phase)}`,
        "day-card",
        ` data-duty="${escapeHtml(id)}"`,
      );
      const { state, requestId } = confirmation;
      if (requestId === null || state === "NOT_ASKED" || phase.status === "DONE") return card;
      return `<div class="day-duty">${card}<div class="duty-answer">
          ${state === "ASKED" ? `<p>${escapeHtml(t("app.eventDay.duties.question"))}</p>` : ""}
          ${answerHtml({ id: requestId, answer: state === "ASKED" ? null : state, canAnswer: true, recordedBy: null })}
        </div></div>`;
    })
    .join("")}</div>`;
}

/** HH:MM of an ISO time on this device (start and finish of a bout; exchanges come with the venue's time). */
function clockTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

/** `/events/:id/matches/:matchId`: the result; with FULL detail also every exchange, warning and correction. */
export function matchDetailHtml(data: DayMatchDetail, locale: string = currentLocale()): string {
  const { match } = data;
  const nameA = fighterName(match.fighterA, translate);
  const nameB = fighterName(match.fighterB, translate);
  // The phase name already holds stage, arena and slot.
  const where = [data.tournament.name, data.phaseName ?? [data.stage.name, data.arena?.name].filter(Boolean).join(" · ")].join(" · ");
  const withdrawn = [match.fighterA, match.fighterB].find((fighter) => fighter && fighter.entryId === match.withdrawnEntryId);
  // Void or a walkover because of a disqualification for the tournament: a head referee sees which.
  const outByDisqualification = withdrawn !== undefined && withdrawn !== null
    && data.control?.disqualified[withdrawn === match.fighterA ? "A" : "B"] === "TOURNAMENT";
  const disqualified = [match.fighterA, match.fighterB].find((fighter) => fighter && fighter.entryId === match.disqualifiedEntryId)
    ?? (outByDisqualification ? withdrawn : null);
  const result = `<section class="panel day-result" data-status="${match.status}">
      <div class="day-result-row">${fightersHtml(match)}</div>
      <span class="day-facts">
        ${chipHtml(matchStatusChip(match.status, translate))}
        ${match.status === "UPCOMING" && match.expectedStartTime ? expectedHtml(match.expectedStartTime, null) : ""}
      </span>
      ${withdrawn && !outByDisqualification ? `<p class="muted">${escapeHtml(t("app.eventDay.match.withdrawn", { name: withdrawn.name }))}</p>` : ""}
      ${disqualified ? `<p class="muted">${escapeHtml(t("app.eventDay.match.disqualified", { name: disqualified.name }))}</p>` : ""}
    </section>`;
  let detail = "";
  if (data.detail === "FULL" && data.full) {
    const full = data.full;
    const times = [
      full.startedAt ? t("app.eventDay.match.started", { time: clockTime(full.startedAt, locale) }) : "",
      full.finishedAt ? t("app.eventDay.match.finished", { time: clockTime(full.finishedAt, locale) }) : "",
    ].filter(Boolean);
    const rows = exchangeRows(full.exchanges, translate);
    const exchanges =
      rows.length > 0
        ? `<div class="day-table-wrap"><table class="day-table day-exchanges">
            <thead><tr><th scope="col">${escapeHtml(t("app.eventDay.match.time"))}</th><th scope="col">${escapeHtml(nameA)}</th><th scope="col">${escapeHtml(nameB)}</th><th scope="col" class="name"></th></tr></thead>
            <tbody>${rows
              .map(
                (row) =>
                  `<tr${row.undone ? ' class="undone"' : ""}><td>${escapeHtml(row.time)}</td><td>${escapeHtml(row.pointsA)}</td><td>${escapeHtml(row.pointsB)}</td><td class="name">${escapeHtml(row.note)}</td></tr>`,
              )
              .join("")}</tbody>
          </table></div>`
        : emptyHtml("app.eventDay.match.noExchanges");
    const corrections =
      full.corrections.length > 0
        ? `<h3>${escapeHtml(t("app.eventDay.match.corrections"))}</h3><ul class="day-corrections">${full.corrections
            .map(
              (correction) =>
                `<li>${escapeHtml(
                  t("app.eventDay.match.correction", {
                    revision: correction.revision,
                    time: correction.time,
                    name: correction.byName,
                    score: `${correction.oldScoreA} : ${correction.oldScoreB}`,
                  }),
                )}</li>`,
            )
            .join("")}</ul>`
        : "";
    detail = `<section class="panel day-detail">
        ${times.length > 0 ? `<p class="muted">${escapeHtml(times.join(" · "))}</p>` : ""}
        <p>${escapeHtml(t("app.eventDay.match.warnings", { nameA, warningsA: full.warningsA, nameB, warningsB: full.warningsB }))}</p>
        <h3>${escapeHtml(t("app.eventDay.match.exchanges"))}</h3>
        ${exchanges}
        ${corrections}
        ${changesHtml(data)}
      </section>`;
  } else {
    detail = emptyHtml("app.eventDay.match.resultOnly");
  }
  return `<div>
      <p class="eyebrow">${escapeHtml(where)}</p>
      <h1>${escapeHtml(t("app.eventDay.match.title", { nameA, nameB }))}</h1>
    </div>
    ${result}
    ${matchControlHtml(data)}
    ${detail}`;
}

/** `/events/:id/brackets/:tournamentId`: per bracket stage a column per round. */
export function bracketHtml(data: DayBracket, eventId: string): string {
  const head = `<div>
      <p class="eyebrow">${escapeHtml(t("app.eventDay.section.brackets"))}</p>
      <h1>${escapeHtml(data.tournament.name)}</h1>
    </div>`;
  return head + (bracketStagesHtml(data, eventId, "h2") || emptyHtml("app.eventDay.bracket.none"));
}

/** The bracket stages as columns; each match opens its detail, or with `eventId` null nothing. Empty without a bracket. */
export function bracketStagesHtml(data: Pick<DayBracket, "stages">, eventId: string | null, heading: "h2" | "h4"): string {
  return (
    bracketView(data, translate)
      .filter((stage) => stage.columns.length > 0)
      .map(
        (stage) => `<section class="block">
          <${heading}>${escapeHtml(stage.name)}</${heading}>
          <div class="bracket-columns" data-keep-scroll="${escapeHtml(stage.id)}">${stage.columns
            .map(
              (column) => `<div class="bracket-column">
                <h3>${escapeHtml(column.title)}</h3>
                ${column.cards
                  .map((card) => {
                    const inner = `${card.bronze && column.title !== t("app.eventDay.bracket.bronze") ? `<span class="day-label">${escapeHtml(t("app.eventDay.bracket.bronze"))}</span>` : ""}
                       <span class="bracket-row"${card.winner === "A" ? " data-won" : ""}><span>${escapeHtml(card.fighterA)}</span><span>${escapeHtml(card.scoreA)}</span></span>
                       <span class="bracket-row"${card.winner === "B" ? " data-won" : ""}><span>${escapeHtml(card.fighterB)}</span><span>${escapeHtml(card.scoreB)}</span></span>`;
                    const extra = `${card.mine ? " data-mine" : ""} data-status="${card.status}"`;
                    return eventId === null
                      ? `<div class="bracket-card"${extra}>${inner}</div>`
                      : link({ name: "day-match", eventId, matchId: card.id }, inner, "bracket-card", extra);
                  })
                  .join("")}
              </div>`,
            )
            .join("")}</div>
        </section>`,
      )
      .join("")
  );
}

// ---------- the polling frame ----------

/** In-app links (`a[data-nav]`) navigate without a page load. */
export function wireNavLinks(container: HTMLElement, context: AppContext): void {
  container.addEventListener("click", (event) => {
    const anchor = (event.target as Element | null)?.closest<HTMLAnchorElement>("a[data-nav]");
    if (!anchor || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    context.navigate(parseRoute(anchor.pathname));
  });
}

/** Back to where the person came from in the app, or to `fallback` after opening the page directly. */
function goBack(context: AppContext, fallback: Route): void {
  if (window.history.state !== null && window.history.length > 1) {
    window.history.back();
  } else {
    context.navigate(fallback);
  }
}

interface OverviewSpec<T> {
  load(): Promise<T>;
  html(data: T): string;
  /** Null on a main tab. */
  back: { label: string; route: Route; history?: boolean } | null;
  /** A click in the body (not on a link) with the data shown; `refresh` loads and draws again. */
  onClick?(target: Element, data: T, refresh: () => Promise<void>): Promise<void>;
  /** How often it refreshes by itself; 15 seconds when left out. */
  refreshMs?: number;
}

/** Remembers what is folded open (`details[data-keep-open]`) and scrolled sideways (`[data-keep-scroll]`) across a redraw. */
function keepPlace(body: HTMLElement): () => void {
  const open = new Map([...body.querySelectorAll<HTMLDetailsElement>("details[data-keep-open]")].map((item) => [item.dataset.keepOpen!, item.open]));
  const scrolled = new Map([...body.querySelectorAll<HTMLElement>("[data-keep-scroll]")].map((item) => [item.dataset.keepScroll!, item.scrollLeft]));
  return () => {
    body.querySelectorAll<HTMLDetailsElement>("details[data-keep-open]").forEach((item) => {
      item.open = open.get(item.dataset.keepOpen!) ?? item.open;
    });
    body.querySelectorAll<HTMLElement>("[data-keep-scroll]").forEach((item) => {
      item.scrollLeft = scrolled.get(item.dataset.keepScroll!) ?? 0;
    });
  };
}

/** Draws an overview, refreshes it by itself (every 15 s) and on the button; the returned function stops the timer. */
export async function overviewScreen<T>(container: HTMLElement, context: AppContext, spec: OverviewSpec<T>): Promise<() => void> {
  const initial = await spec.load();
  container.classList.add("day-screen");
  container.innerHTML = `<div class="day-toolbar">
      ${spec.back ? `<button type="button" class="back-link" data-back>← ${escapeHtml(spec.back.label)}</button>` : ""}
      <span class="muted" data-updated aria-live="polite"></span>
      <button type="button" class="day-refresh" data-refresh>${escapeHtml(t("app.eventDay.refresh"))}</button>
    </div>
    <p class="error" data-error role="alert" hidden></p>
    <div class="day-body" data-body></div>`;
  const body = container.querySelector<HTMLElement>("[data-body]")!;
  const updated = container.querySelector<HTMLElement>("[data-updated]")!;
  const error = container.querySelector<HTMLElement>("[data-error]")!;
  const refreshButton = container.querySelector<HTMLButtonElement>("[data-refresh]")!;
  let refreshing = false;

  let shown: T = initial;
  let drawn = "";
  const draw = (data: T): void => {
    shown = data;
    const html = spec.html(data);
    // Nothing new: leave the page alone, so a button is not replaced under somebody's finger.
    if (html !== drawn || spec.refreshMs === undefined) {
      const restore = keepPlace(body);
      body.innerHTML = html;
      restore();
    }
    drawn = html;
    updated.textContent = t("app.eventDay.updated", {
      time: new Intl.DateTimeFormat(currentLocale(), { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date()),
    });
  };

  const refresh = async (): Promise<void> => {
    if (refreshing || !container.isConnected) return;
    refreshing = true;
    refreshButton.disabled = true;
    try {
      draw(await spec.load());
      error.hidden = true;
    } catch (caught) {
      if (caught instanceof SessionExpiredError) {
        context.sessionExpired();
        return;
      }
      error.textContent = caught instanceof Error ? caught.message : String(caught);
      error.hidden = false;
    } finally {
      refreshing = false;
      refreshButton.disabled = false;
    }
  };

  // A time that changes every few seconds is not worth reading aloud.
  if (spec.refreshMs !== undefined) updated.removeAttribute("aria-live");
  draw(initial);
  wireNavLinks(container, context);
  let acting = false;
  body.addEventListener("click", (event) => {
    if (!spec.onClick || acting || !(event.target instanceof Element) || !event.target.closest("button")) return;
    acting = true;
    void spec
      .onClick(event.target, shown, refresh)
      .catch((caught: unknown) => {
        if (caught instanceof SessionExpiredError) context.sessionExpired();
        else context.toast(caught instanceof Error ? caught.message : String(caught));
      })
      .finally(() => {
        acting = false;
      });
  });
  refreshButton.addEventListener("click", () => void refresh());
  const { back } = spec;
  container.querySelector<HTMLButtonElement>("[data-back]")?.addEventListener("click", () => {
    if (back?.history) goBack(context, back.route);
    else if (back) context.navigate(back.route);
  });
  const timer = window.setInterval(() => void refresh(), spec.refreshMs ?? DAY_REFRESH_MS);
  // A message came in: a duty, an answer or the programme may have changed.
  const onMessages = (): void => void refresh();
  window.addEventListener(MESSAGES_CHANGED, onMessages);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener(MESSAGES_CHANGED, onMessages);
  };
}

const toEvent = (eventId: string) => ({ label: t("app.eventDay.backToEvent"), route: { name: "event-day", eventId } as Route });

export function renderDayArenasScreen(container: HTMLElement, context: AppContext, eventId: string): Promise<() => void> {
  return overviewScreen(container, context, {
    load: () => context.client.dayArenas(eventId),
    html: (data) => arenasHtml(data, eventId),
    back: toEvent(eventId),
  });
}

export function renderDayArenaScreen(container: HTMLElement, context: AppContext, eventId: string, arenaId: string): Promise<() => void> {
  return overviewScreen(container, context, {
    load: () => context.client.dayArena(eventId, arenaId),
    html: (data) => arenaHtml(data, eventId),
    back: { label: t("app.eventDay.back.short"), route: { name: "day-arenas", eventId }, history: true },
    onClick: async (target, data, refresh) => {
      if (await officialAction(context, eventId, data.phases.flatMap((phase) => phase.officials ?? []), target)) await refresh();
    },
  });
}

export function renderDayTimelineScreen(container: HTMLElement, context: AppContext, eventId: string): Promise<() => void> {
  return overviewScreen(container, context, {
    load: () => context.client.dayTimeline(eventId),
    html: (data) => timelineHtml(data, eventId),
    back: toEvent(eventId),
  });
}

export function renderDayMyMatchesScreen(container: HTMLElement, context: AppContext, eventId: string): Promise<() => void> {
  return overviewScreen(container, context, {
    load: () => context.client.dayMe(eventId),
    html: (data) => myMatchesHtml(data, eventId),
    back: toEvent(eventId),
  });
}

export function renderDayMyDutiesScreen(container: HTMLElement, context: AppContext, eventId: string): Promise<() => void> {
  return overviewScreen(container, context, {
    load: () => context.client.dayMe(eventId),
    html: (data) => myDutiesHtml(data, eventId),
    back: toEvent(eventId),
    onClick: async (target, _data, refresh) => {
      const pressed = pressedAnswer(target);
      if (!pressed) return;
      await answerMessage(context, pressed.messageId, pressed.answer);
      await refresh();
    },
  });
}

export function renderDayMatchScreen(container: HTMLElement, context: AppContext, eventId: string, matchId: string): Promise<() => void> {
  return overviewScreen(container, context, {
    load: () => context.client.dayMatch(eventId, matchId),
    html: (data) => matchDetailHtml(data),
    back: { label: t("app.eventDay.back.short"), route: { name: "event-day", eventId }, history: true },
    onClick: async (target, data, refresh) => {
      const action = target.closest<HTMLElement>("[data-match-action]")?.dataset.matchAction;
      if (action && (await runMatchAction(context, eventId, data, action as MatchAction))) await refresh();
    },
  });
}

export function renderDayBracketScreen(container: HTMLElement, context: AppContext, eventId: string, tournamentId: string): Promise<() => void> {
  return overviewScreen(container, context, {
    load: () => context.client.dayBracket(eventId, tournamentId),
    html: (data) => bracketHtml(data, eventId),
    back: { label: t("app.eventDay.back.short"), route: { name: "event-day", eventId }, history: true },
  });
}
