import { escapeHtml, t } from "@hema/ui";
import type { DayDutyRole, DayOfficial, DayVolunteers, DutyCandidate, MessageAnswer } from "../api-types";
import type { AppContext } from "../app-context";
import { dutyRoleText } from "../mappers/day-overview";
import { controlRefusal } from "../mappers/match-control";
import type { Translate } from "../mappers/translate";
import { SessionExpiredError } from "../participant-client";
import { overviewScreen } from "./day-overview";
import { controlDialog } from "./match-control";

/** `/events/:id/volunteers` (plan 2026-12-23 phase 8): who confirmed, who is missing, replacing and adding officials. */

const translate = t as Translate;
const k = (key: string, params?: Record<string, string | number>): string => escapeHtml(translate(key, params));
const ROLES: readonly DayDutyRole[] = ["JUDGE", "JURY", "TABLE", "FACILITATOR"];

export function confirmationChip({ confirmation, hasAccount }: Pick<DayOfficial, "confirmation" | "hasAccount">): string {
  const { state, openMinutes, seen } = confirmation;
  // Without an account nobody sees the request.
  if (!hasAccount && (state === "ASKED" || state === "NOT_ASKED")) return `<span class="day-chip">${k("app.volunteers.state.inPerson")}</span>`;
  const tone = { NOT_ASKED: "neutral", ASKED: "live", YES: "good", NO: "bad" }[state];
  const text = state === "ASKED" ? translate(seen ? "app.volunteers.state.seen" : "app.volunteers.state.ASKED", { minutes: openMinutes ?? 0 }) : translate(`app.volunteers.state.${state}`);
  return `<span class="day-chip" data-tone="${tone}">${escapeHtml(text)}</span>`;
}

/** An official with their confirmation and what can be done; the same on the volunteers page and on an arena. */
export function officialHtml(official: DayOfficial, done: boolean): string {
  const { confirmation, problem, proposal } = official;
  const button = (attribute: string, label: string, primary = false) =>
    `<button type="button"${primary ? ' class="primary"' : ""} ${attribute}="${escapeHtml(official.id)}">${label}</button>`;
  const actions = done ? "" : [
    problem && proposal ? button("data-replace-official", k("app.volunteers.replaceBy", { name: proposal.name }), true) : button("data-replace-official", k("app.control.official.replace")),
    confirmation.state === "YES" ? "" : button('data-said="YES" data-duty', k("app.volunteers.said.YES")),
    confirmation.state === "NO" ? "" : button('data-said="NO" data-duty', k("app.volunteers.said.NO")),
    confirmation.state === "YES" || !official.hasAccount ? "" : button("data-ask", k(confirmation.state === "NOT_ASKED" ? "app.volunteers.ask" : "app.volunteers.askAgain")),
  ].join("");
  const notes = [
    problem === "NOT_HERE" ? translate("app.volunteers.notHere") : "",
    problem && !proposal ? translate("app.control.official.nobody") : "",
    confirmation.recordedBy ? translate("app.volunteers.recordedBy", { name: confirmation.recordedBy }) : "",
  ].filter(Boolean);
  return `<li${problem ? " data-problem" : ""}>
      <p class="official-head"><span><strong>${escapeHtml(official.name)}</strong> <span class="muted">${escapeHtml(dutyRoleText(official.role, translate))}</span></span>${confirmationChip(official)}</p>
      ${notes.length > 0 ? `<p class="muted">${escapeHtml(notes.join(" "))}</p>` : ""}
      ${actions ? `<div class="row">${actions}</div>` : ""}
    </li>`;
}

export function officialsHtml(officials: readonly DayOfficial[] | null, done = false): string {
  if (officials === null) return "";
  return `<h3>${k("app.control.officials")}</h3>${
    officials.length === 0
      ? `<p class="muted">${k("app.control.officials.none")}</p>`
      : `<ul class="day-officials">${officials.map((official) => officialHtml(official, done)).join("")}</ul>`
  }`;
}

export function volunteersHtml(data: DayVolunteers): string {
  const all = data.phases.flatMap((phase) => phase.officials);
  const problems = all.filter((official) => official.problem !== null).length;
  const head = `<div>
      <p class="eyebrow">${k("app.eventDay.title")}</p>
      <h1>${k("app.volunteers.title")}</h1>
      <p class="muted">${k("app.volunteers.confirmed", { confirmed: all.filter((official) => official.confirmation.state === "YES").length, total: all.length })}${
        problems > 0 ? ` · <strong class="problem">${k("app.volunteers.problems", { count: problems })}</strong>` : ""
      }</p>
    </div>`;
  if (data.phases.length === 0) return `${head}<p class="muted">${k("app.volunteers.empty")}</p>`;
  return head + data.phases
    .map((phase) => `<section class="panel day-phase" data-status="${phase.status}">
        <div>
          <h2>${escapeHtml(`${phase.expectedStartTime} · ${phase.arena.name}`)}</h2>
          <p class="muted">${escapeHtml(`${phase.tournament.name} · ${phase.stage.name} · ${phase.slot.label}`)}</p>
        </div>
        ${officialsHtml(phase.officials)}
        <div class="row">
          ${phase.officials.some((official) => official.confirmation.state === "NOT_ASKED") ? `<button type="button" data-ask-phase="${escapeHtml(phase.id)}">${k("app.volunteers.askAll")}</button>` : ""}
          <button type="button" data-add-official="${escapeHtml(phase.id)}">${k("app.volunteers.add")}</button>
        </div>
      </section>`)
    .join("");
}

export function candidateOptionsHtml(candidates: readonly DutyCandidate[], chosen: string | null = null): string {
  return candidates
    .map((candidate) => {
      const label = [
        candidate.name,
        candidate.checkedIn ? "" : translate("app.desk.notCheckedIn"),
        candidate.prefers ? translate("app.control.official.prefers") : "",
        translate("app.volunteers.duties", { count: candidate.duties }),
      ].filter(Boolean).join(" · ");
      return `<option value="${escapeHtml(candidate.userId)}"${candidate.userId === chosen ? " selected" : ""}>${escapeHtml(label)}</option>`;
    })
    .join("");
}

const agreedField = (): string => `<label class="check"><input type="checkbox" name="agreed" /> <span>${k("app.volunteers.agreed")}</span></label>`;

/** Asks who takes over the duty, the proposed person first; true once replaced. */
async function replaceOfficial(context: AppContext, eventId: string, official: DayOfficial): Promise<boolean> {
  const candidates = await context.client.dutyCandidates(eventId, official.id);
  if (candidates.length === 0) {
    context.toast(translate("app.control.official.nobody"));
    return false;
  }
  return controlDialog(context, {
    title: translate("app.control.official.title", { name: official.name }),
    body: `<label class="field"><span>${k("app.control.official.by")}</span><select name="userId">${candidateOptionsHtml(candidates, official.proposal?.userId)}</select></label>${agreedField()}`,
    submitLabel: translate("app.control.official.replace"),
    submit: async (form) => {
      const values = new FormData(form);
      await context.client.replaceDuty(eventId, official.id, String(values.get("userId")), values.has("agreed"));
      return null;
    },
  });
}

async function addOfficial(context: AppContext, eventId: string, phaseId: string): Promise<boolean> {
  return controlDialog(context, {
    title: translate("app.volunteers.add"),
    body: `<label class="field"><span>${k("app.volunteers.role")}</span><select name="role">${ROLES.map((role) => `<option value="${role}">${escapeHtml(dutyRoleText(role, translate))}</option>`).join("")}</select></label>
      <label class="field"><span>${k("app.volunteers.who")}</span><select name="userId"></select></label>${agreedField()}`,
    submitLabel: translate("app.volunteers.add"),
    setUp: (form) => {
      const role = form.querySelector<HTMLSelectElement>("[name=role]")!;
      const person = form.querySelector<HTMLSelectElement>("[name=userId]")!;
      const fill = async (): Promise<void> => {
        const wanted = role.value as DayDutyRole;
        person.innerHTML = "";
        try {
          const candidates = await context.client.phaseCandidates(eventId, phaseId, wanted);
          if (role.value === wanted) person.innerHTML = candidateOptionsHtml(candidates);
        } catch (error) {
          context.toast(controlRefusal(error, translate));
        }
      };
      role.addEventListener("change", () => void fill());
      void fill();
    },
    submit: async (form) => {
      const values = new FormData(form);
      const userId = String(values.get("userId") ?? "");
      if (userId === "") return translate("app.control.official.nobody");
      await context.client.addDuty(eventId, phaseId, { userId, role: values.get("role") as DayDutyRole, agreed: values.has("agreed") });
      return null;
    },
  });
}

/** Handles a press on an official's buttons; true when something changed. */
export async function officialAction(context: AppContext, eventId: string, officials: readonly DayOfficial[], target: Element): Promise<boolean> {
  const replace = target.closest<HTMLElement>("[data-replace-official]")?.dataset.replaceOfficial;
  const said = target.closest<HTMLElement>("[data-said]");
  const ask = target.closest<HTMLElement>("[data-ask]")?.dataset.ask;
  const askPhase = target.closest<HTMLElement>("[data-ask-phase]")?.dataset.askPhase;
  const add = target.closest<HTMLElement>("[data-add-official]")?.dataset.addOfficial;
  let done = true;
  try {
    if (replace) {
      const official = officials.find((candidate) => candidate.id === replace);
      done = official !== undefined && (await replaceOfficial(context, eventId, official));
    } else if (said) await context.client.recordDutyAnswer(eventId, said.dataset.duty!, said.dataset.said as MessageAnswer);
    else if (ask) await context.client.askDuty(eventId, ask);
    else if (askPhase) await context.client.askPhase(eventId, askPhase);
    else if (add) done = await addOfficial(context, eventId, add);
    else return false;
  } catch (error) {
    if (error instanceof SessionExpiredError) context.sessionExpired();
    else context.toast(controlRefusal(error, translate));
    return false;
  }
  if (done) context.toast(translate(ask || askPhase ? "app.volunteers.asked" : "app.control.saved"));
  return done;
}

export function renderVolunteersScreen(container: HTMLElement, context: AppContext, eventId: string): Promise<() => void> {
  return overviewScreen<DayVolunteers>(container, context, {
    load: () => context.client.dayVolunteers(eventId),
    html: volunteersHtml,
    back: { label: t("app.eventDay.backToEvent"), route: { name: "event-day", eventId } },
    onClick: async (target, data, refresh) => {
      if (await officialAction(context, eventId, data.phases.flatMap((phase) => phase.officials), target)) await refresh();
    },
  });
}
