import { escapeHtml, t } from "@hema/ui";
import type { DayArena, DayMatchDetail } from "../api-types";
import type { AppContext } from "../app-context";
import { fighterName } from "../mappers/day-overview";
import {
  changeText,
  controlRefusal,
  correctionExchange,
  correctionRows,
  dependentText,
  matchActions,
  type CorrectionExchange,
  type CorrectionRow,
  type MatchAction,
} from "../mappers/match-control";
import type { Translate } from "../mappers/translate";
import { SessionExpiredError } from "../participant-client";
import { formDialog } from "./dialogs";

/** The match page's "Put right" block and its dialogs, and replacing an official (plan 2026-12-23 phase 7). */

const translate = t as Translate;
const k = (key: string, params?: Record<string, string | number>): string => escapeHtml(translate(key, params));

let lastId = 0;
/** Not `crypto.randomUUID`: that is missing when the app is opened over plain http on the venue's network. */
const newId = (): string => `day-${Date.now().toString(36)}-${(++lastId).toString(36)}`;

/** Buttons for what can be done with the match now, and a warning for what already depends on its result. */
export function matchControlHtml(data: DayMatchDetail): string {
  if (!data.control) return "";
  const actions = matchActions(data);
  const dependents = data.control.dependents.map((dependent) => `<p class="control-warning" role="note">${escapeHtml(dependentText(dependent, translate))}</p>`).join("");
  const label = (action: MatchAction) => (action === "move" ? `app.control.move.${data.control!.moves}` : `app.control.${action}`);
  return `<section class="panel match-control">
      <h2>${k("app.control.title")}</h2>
      ${data.match.status === "RUNNING" ? `<p class="muted">${k("app.control.running")}</p>` : ""}
      ${dependents}
      <div class="row">${actions
        .map((action) => `<button type="button" data-match-action="${action}"${action === "disqualify" ? ' class="danger"' : ""}>${k(label(action))}</button>`)
        .join("")}</div>
    </section>`;
}

export function changesHtml(data: DayMatchDetail): string {
  const changes = data.full?.changes ?? [];
  if (changes.length === 0) return "";
  return `<h3>${k("app.control.changes")}</h3><ul class="day-corrections">${changes.map((change) => `<li>${escapeHtml(changeText(change, translate))}</li>`).join("")}</ul>`;
}

const reasonField = (): string =>
  `<label class="field"><span>${k("app.control.reason")}</span><input name="reason" maxlength="500" autocomplete="off" required /></label>`;

const isDouble = (row: Pick<CorrectionRow, "pointsA" | "pointsB">): boolean => row.pointsA > 0 && row.pointsB > 0;

/** One editable hit or deduction; the round only shows in matches of several rounds. */
export function correctionRowHtml(row: CorrectionRow, names: { a: string; b: string }, rounds: number): string {
  const points = (side: "A" | "B", value: number, name: string) =>
    // No inputmode: the iPhone's numeric keypad has no minus.
    `<input type="number" min="-10" max="10" step="1" name="points${side}" value="${value}" aria-label="${k("app.control.correct.points", { name })}" />`;
  return `<li class="correction-row" data-row="${escapeHtml(row.id)}" data-round="${row.round}">
      ${rounds > 1 ? `<input type="number" inputmode="numeric" min="1" max="${rounds}" name="round" value="${row.round}" aria-label="${k("app.control.correct.round")}" />` : ""}
      ${points("A", row.pointsA, names.a)}${points("B", row.pointsB, names.b)}
      <button type="button" data-remove-row aria-label="${k("app.control.correct.remove")}">×</button>
      <label class="field correction-double"${isDouble(row) ? "" : " hidden"}><span>${k("app.control.correct.double")}</span><select name="first">${([["", translate("app.control.correct.double.nobody")], ["A", names.a], ["B", names.b]] as const)
        .map(([value, label]) => `<option value="${value}"${value === (row.firstScorer ?? "") ? " selected" : ""}>${escapeHtml(label)}</option>`)
        .join("")}</select></label>
    </li>`;
}

export function correctionFormHtml(data: DayMatchDetail, rows: readonly CorrectionRow[]): string {
  const names = { a: fighterName(data.match.fighterA, translate), b: fighterName(data.match.fighterB, translate) };
  const rounds = data.control?.rounds ?? 1;
  const warnings = (side: "A" | "B", value: number, name: string) =>
    `<label class="field"><span>${k("app.control.correct.warnings", { name })}</span><input type="number" inputmode="numeric" min="0" max="99" step="1" name="warnings${side}" value="${value}" required /></label>`;
  return `<p class="muted">${k("app.control.correct.hint")}</p>
    <div class="correction-head"${rounds > 1 ? " data-rounds" : ""}>${rounds > 1 ? `<span>${k("app.control.correct.round")}</span>` : ""}<span>${escapeHtml(names.a)}</span><span>${escapeHtml(names.b)}</span><span></span></div>
    <ol class="correction-rows">${rows.map((row) => correctionRowHtml(row, names, rounds)).join("")}</ol>
    <div class="row"><button type="button" data-add-row>${k("app.control.correct.add")}</button><strong data-total></strong></div>
    <div class="correction-warnings">${warnings("A", data.full?.warningsA ?? 0, names.a)}${warnings("B", data.full?.warningsB ?? 0, names.b)}</div>`;
}

const firstOf = (value: string | undefined): "A" | "B" | null => (value === "A" || value === "B" ? value : null);

function rowsOf(form: HTMLFormElement): CorrectionRow[] {
  const number = (row: Element, name: string): number => {
    const value = row.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value.trim();
    return value === undefined || value === "" ? (name === "round" ? 1 : 0) : Number(value);
  };
  return [...form.querySelectorAll<HTMLElement>("[data-row]")].map((row) => ({
    id: row.dataset.row!,
    pointsA: number(row, "pointsA"),
    pointsB: number(row, "pointsB"),
    round: row.querySelector('[name="round"]') ? number(row, "round") : Number(row.dataset.round) || 1,
    firstScorer: firstOf(row.querySelector<HTMLSelectElement>('[name="first"]')?.value),
  }));
}

/** The score as the server counts it: a double only for who hit first, or for neither. */
export function correctionTotal(rows: readonly CorrectionRow[]): string {
  const sum = (side: "A" | "B") =>
    rows.reduce((total, row) => {
      const points = side === "A" ? row.pointsA : row.pointsB;
      return !Number.isFinite(points) || (isDouble(row) && row.firstScorer !== side) ? total : total + points;
    }, 0);
  return `${sum("A")} : ${sum("B")}`;
}

function setUpCorrection(form: HTMLFormElement, data: DayMatchDetail): void {
  const list = form.querySelector<HTMLElement>(".correction-rows")!;
  const total = form.querySelector<HTMLElement>("[data-total]")!;
  const names = { a: fighterName(data.match.fighterA, translate), b: fighterName(data.match.fighterB, translate) };
  const showTotal = (): void => {
    const rows = rowsOf(form);
    form.querySelectorAll<HTMLElement>(".correction-double").forEach((field, index) => (field.hidden = !isDouble(rows[index]!)));
    total.textContent = correctionTotal(rows);
  };
  form.addEventListener("input", showTotal);
  form.addEventListener("click", (event) => {
    const target = event.target as Element;
    if (target.closest("[data-add-row]")) {
      const round = rowsOf(form).at(-1)?.round ?? 1;
      list.insertAdjacentHTML("beforeend", correctionRowHtml({ id: newId(), pointsA: 0, pointsB: 0, round, firstScorer: null }, names, data.control?.rounds ?? 1));
      list.lastElementChild?.querySelector<HTMLInputElement>('[name="pointsA"]')?.select();
    } else if (target.closest("[data-remove-row]")) {
      target.closest("[data-row]")!.remove();
    }
    showTotal();
  });
  showTotal();
}

function radios(name: string, options: Array<{ value: string; label: string }>, chosen = 0): string {
  return `<div class="choice-list">${options
    .map((option, index) => `<label class="desk-check"><input type="radio" name="${name}" value="${escapeHtml(option.value)}"${index === chosen ? " checked" : ""} /> ${escapeHtml(option.label)}</label>`)
    .join("")}</div>`;
}

function select(name: string, label: string, options: Array<{ value: string; label: string }>): string {
  return `<label class="field"><span>${escapeHtml(label)}</span><select name="${name}">${options
    .map((option) => `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`)
    .join("")}</select></label>`;
}

/** The form of a match action, without its reason; also what the dialog's title and button say. */
export function actionFormHtml(data: DayMatchDetail, action: Exclude<MatchAction, "correct">): string {
  const { match } = data;
  const control = data.control!;
  const sides = ([["A", match.fighterA], ["B", match.fighterB]] as const).flatMap(([side, fighter]) => (fighter ? [{ side, fighter }] : []));
  switch (action) {
    case "reset":
      return `<p>${k("app.control.reset.hint")}</p>`;
    case "disqualify":
      return `<p>${k("app.control.disqualify.hint")}</p>
        ${radios("entryId", sides.filter(({ side }) => control.disqualified[side] === null).map(({ fighter }) => ({ value: fighter.entryId, label: fighter.name })))}
        <fieldset class="desk-fieldset"><legend>${k("app.control.disqualify.scope")}</legend>${radios("scope", [
          { value: "MATCH", label: translate("app.control.disqualify.MATCH") },
          { value: "TOURNAMENT", label: translate("app.control.disqualify.TOURNAMENT", { tournament: data.tournament.name }) },
        ])}</fieldset>`;
    case "undo-disqualification":
      return `<p>${k("app.control.undo-disqualification.hint")}</p>
        ${radios("entryId", sides.filter(({ side }) => control.disqualified[side] !== null).map(({ fighter }) => ({ value: fighter.entryId, label: fighter.name })))}`;
    case "fighter":
      return `<p>${k(match.status === "DONE" ? "app.control.fighter.hintFought" : "app.control.fighter.hint")}</p>
        ${select("side", translate("app.control.fighter.out"), [
          { value: "A", label: fighterName(match.fighterA, translate) },
          { value: "B", label: fighterName(match.fighterB, translate) },
        ])}
        ${select("entryId", translate("app.control.fighter.in"), control.fighters.map((fighter) => ({ value: fighter.entryId, label: fighter.name })))}`;
    case "move":
      return `<p>${k(`app.control.move.${control.moves}.hint`)}</p>
        ${select("arenaId", translate("app.control.move.to"), control.arenas.map((arena) => ({ value: arena.id, label: arena.name })))}`;
  }
}

/** Opens the dialog of `action`; resolves with the changed match, or null when cancelled. */
export async function runMatchAction(context: AppContext, eventId: string, data: DayMatchDetail, action: MatchAction): Promise<DayMatchDetail | null> {
  const names = { nameA: fighterName(data.match.fighterA, translate), nameB: fighterName(data.match.fighterB, translate) };
  const matchId = data.match.id;
  const title = action === "move" ? `app.control.move.${data.control!.moves}` : `app.control.${action}`;
  let changed: DayMatchDetail | null = null;
  await controlDialog(context, {
    title: translate(title),
    body: `<p class="muted">${k("app.eventDay.match.title", names)}</p>
      ${action === "correct" ? correctionFormHtml(data, correctionRows(data, newId)) : actionFormHtml(data, action)}
      ${reasonField()}`,
    submitLabel: translate(title),
    danger: action === "disqualify" || action === "reset",
    setUp: action === "correct" ? (form) => setUpCorrection(form, data) : undefined,
    submit: async (form) => {
      const values = new FormData(form);
      const text = (name: string) => String(values.get(name) ?? "").trim();
      const reason = text("reason");
      if (reason === "") return translate("app.control.refusal.REASON_REQUIRED");
      if (action === "correct") {
        const exchanges: CorrectionExchange[] = [];
        for (const row of rowsOf(form)) {
          const result = correctionExchange(row);
          if ("problem" in result) return translate(result.problem);
          exchanges.push(result.exchange);
        }
        changed = await context.client.correctDayMatch(eventId, matchId, {
          exchanges,
          warningsLeft: Number(text("warningsA")),
          warningsRight: Number(text("warningsB")),
          reason,
        });
        return null;
      }
      const input: Record<string, string> = { reason };
      for (const name of ["entryId", "scope", "side", "arenaId"]) if (values.has(name)) input[name] = text(name);
      changed = await context.client.changeDayMatch(eventId, matchId, action, input);
      return null;
    },
  });
  if (changed) context.toast(translate("app.control.saved"));
  return changed;
}

/** A form dialog that stays open with the reason when the server refuses. `submit` answers a problem, or null when done. */
export function controlDialog(
  context: AppContext,
  spec: { title: string; body: string; submitLabel: string; danger?: boolean; setUp?: ((form: HTMLFormElement) => void) | undefined; submit(form: HTMLFormElement): Promise<string | null> },
): Promise<boolean> {
  let expired = false;
  return formDialog({
    ...spec,
    submit: async (form) => {
      try {
        return await spec.submit(form);
      } catch (error) {
        if (error instanceof SessionExpiredError) {
          expired = true;
          return null;
        }
        return controlRefusal(error, translate);
      }
    },
  }).then((done) => {
    if (expired) context.sessionExpired();
    return done && !expired;
  });
}

// ---------- officials ----------

export function officialsHtml(officials: DayArena["phases"][number]["officials"]): string {
  if (officials === null) return "";
  return `<h3>${k("app.control.officials")}</h3>${
    officials.length === 0
      ? `<p class="muted">${k("app.control.officials.none")}</p>`
      : `<ul class="day-officials">${officials
          .map(
            (official) => `<li><span><strong>${escapeHtml(official.name)}</strong> <span class="muted">${k(`app.eventDay.duty.${official.role}`)}</span></span>
              <button type="button" data-replace-official="${escapeHtml(official.id)}">${k("app.control.official.replace")}</button></li>`,
          )
          .join("")}</ul>`
  }`;
}

/** Asks who takes over the duty; true once replaced. */
export async function replaceOfficial(context: AppContext, eventId: string, data: DayArena, dutyId: string): Promise<boolean> {
  const official = data.phases.flatMap((phase) => phase.officials ?? []).find((candidate) => candidate.id === dutyId);
  if (!official) return false;
  let candidates;
  try {
    candidates = await context.client.dutyCandidates(eventId, dutyId);
  } catch (error) {
    if (error instanceof SessionExpiredError) context.sessionExpired();
    else context.toast(controlRefusal(error, translate));
    return false;
  }
  if (candidates.length === 0) {
    context.toast(translate("app.control.official.nobody"));
    return false;
  }
  const done = await controlDialog(context, {
    title: translate("app.control.official.title", { name: official.name }),
    body: select(
      "userId",
      translate("app.control.official.by"),
      candidates.map((candidate) => ({
        value: candidate.userId,
        label: [candidate.name, candidate.checkedIn ? "" : translate("app.desk.notCheckedIn"), candidate.prefers ? translate("app.control.official.prefers") : ""].filter(Boolean).join(" · "),
      })),
    ),
    submitLabel: translate("app.control.official.replace"),
    submit: async (form) => {
      await context.client.replaceDuty(eventId, dutyId, String(new FormData(form).get("userId") ?? ""));
      return null;
    },
  });
  if (done) context.toast(translate("app.control.saved"));
  return done;
}
