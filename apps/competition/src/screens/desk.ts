import { currentLocale, escapeHtml, t } from "@hema/ui";
import type { CheckTile, CheckTileKey, Club, Desk, DeskParticipant, DoorParticipantInput, PersonSearchResult } from "../api-types";
import type { AppContext } from "../app-context";
import {
  availableFilters,
  canAddAtDoor,
  clockText,
  countsText,
  defaultFilter,
  deskCounts,
  deskList,
  doorFormProblem,
  filterCounts,
  mayCheckIn,
  mayTapTile,
  nextTileState,
  parseParticipantQr,
  parseTileId,
  refusalMessage,
  refusalReason,
  replaceParticipant,
  sameTile,
  tileId,
  tileKeyOf,
  tileLabel,
  tileStateText,
  withCheckIn,
  withTileState,
  type DeskFilter,
  type DeskMode,
} from "../mappers/desk";
import type { Translate } from "../mappers/translate";
import { SessionExpiredError } from "../participant-client";
import { href } from "../router";
import { DAY_REFRESH_MS } from "./day-overview";
import { controlDialog } from "./match-control";
import { openQrScanner, qrScanAvailable } from "./qr-scan";

/**
 * `/events/:id/desk` (check-in mode) and `/events/:id/gear` (checks mode): the check-in desk and gear check
 * (plan 2026-12-21 phase 5, decision 11). One list with search and filters, a person view with Check in / Undo and the
 * check tiles, Add at the door and Scan code. Changes show at once and roll back when the server refuses; the list
 * refreshes every 15 s like the overviews. The `...Html` builders are pure so they can be tested without a browser.
 */

const translate = t as Translate;
const k = (key: string, params?: Record<string, string | number>): string => escapeHtml(translate(key, params));

// ---------- pure builders ----------

/** Title, counts, the closed notice and the actions (Add at the door, Scan code). */
export function deskHeadHtml(desk: Desk, mode: DeskMode, scanAvailable: boolean): string {
  const withChecks = desk.participants.some((participant) => participant.tiles.length > 0);
  const actions = [
    canAddAtDoor(desk) ? `<button type="button" class="primary desk-big" data-door>${k("app.desk.door.open")}</button>` : "",
    scanAvailable ? `<button type="button" class="desk-big" data-scan>${k("app.desk.scan")}</button>` : "",
  ].join("");
  return `<div>
      <p class="eyebrow">${k(`app.desk.mode.${mode}`)}</p>
      <h1>${escapeHtml(desk.event.name)}</h1>
      <p class="desk-counts">${escapeHtml(countsText(deskCounts(desk.participants), translate, withChecks))}</p>
    </div>
    ${desk.open ? "" : `<p class="desk-closed" role="status">${k("app.desk.closed")}</p>`}
    ${mode === "checks" && !withChecks ? `<p class="muted">${k("app.desk.checks.noneSetUp")}</p>` : ""}
    ${actions ? `<div class="row desk-actions">${actions}</div>` : ""}`;
}

export function deskFiltersHtml(desk: Desk, filter: DeskFilter, searching: boolean): string {
  const counts = filterCounts(desk.participants);
  return `<div class="desk-filters" role="group" aria-label="${k("app.desk.filter.label")}">${availableFilters(desk.participants)
    .map(
      (option) =>
        `<button type="button" class="desk-filter" data-filter="${option}" aria-pressed="${!searching && option === filter}">${k(
          `app.desk.filter.${option}`,
        )} <span class="desk-filter-count">${counts[option]}</span></button>`,
    )
    .join("")}</div>${searching ? `<p class="muted">${k("app.desk.searchAll")}</p>` : ""}`;
}

function tileDotsHtml(participant: DeskParticipant): string {
  if (participant.tiles.length === 0) return "";
  return `<span class="desk-dots" aria-hidden="true">${participant.tiles.map((tile) => `<span class="desk-dot" data-state="${tile.state}"></span>`).join("")}</span>`;
}

function badgesHtml(participant: DeskParticipant): string {
  return [
    participant.isVolunteer ? `<span class="day-chip">${k("app.desk.volunteer")}</span>` : "",
    participant.status === "WITHDRAWN" ? `<span class="day-chip" data-tone="bad">${k("app.desk.withdrawn")}</span>` : "",
  ].join("");
}

function subtitle(participant: DeskParticipant): string {
  return [participant.club?.name, participant.tournaments.map((tournament) => tournament.name).join(", ")].filter(Boolean).join(" · ");
}

/** The list: a row per person (name, club, tournaments, badges) with the check-in time or a Check in button. */
export function deskListHtml(desk: Desk, filter: DeskFilter, query: string, mode: DeskMode, locale: string = currentLocale()): string {
  const { people } = deskList(desk.participants, filter, query);
  if (people.length === 0) {
    return `<p class="muted desk-empty">${query.trim() ? k("app.desk.noMatch", { query: query.trim() }) : k("app.desk.empty")}</p>`;
  }
  return `<ul class="desk-list">${people
    .map((participant) => {
      const side = participant.checkedInAt
        ? `<span class="desk-in">${k("app.desk.checkedInAt", { time: clockText(participant.checkedInAt, locale) })}</span>`
        : mode === "check-in" && mayCheckIn(desk, participant)
          ? `<button type="button" class="primary desk-quick" data-quick-check-in="${escapeHtml(participant.id)}">${k("app.desk.checkIn")}</button>`
          : participant.status === "WITHDRAWN"
            ? ""
            : `<span class="muted">${k("app.desk.notCheckedIn")}</span>`;
      return `<li class="desk-row"${participant.checkedInAt ? " data-in" : ""}${participant.status === "WITHDRAWN" ? " data-withdrawn" : ""}>
        <button type="button" class="desk-person" data-person="${escapeHtml(participant.id)}">
          <strong>${escapeHtml(participant.name)}</strong>
          <span class="muted">${escapeHtml(subtitle(participant))}</span>
          <span class="desk-badges">${badgesHtml(participant)}${tileDotsHtml(participant)}</span>
        </button>
        <span class="desk-side">${side}</span>
      </li>`;
    })
    .join("")}</ul>`;
}

function tileHtml(desk: Desk, participant: DeskParticipant, tile: CheckTile, locale: string): string {
  const label = tileLabel(tile, translate);
  const state = tileStateText(tile.state, translate);
  const by = tile.checkedBy && tile.checkedAt ? `<small class="desk-tile-by">${k("app.desk.tile.by", { name: tile.checkedBy.name, time: clockText(tile.checkedAt, locale) })}</small>` : "";
  const inner = `<span class="desk-tile-label">${escapeHtml(label)}</span><small>${escapeHtml(state)}</small>${by}`;
  const id = escapeHtml(tileId(tile));
  return mayTapTile(desk, participant, tile)
    ? `<button type="button" class="desk-tile" data-tile="${id}" data-state="${tile.state}" aria-label="${escapeHtml(`${label}: ${state}`)}">${inner}</button>`
    : `<span class="desk-tile" data-state="${tile.state}" data-readonly>${inner}</span>`;
}

function noteHtml(tile: CheckTile): string {
  const id = escapeHtml(tileId(tile));
  return `<div class="desk-note">
      <label class="field"><span>${k("app.desk.tile.note", { tile: tileLabel(tile, translate) })}</span>
        <textarea rows="2" maxlength="500" data-note="${id}">${escapeHtml(tile.note ?? "")}</textarea></label>
      <div class="row"><button type="button" data-save-note="${id}">${k("app.desk.tile.saveNote")}</button></div>
    </div>`;
}

function checksBlockHtml(desk: Desk, participant: DeskParticipant, locale: string): string {
  if (participant.tiles.length === 0) {
    return `<section class="panel desk-checks"><h2>${k("app.desk.checks.title")}</h2><p class="muted">${k("app.desk.checks.none")}</p></section>`;
  }
  const tappable = participant.tiles.filter((tile) => mayTapTile(desk, participant, tile));
  const notes = participant.tiles.filter((tile) => tile.state === "FAILED");
  return `<section class="panel desk-checks">
      <h2>${k("app.desk.checks.title")}</h2>
      ${tappable.length > 0 ? `<p class="muted">${k("app.desk.checks.hint")}</p>` : ""}
      ${tappable.length > 0 && tappable.length < participant.tiles.length && desk.open ? `<p class="muted">${k("app.desk.checks.someReadOnly")}</p>` : ""}
      <div class="desk-tiles">${participant.tiles.map((tile) => tileHtml(desk, participant, tile, locale)).join("")}</div>
      ${notes
        .map((tile) =>
          mayTapTile(desk, participant, tile)
            ? noteHtml(tile)
            : tile.note
              ? `<p class="muted">${escapeHtml(`${tileLabel(tile, translate)}: ${tile.note}`)}</p>`
              : "",
        )
        .join("")}
    </section>`;
}

function checkInBlockHtml(desk: Desk, participant: DeskParticipant, locale: string): string {
  const status = participant.checkedInAt
    ? participant.checkedInBy
      ? k("app.desk.checkedInBy", { time: clockText(participant.checkedInAt, locale), name: participant.checkedInBy.name })
      : k("app.desk.checkedInAt", { time: clockText(participant.checkedInAt, locale) })
    : k("app.desk.notCheckedIn");
  const button = !mayCheckIn(desk, participant)
    ? ""
    : participant.checkedInAt
      ? `<button type="button" class="desk-big" data-undo-check-in>${k("app.desk.undoCheckIn")}</button>`
      : `<button type="button" class="primary desk-big desk-check-in" data-check-in>${k("app.desk.checkIn")}</button>`;
  return `<section class="panel desk-check-in-block"${participant.checkedInAt ? " data-in" : ""}>
      <p class="desk-in-status">${status}</p>
      ${button}
    </section>`;
}

/** The linking link of a person just added at the door (no QR at the desk, per spec 3.5c). */
export function doorLinkHtml(url: string): string {
  return `<section class="panel desk-link">
      <h2>${k("app.desk.door.link")}</h2>
      <input type="text" readonly value="${escapeHtml(url)}" data-link-text aria-label="${k("app.desk.door.link")}" />
      <div class="row"><button type="button" class="primary desk-big" data-copy>${k("app.desk.door.copy")}</button></div>
      <p class="muted">${k("app.desk.door.linkHint")}</p>
    </section>`;
}

function withdrawBlockHtml(participant: DeskParticipant): string {
  if (!participant.mayWithdraw) return "";
  const withdrawn = participant.status === "WITHDRAWN";
  return `<section class="panel">
      <p class="muted">${k(withdrawn ? "app.desk.withdraw.undoHint" : "app.desk.withdraw.hint")}</p>
      <div class="row"><button type="button"${withdrawn ? "" : ' class="danger"'} data-withdraw>${k(withdrawn ? "app.desk.withdraw.undo" : "app.desk.withdraw")}</button></div>
    </section>`;
}

/** One person: Check in / Undo and the tiles (checks first in checks mode). `linkUrl` after a door add. */
export function personHtml(desk: Desk, participant: DeskParticipant, mode: DeskMode, linkUrl: string | null, locale: string = currentLocale()): string {
  const checkIn = desk.rights.checkIn || participant.checkedInAt ? checkInBlockHtml(desk, participant, locale) : "";
  const checks = desk.rights.checks ? checksBlockHtml(desk, participant, locale) : "";
  const tournaments = participant.tournaments.length
    ? participant.tournaments.map((tournament) => tournament.name).join(", ")
    : translate("app.desk.person.noTournaments");
  return `<button type="button" class="back-link" data-to-list>← ${k("app.desk.backToList")}</button>
    ${linkUrl ? `<p class="desk-added" role="status">${k("app.desk.door.added", { name: participant.name })}</p>` : ""}
    <div class="desk-person-head">
      <h2 class="desk-name">${escapeHtml(participant.name)}</h2>
      ${participant.club ? `<p class="muted">${escapeHtml(participant.club.name)}</p>` : ""}
      <p>${escapeHtml(tournaments)}</p>
      <span class="desk-badges">${badgesHtml(participant)}</span>
    </div>
    ${mode === "checks" ? checks + checkIn : checkIn + checks}
    ${withdrawBlockHtml(participant)}
    ${linkUrl ? doorLinkHtml(linkUrl) : ""}`;
}

/** The optional club choice of the door form (empty without clubs). */
export function clubFieldHtml(clubs: Club[]): string {
  if (clubs.length === 0) return "";
  return `<label class="field" data-new-only data-club><span>${k("app.desk.door.club")}</span><select name="clubId"><option value="">${k(
    "app.desk.door.noClub",
  )}</option>${clubs.map((entry) => `<option value="${escapeHtml(entry.id)}">${escapeHtml(entry.name)}</option>`).join("")}</select></label>`;
}

/** Add at the door: a new person (name, club) or an existing one, tournaments open for door adds, volunteer. */
export function doorFormHtml(desk: Desk, clubs: Club[] | null): string {
  const tournaments =
    desk.doorTournaments.length > 0
      ? `<fieldset class="desk-fieldset"><legend>${k("app.desk.door.tournaments")}</legend>${desk.doorTournaments
          .map(
            (tournament) =>
              `<label class="desk-check"><input type="checkbox" name="tournamentIds" value="${escapeHtml(tournament.id)}" /> ${escapeHtml(tournament.name)}</label>`,
          )
          .join("")}</fieldset>`
      : `<p class="muted">${k("app.desk.door.noTournaments")}</p>`;
  const club = clubs ? clubFieldHtml(clubs) : "";
  return `<button type="button" class="back-link" data-to-list>← ${k("app.desk.backToList")}</button>
    <form class="panel desk-door" novalidate>
      <h2>${k("app.desk.door.title")}</h2>
      <div class="desk-picked" data-picked hidden>
        <span data-picked-name></span>
        <button type="button" class="link" data-unpick>${k("app.desk.door.unpick")}</button>
      </div>
      <label class="field" data-new-only><span>${k("app.desk.door.name")}</span><input name="name" autocomplete="off" maxlength="200" /></label>
      <label class="field" data-new-only><span>${k("app.desk.door.existing")}</span>
        <input type="search" name="people" autocomplete="off" placeholder="${k("app.desk.door.existingHint")}" /></label>
      <ul class="desk-people-results" data-people-results></ul>
      ${club}
      ${tournaments}
      <label class="desk-check"><input type="checkbox" name="isVolunteer" /> ${k("app.desk.door.volunteer")}</label>
      <p class="muted">${k("app.desk.door.volunteerHint")}</p>
      <p class="error" data-door-error role="alert" hidden></p>
      <div class="row">
        <button type="button" data-to-list>${k("app.desk.door.cancel")}</button>
        <button type="submit" class="primary desk-big">${k("app.desk.door.submit")}</button>
      </div>
    </form>`;
}

export function peopleResultsHtml(results: PersonSearchResult[]): string {
  if (results.length === 0) return `<li class="muted">${k("app.desk.door.searchNone")}</li>`;
  return results
    .map(
      (person) =>
        `<li><button type="button" class="desk-person" data-pick-user="${escapeHtml(person.userId)}" data-pick-name="${escapeHtml(person.name)}">
          <strong>${escapeHtml(person.name)}</strong><span class="muted">${escapeHtml([person.username, person.clubName].filter(Boolean).join(" · "))}</span>
        </button></li>`,
    )
    .join("");
}

// ---------- the screen ----------

type View = { kind: "list" } | { kind: "person"; id: string; linkCode: string | null } | { kind: "door" };

/** Draws the desk, refreshes it every 15 s; the returned function stops the timer and closes the camera. */
export async function renderDeskScreen(container: HTMLElement, context: AppContext, eventId: string, mode: DeskMode): Promise<() => void> {
  let desk: Desk;
  try {
    desk = await context.client.desk(eventId);
  } catch (error) {
    if (refusalReason(error) !== "NO_DESK_ACCESS") throw error;
    container.innerHTML = `<button type="button" class="back-link" data-back>← ${k("app.eventDay.backToEvent")}</button>
      <p class="muted">${escapeHtml(refusalMessage(error, translate))}</p>`;
    container.querySelector("[data-back]")!.addEventListener("click", () => context.navigate({ name: "event-day", eventId }));
    return () => undefined;
  }

  let filter: DeskFilter = defaultFilter(mode);
  let query = "";
  let view: View = { kind: "list" };
  let scanAvailable = false;
  let closeScanner: (() => void) | null = null;
  let pending = 0;
  let refreshing = false;
  let needsRefresh = false;
  const pendingFor = new Map<string, number>();
  const queues = new Map<string, Promise<unknown>>();
  const me = (): { id: string; name: string } | null => {
    const user = context.client.currentSession()?.user;
    return user ? { id: user.id, name: user.name } : null;
  };

  container.classList.add("day-screen", "desk-screen");
  container.innerHTML = `<div class="day-toolbar">
      <button type="button" class="back-link" data-back>← ${k("app.eventDay.backToEvent")}</button>
      <span class="muted" data-updated aria-live="polite"></span>
      <button type="button" class="day-refresh" data-refresh>${k("app.eventDay.refresh")}</button>
    </div>
    <p class="error" data-error role="alert" hidden></p>
    <div class="desk-head" data-head></div>
    <div class="desk-list-view" data-list-view>
      <input type="search" class="desk-search" data-search autocomplete="off" placeholder="${k("app.desk.search")}" aria-label="${k("app.desk.search")}" />
      <div data-filters></div>
      <div data-list></div>
    </div>
    <div class="desk-detail" data-detail hidden></div>`;
  const head = container.querySelector<HTMLElement>("[data-head]")!;
  const listView = container.querySelector<HTMLElement>("[data-list-view]")!;
  const filters = container.querySelector<HTMLElement>("[data-filters]")!;
  const list = container.querySelector<HTMLElement>("[data-list]")!;
  const detail = container.querySelector<HTMLElement>("[data-detail]")!;
  const updated = container.querySelector<HTMLElement>("[data-updated]")!;
  const errorLine = container.querySelector<HTMLElement>("[data-error]")!;
  const refreshButton = container.querySelector<HTMLButtonElement>("[data-refresh]")!;
  const search = container.querySelector<HTMLInputElement>("[data-search]")!;

  const find = (id: string): DeskParticipant | undefined => desk.participants.find((participant) => participant.id === id);
  const linkUrl = (code: string): string => `${window.location.origin}${href({ name: "link", code })}`;

  const drawList = (): void => {
    filters.innerHTML = deskFiltersHtml(desk, filter, query.trim() !== "");
    list.innerHTML = deskListHtml(desk, filter, query, mode);
  };
  const drawDetail = (): void => {
    if (view.kind !== "person") return;
    const participant = find(view.id);
    if (!participant) {
      view = { kind: "list" };
      draw();
      return;
    }
    // A note being typed survives redraws (the 15 s refresh, another tile's answer).
    const notes = (): HTMLTextAreaElement[] => [...detail.querySelectorAll<HTMLTextAreaElement>("textarea[data-note]")];
    const typed = new Map(notes().map((area) => [area.dataset.note!, area.value]));
    const focused = notes().find((area) => area === document.activeElement)?.dataset.note ?? null;
    detail.innerHTML = personHtml(desk, participant, mode, view.linkCode ? linkUrl(view.linkCode) : null);
    for (const area of notes()) {
      const value = typed.get(area.dataset.note!);
      if (value !== undefined) area.value = value;
      if (area.dataset.note === focused) area.focus();
    }
  };
  /** Redraws the head and the current view (the door form is drawn once, by `show`). */
  const draw = (): void => {
    head.innerHTML = deskHeadHtml(desk, mode, scanAvailable);
    listView.hidden = view.kind !== "list";
    detail.hidden = view.kind === "list";
    if (view.kind === "list") drawList();
    else if (view.kind === "person") drawDetail();
  };
  const show = (next: View): void => {
    view = next;
    if (next.kind === "door") {
      detail.innerHTML = doorFormHtml(desk, null);
      wireDoorForm();
    }
    draw();
    window.scrollTo?.({ top: 0 });
  };
  const stamp = (): void => {
    updated.textContent = t("app.eventDay.updated", {
      time: new Intl.DateTimeFormat(currentLocale(), { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date()),
    });
  };

  const refresh = async (): Promise<void> => {
    if (!container.isConnected) return;
    // A change on its way would be overwritten by older data: refresh once it has landed.
    if (pending > 0 || refreshing) {
      needsRefresh = true;
      return;
    }
    refreshing = true;
    refreshButton.disabled = true;
    try {
      const next = await context.client.desk(eventId);
      if (pending > 0) {
        needsRefresh = true;
      } else {
        desk = next;
        draw();
        stamp();
      }
      errorLine.hidden = true;
    } catch (caught) {
      if (caught instanceof SessionExpiredError) {
        context.sessionExpired();
        return;
      }
      errorLine.textContent = refusalMessage(caught, translate);
      errorLine.hidden = false;
    } finally {
      refreshing = false;
      refreshButton.disabled = false;
    }
  };

  /**
   * Shows `optimistic` at once, then sends `request` (one at a time per person, in tap order). The server's answer
   * replaces the guess once the last change for that person has landed; a refusal restores the person and refreshes.
   */
  const change = async (id: string, optimistic: (participant: DeskParticipant) => DeskParticipant, request: () => Promise<DeskParticipant>): Promise<void> => {
    const before = find(id);
    if (!before) return;
    desk = { ...desk, participants: replaceParticipant(desk.participants, optimistic(before)) };
    draw();
    pending++;
    pendingFor.set(id, (pendingFor.get(id) ?? 0) + 1);
    const queued = (queues.get(id) ?? Promise.resolve()).then(request);
    queues.set(id, queued.catch(() => undefined));
    try {
      const answer = await queued;
      if (pendingFor.get(id) === 1) desk = { ...desk, participants: replaceParticipant(desk.participants, answer) };
    } catch (caught) {
      if (caught instanceof SessionExpiredError) {
        context.sessionExpired();
        return;
      }
      desk = { ...desk, participants: replaceParticipant(desk.participants, before) };
      context.toast(refusalMessage(caught, translate));
      needsRefresh = true;
    } finally {
      pending--;
      pendingFor.set(id, (pendingFor.get(id) ?? 1) - 1);
      draw();
      if (pending === 0 && needsRefresh) {
        needsRefresh = false;
        void refresh();
      }
    }
  };

  const checkIn = (id: string, value: boolean): void => {
    const now = new Date().toISOString();
    void change(
      id,
      (participant) => withCheckIn(participant, value, now, me()),
      () => (value ? context.client.checkIn(id) : context.client.undoCheckIn(id)),
    );
  };

  const setTile = (id: string, key: CheckTileKey, state: CheckTile["state"], note: string | null): void => {
    const now = new Date().toISOString();
    void change(
      id,
      (participant) => withTileState(participant, key, state, note, now, me()),
      () => (state === "NONE" ? context.client.clearCheck(id, key) : context.client.setCheck(id, key, state, note)),
    );
  };

  const tileOf = (participant: DeskParticipant, id: string): CheckTile | undefined => {
    const key = parseTileId(id);
    return key ? participant.tiles.find((tile) => sameTile(tile, key)) : undefined;
  };

  const withdraw = async (participant: DeskParticipant): Promise<void> => {
    const undo = participant.status === "WITHDRAWN";
    const label = translate(undo ? "app.desk.withdraw.undo" : "app.desk.withdraw");
    const done = await controlDialog(context, {
      title: label,
      body: `<p>${k(undo ? "app.desk.withdraw.undoConfirm" : "app.desk.withdraw.confirm", { name: participant.name })}</p>`,
      submitLabel: label,
      danger: !undo,
      submit: async () => {
        await context.client.withdrawParticipant(eventId, participant.id, undo);
        return null;
      },
    });
    if (done) await refresh();
  };

  const openScanner = (): void => {
    closeScanner?.();
    closeScanner = openQrScanner((text) => {
      const id = parseParticipantQr(text);
      if (id === null) return translate("app.desk.scan.notParticipant");
      if (!find(id)) return translate("app.desk.scan.unknown");
      closeScanner = null;
      show({ kind: "person", id, linkCode: null });
      return null;
    });
  };

  function wireDoorForm(): void {
    const form = detail.querySelector<HTMLFormElement>("form.desk-door")!;
    const people = form.querySelector<HTMLInputElement>('input[name="people"]')!;
    const results = form.querySelector<HTMLElement>("[data-people-results]")!;
    const picked = form.querySelector<HTMLElement>("[data-picked]")!;
    const doorError = form.querySelector<HTMLElement>("[data-door-error]")!;
    let userId: string | null = null;
    let searchTimer: number | null = null;
    let searchToken = 0;

    // Clubs are optional: without them the form still works.
    void context.client
      .clubs()
      .then((clubs) => {
        if (!form.isConnected || form.querySelector("[data-club]")) return;
        results.insertAdjacentHTML("afterend", clubFieldHtml(clubs));
        if (userId !== null) form.querySelector("[data-club]")?.setAttribute("hidden", "");
      })
      .catch(() => undefined);

    const setPicked = (id: string | null, name: string): void => {
      userId = id;
      picked.hidden = id === null;
      picked.querySelector<HTMLElement>("[data-picked-name]")!.textContent = id ? translate("app.desk.door.picked", { name }) : "";
      form.querySelectorAll<HTMLElement>("[data-new-only]").forEach((element) => (element.hidden = id !== null));
      results.innerHTML = "";
      if (id === null) people.value = "";
    };

    people.addEventListener("input", () => {
      if (searchTimer !== null) window.clearTimeout(searchTimer);
      const text = people.value.trim();
      if (text.length < 2) {
        results.innerHTML = "";
        return;
      }
      searchTimer = window.setTimeout(() => {
        const token = ++searchToken;
        void context.client
          .peopleSearch(text)
          .then((found) => {
            if (token === searchToken && form.isConnected) results.innerHTML = peopleResultsHtml(found);
          })
          .catch((caught: unknown) => {
            if (caught instanceof SessionExpiredError) context.sessionExpired();
          });
      }, 250);
    });
    form.addEventListener("click", (event) => {
      const target = event.target as Element;
      const pick = target.closest<HTMLElement>("[data-pick-user]");
      if (pick) setPicked(pick.dataset.pickUser!, pick.dataset.pickName ?? "");
      if (target.closest("[data-unpick]")) setPicked(null, "");
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const name = String(data.get("name") ?? "");
      const tournamentIds = data.getAll("tournamentIds").map(String);
      const isVolunteer = data.get("isVolunteer") !== null;
      const problem = doorFormProblem({ name, userId, tournamentIds, isVolunteer });
      if (problem) {
        doorError.textContent = translate(problem);
        doorError.hidden = false;
        return;
      }
      const clubId = String(data.get("clubId") ?? "") || null;
      const input: DoorParticipantInput =
        userId !== null ? { userId, tournamentIds } : { name: name.trim(), clubId, tournamentIds };
      if (isVolunteer) input.isVolunteer = true;
      const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      submit.disabled = true;
      doorError.hidden = true;
      context.client
        .addAtDoor(eventId, input)
        .then((result) => {
          desk = { ...desk, participants: replaceParticipant(desk.participants, result.participant) };
          show({ kind: "person", id: result.participant.id, linkCode: result.linkCode });
          void refresh();
        })
        .catch((caught: unknown) => {
          if (caught instanceof SessionExpiredError) {
            context.sessionExpired();
            return;
          }
          doorError.textContent = refusalMessage(caught, translate);
          doorError.hidden = false;
          submit.disabled = false;
          if (refusalReason(caught) === "TOURNAMENT_CLOSED_FOR_DOOR") void refresh();
        });
    });
  }

  container.addEventListener("click", (event) => {
    const target = event.target as Element;
    const on = <E extends HTMLElement = HTMLElement>(selector: string): E | null => target.closest<E>(selector);
    if (on("[data-back]")) {
      context.navigate({ name: "event-day", eventId });
    } else if (on("[data-refresh]")) {
      void refresh();
    } else if (on("[data-filter]")) {
      filter = on("[data-filter]")!.dataset.filter as DeskFilter;
      query = "";
      search.value = "";
      drawList();
    } else if (on("[data-quick-check-in]")) {
      checkIn(on("[data-quick-check-in]")!.dataset.quickCheckIn!, true);
    } else if (on("[data-person]")) {
      show({ kind: "person", id: on("[data-person]")!.dataset.person!, linkCode: null });
    } else if (on("[data-to-list]")) {
      show({ kind: "list" });
    } else if (on("[data-door]")) {
      show({ kind: "door" });
    } else if (on("[data-scan]")) {
      openScanner();
    } else if (on("[data-copy]")) {
      const text = detail.querySelector<HTMLInputElement>("[data-link-text]");
      if (!text) return;
      const copy = navigator.clipboard?.writeText(text.value);
      if (copy) {
        copy.then(() => context.toast(translate("app.desk.door.copied"))).catch(() => text.select());
      } else {
        text.select();
      }
    } else if (view.kind === "person") {
      const participant = find(view.id);
      if (!participant) return;
      if (on("[data-withdraw]")) {
        void withdraw(participant);
      } else if (on("[data-check-in]")) {
        checkIn(participant.id, true);
      } else if (on("[data-undo-check-in]")) {
        checkIn(participant.id, false);
      } else if (on("[data-tile]")) {
        const tile = tileOf(participant, on("[data-tile]")!.dataset.tile!);
        if (tile) setTile(participant.id, tileKeyOf(tile), nextTileState(tile.state), null);
      } else if (on("[data-save-note]")) {
        const id = on("[data-save-note]")!.dataset.saveNote!;
        const tile = tileOf(participant, id);
        const note = [...detail.querySelectorAll<HTMLTextAreaElement>("textarea[data-note]")].find((area) => area.dataset.note === id);
        if (tile && note) {
          setTile(participant.id, tileKeyOf(tile), "FAILED", note.value.trim() || null);
        }
      }
    }
  });
  search.addEventListener("input", () => {
    query = search.value;
    drawList();
  });

  draw();
  stamp();
  void qrScanAvailable().then((available) => {
    scanAvailable = available;
    if (available) head.innerHTML = deskHeadHtml(desk, mode, scanAvailable);
  });
  const timer = window.setInterval(() => void refresh(), DAY_REFRESH_MS);
  return () => {
    window.clearInterval(timer);
    closeScanner?.();
  };
}
