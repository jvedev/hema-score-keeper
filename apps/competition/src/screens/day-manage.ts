import { escapeHtml, t } from "@hema/ui";
import type { DayEvent, DayTimeline, EventAction, GoLiveChecklist } from "../api-types";
import type { AppContext } from "../app-context";
import { dayActions } from "../mappers/match-control";
import type { Translate } from "../mappers/translate";
import { overviewScreen } from "./day-overview";
import { controlDialog } from "./match-control";

/** `/events/:id/manage` (Event admins): the Event's status and its time slots (plan 2026-12-23 phase 7). */

const translate = t as Translate;
const k = (key: string, params?: Record<string, string | number>): string => escapeHtml(translate(key, params));

export interface ManageData {
  event: DayEvent;
  timeline: DayTimeline;
}

type Slot = DayTimeline["slots"][number];

/** The slot after the current one; the first when none is current yet. */
export function nextSlotOf(timeline: DayTimeline): Slot | null {
  const index = timeline.slots.findIndex((slot) => slot.id === timeline.currentSlotId);
  return timeline.slots[index + 1] ?? null;
}

function shiftText(minutes: number): string {
  if (minutes === 0) return "";
  return translate(minutes > 0 ? "app.manage.shiftedLater" : "app.manage.shiftedEarlier", { minutes: Math.abs(minutes) });
}

export function manageHtml({ event, timeline }: ManageData): string {
  const actions = dayActions(event.allowedActions);
  const current = timeline.slots.find((slot) => slot.id === timeline.currentSlotId) ?? null;
  const next = nextSlotOf(timeline);
  const live = event.status === "LIVE";
  const line = (label: string, slot: Slot | null, empty: string) => `<div class="manage-slot">
      <span class="day-label">${k(label)}</span>
      ${slot ? `<strong>${escapeHtml(`${slot.plannedStartTime} · ${slot.label}`)}</strong>${slot.shiftMinutes === 0 ? "" : `<small class="muted">${escapeHtml(shiftText(slot.shiftMinutes))}</small>`}` : `<span class="muted">${k(empty)}</span>`}
    </div>`;
  const slotButtons = live && next
    ? `<div class="row">
        <button type="button" class="primary" data-next-slot="${escapeHtml(next.id)}">${k("app.manage.next")}</button>
        <button type="button" data-shift-slot="${escapeHtml(next.id)}">${k("app.manage.startIn")}</button>
        ${next.shiftMinutes === 0 ? "" : `<button type="button" data-unshift-slot="${escapeHtml(next.id)}">${k("app.manage.unshift")}</button>`}
      </div>`
    : live ? "" : `<p class="muted">${k("app.manage.notLive")}</p>`;
  return `<div>
      <p class="eyebrow">${escapeHtml(event.eventName)}</p>
      <h1>${k("app.manage.title")}</h1>
    </div>
    <section class="panel">
      <h2>${k("app.manage.slots")}</h2>
      ${line("app.manage.current", current, "app.manage.noCurrent")}
      ${line("app.manage.upNext", next, "app.manage.noNext")}
      ${slotButtons}
    </section>
    <section class="panel">
      <h2>${k("app.manage.status")}</h2>
      <p>${k(`events.status.${event.status}`)}</p>
      ${
        actions.length > 0
          ? `<div class="row">${actions.map((action) => `<button type="button" data-transition="${action}"${action === "GO_LIVE" ? ' class="primary"' : ""}>${k(`events.action.${action}`)}</button>`).join("")}</div>`
          : `<p class="muted">${k("app.manage.noActions")}</p>`
      }
    </section>`;
}

export function checklistHtml(checklist: GoLiveChecklist): string {
  const list = (title: string, items: string[]) =>
    items.length === 0 ? "" : `<div><strong>${k(title)}</strong><ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></div>`;
  const warnings = [
    list("events.goLiveChecklist.tournamentsWithoutFighters", checklist.tournamentsWithoutFighters.map((item) => item.name)),
    list("events.goLiveChecklist.unscheduledStages", checklist.unscheduledStages.map((item) => `${item.tournamentName} · ${item.stageName}`)),
    checklist.scheduleOverrunsEnd ? `<p>${k("events.goLiveChecklist.scheduleOverrunsEnd")}</p>` : "",
    list("events.goLiveChecklist.understaffed", checklist.understaffedPhases.map((item) => translate("events.goLiveChecklist.understaffedItem", {
      time: item.startTime,
      arena: item.arenaName,
      tournament: item.tournamentName,
      stage: item.stageName,
      role: translate(`events.officialRole.${item.role}`),
      assigned: item.assigned,
      required: item.required,
    }))),
    list("events.goLiveChecklist.notCheckedIn", checklist.notCheckedIn.map((item) => item.name)),
  ].join("");
  return `<div class="checklist">${warnings ? `<p>${k("events.goLiveChecklist.intro")}</p>${warnings}` : `<p>${k("events.goLiveChecklist.allClear")}</p>`}</div>`;
}

const optionalReason = (): string => `<label class="field"><span>${k("app.manage.reasonOptional")}</span><input name="reason" maxlength="500" autocomplete="off" /></label>`;
const reasonOf = (form: HTMLFormElement): string => String(new FormData(form).get("reason") ?? "").trim();

async function transition(context: AppContext, eventId: string, action: EventAction): Promise<boolean> {
  const label = translate(`events.action.${action}`);
  const body = action === "GO_LIVE" ? checklistHtml(await context.client.goLiveChecklist(eventId)) : `<p>${k(`app.manage.confirm.${action}`)}</p>`;
  return controlDialog(context, {
    title: label,
    body: action === "REOPEN" ? `${body}<label class="field"><span>${k("events.reopenReason")}</span><input name="reason" maxlength="500" required /></label>` : body,
    submitLabel: label,
    danger: action === "FINISH",
    submit: async (form) => {
      const reason = reasonOf(form);
      if (action === "REOPEN" && reason === "") return translate("app.control.refusal.REASON_REQUIRED");
      await context.client.transitionEvent(eventId, action, reason || undefined);
      return null;
    },
  });
}

export function renderDayManageScreen(container: HTMLElement, context: AppContext, eventId: string): Promise<() => void> {
  return overviewScreen<ManageData>(container, context, {
    load: async () => {
      const [event, timeline] = await Promise.all([context.client.event(eventId), context.client.dayTimeline(eventId)]);
      return { event, timeline };
    },
    html: manageHtml,
    back: { label: t("app.eventDay.backToEvent"), route: { name: "event-day", eventId } },
    onClick: async (target, data, refresh) => {
      const slotOf = (id: string) => data.timeline.slots.find((slot) => slot.id === id);
      const nextButton = target.closest<HTMLElement>("[data-next-slot]");
      const shiftButton = target.closest<HTMLElement>("[data-shift-slot]");
      const unshiftButton = target.closest<HTMLElement>("[data-unshift-slot]");
      const transitionButton = target.closest<HTMLElement>("[data-transition]");
      let done = false;
      if (nextButton) {
        const id = nextButton.dataset.nextSlot!;
        done = await controlDialog(context, {
          title: translate("app.manage.next"),
          body: `<p>${k("app.manage.nextHint", { label: slotOf(id)?.label ?? "" })}</p>${optionalReason()}`,
          submitLabel: translate("app.manage.next"),
          submit: async (form) => {
            await context.client.setCurrentSlot(eventId, id, reasonOf(form));
            return null;
          },
        });
      } else if (shiftButton) {
        const id = shiftButton.dataset.shiftSlot!;
        done = await controlDialog(context, {
          title: translate("app.manage.startIn"),
          body: `<p>${k("app.manage.startInHint", { label: slotOf(id)?.label ?? "" })}</p>
            <label class="field"><span>${k("app.manage.minutes")}</span><input type="number" inputmode="numeric" name="minutes" min="0" max="600" step="1" value="15" required /></label>${optionalReason()}`,
          submitLabel: translate("app.manage.move"),
          submit: async (form) => {
            const minutes = Number(new FormData(form).get("minutes"));
            if (!Number.isInteger(minutes) || minutes < 0 || minutes > 600) return translate("app.manage.minutesProblem");
            await context.client.shiftSlot(eventId, id, minutes, reasonOf(form));
            return null;
          },
        });
      } else if (unshiftButton) {
        const id = unshiftButton.dataset.unshiftSlot!;
        done = await controlDialog(context, {
          title: translate("app.manage.unshift"),
          body: `<p>${k("app.manage.unshiftHint", { label: slotOf(id)?.label ?? "" })}</p>${optionalReason()}`,
          submitLabel: translate("app.manage.unshift"),
          submit: async (form) => {
            await context.client.shiftSlot(eventId, id, null, reasonOf(form));
            return null;
          },
        });
      } else if (transitionButton) {
        done = await transition(context, eventId, transitionButton.dataset.transition as EventAction);
      }
      if (done) {
        context.toast(translate("app.control.saved"));
        await refresh();
      }
    },
  });
}
