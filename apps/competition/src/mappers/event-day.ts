import type { EventDayEvent, EventRoleName } from "../api-types";
import type { Translate } from "./translate";

/**
 * The sections of the Event-day page (plan phase 3, decision 8), one per role the person has, plus the
 * overviews everyone with a place in the Event sees (phase 4).
 * `later`: its content comes in a later phase; the card only says what it will be for.
 */
export type EventDaySectionKind =
  | "my-code"
  | "my-matches"
  | "my-duties"
  | "ringmaster"
  | "arenas"
  | "timeline"
  | "brackets"
  | "event-admin"
  | "head-referee"
  | "volunteer-coordinator"
  | "director"
  | "check-in-desk"
  | "gear-check";

export interface EventDaySection {
  kind: EventDaySectionKind;
  title: string;
  description: string;
  later: boolean;
  /** An extra line about what already works (volunteer coordinator: replacing an official from an arena). */
  note: string | null;
}

/** The Event's line on Home and at the top of its page. */
export interface EventDaySummary {
  id: string;
  name: string;
  /** Date and start time, e.g. "Sat 21 December · 09:00"; empty without a date. */
  when: string;
  status: string;
  /** The person's roles, e.g. "Fighter", "Head referee: Longsword". */
  chips: string[];
}

const ROLE_SECTION: Record<EventRoleName, EventDaySectionKind> = {
  HEAD_REFEREE: "head-referee",
  VOLUNTEER_COORDINATOR: "volunteer-coordinator",
  DIRECTOR: "director",
  CHECK_IN_DESK: "check-in-desk",
  GEAR_CHECKER: "gear-check",
};

/** Page order: what is about the person first, then the roles from the widest to the narrowest. */
const ORDER: readonly EventDaySectionKind[] = [
  "my-code",
  "my-matches",
  "my-duties",
  "ringmaster",
  "arenas",
  "timeline",
  "brackets",
  "event-admin",
  "head-referee",
  "volunteer-coordinator",
  "director",
  "check-in-desk",
  "gear-check",
];

/** Chip order: fighter and volunteer first, then the Event roles in the order of the page. */
const ROLE_ORDER: readonly EventRoleName[] = ["HEAD_REFEREE", "VOLUNTEER_COORDINATOR", "DIRECTOR", "CHECK_IN_DESK", "GEAR_CHECKER"];

export function eventDaySections(event: EventDayEvent, translate: Translate): EventDaySection[] {
  const kinds = new Set<EventDaySectionKind>();
  if (event.participantId !== null) kinds.add("my-code");
  if (event.fights) kinds.add("my-matches");
  // A ringmaster duty is a duty too, even for someone not entered as a volunteer.
  if (event.volunteers || event.ringmaster) kinds.add("my-duties");
  if (event.ringmaster) kinds.add("ringmaster");
  // Everyone with a place in the Event sees the overviews.
  kinds.add("arenas");
  kinds.add("timeline");
  kinds.add("brackets");
  if (event.isEventAdmin) kinds.add("event-admin");
  for (const role of event.roles) kinds.add(ROLE_SECTION[role.role]);
  // Phase 5 decision 11: head referees and Event admins run both desk screens; the coordinator checks people in.
  const headReferee = event.roles.some((role) => role.role === "HEAD_REFEREE");
  if (event.isEventAdmin || headReferee || event.roles.some((role) => role.role === "VOLUNTEER_COORDINATOR")) kinds.add("check-in-desk");
  if (event.isEventAdmin || headReferee) kinds.add("gear-check");
  return ORDER.filter((kind) => kinds.has(kind)).map((kind) => ({
    kind,
    title: translate(`app.eventDay.section.${kind}`),
    description: kind === "head-referee" ? headRefereeScope(event, translate) : translate(`app.eventDay.section.${kind}.description`),
    later: !LIVE_SECTIONS.has(kind),
    note: kind === "volunteer-coordinator" ? translate("app.eventDay.section.officialsNote") : null,
  }));
}

/** Sections with working content; the other role sections arrive in later phases. */
const LIVE_SECTIONS: ReadonlySet<EventDaySectionKind> = new Set([
  "my-code",
  "my-matches",
  "my-duties",
  "ringmaster",
  "arenas",
  "timeline",
  "brackets",
  "event-admin",
  "head-referee",
  "check-in-desk",
  "gear-check",
]);

/** A head referee may hold the role for several tournaments, or for the whole Event. */
function headRefereeScope(event: EventDayEvent, translate: Translate): string {
  const scopes = headRefereeRoles(event).map((role) =>
    role.tournamentName ?? translate("app.eventDay.wholeEvent"),
  );
  return translate("app.eventDay.section.head-referee.description", { scope: scopes.join(", ") });
}

function headRefereeRoles(event: EventDayEvent): EventDayEvent["roles"] {
  const roles = event.roles.filter((role) => role.role === "HEAD_REFEREE");
  // The whole Event covers every tournament: no need to list them too.
  const whole = roles.find((role) => role.tournamentId === null);
  return whole ? [whole] : roles;
}

export function eventRoleChips(event: EventDayEvent, translate: Translate): string[] {
  const chips: string[] = [];
  if (event.fights) chips.push(translate("app.eventDay.role.FIGHTER"));
  if (event.volunteers) chips.push(translate("app.eventDay.role.VOLUNTEER"));
  if (event.isEventAdmin) chips.push(translate("app.eventDay.role.EVENT_ADMIN"));
  for (const name of ROLE_ORDER) {
    if (name === "HEAD_REFEREE") {
      for (const role of headRefereeRoles(event)) {
        chips.push(
          translate("app.eventDay.role.HEAD_REFEREE.scoped", {
            scope: role.tournamentName ?? translate("app.eventDay.wholeEvent"),
          }),
        );
      }
    } else if (event.roles.some((role) => role.role === name)) {
      chips.push(translate(`app.eventDay.role.${name}`));
    }
  }
  return chips;
}

export function eventDaySummary(event: EventDayEvent, translate: Translate, locale: string): EventDaySummary {
  return {
    id: event.id,
    name: event.name,
    when: eventWhen(event, locale),
    status: translate(`events.status.${event.status}`),
    chips: eventRoleChips(event, translate),
  };
}

/** "Sat 21 December · 09:00" in the app's language; the start time alone is no use without a date. */
export function eventWhen(event: Pick<EventDayEvent, "date" | "startTime">, locale: string): string {
  if (!event.date || !/^\d{4}-\d{2}-\d{2}$/.test(event.date)) {
    return "";
  }
  const date = new Date(`${event.date}T00:00:00Z`);
  const formatted = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" }).format(date);
  return event.startTime ? `${formatted} · ${event.startTime}` : formatted;
}

/** The prefix of the own QR code's text; the desk scanner reads it back (`parseParticipantQr` in mappers/desk.ts). */
export const PARTICIPANT_QR_PREFIX = "hema-ep:";

/** What the own QR code holds (decision 9): opaque, useless without desk rights. */
export function participantQrText(participantId: string): string {
  return `${PARTICIPANT_QR_PREFIX}${participantId}`;
}
