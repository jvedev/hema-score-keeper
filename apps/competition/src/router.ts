/**
 * The participant app's pages. Paths live under the app's base (`/hema-score-keeper/competition/`),
 * so an invite link is `<origin><base>join/<code>`. A competition drills down: standings → fighter → bout.
 */
export type Route =
  | { name: "home" }
  | { name: "competitions" }
  /** The competition; opens on the fighter's own bouts when they are in it. */
  | { name: "competition"; competitionId: string }
  | { name: "standings"; competitionId: string }
  | { name: "fighter"; competitionId: string; participantId: string }
  | { name: "bout"; competitionId: string; boutId: string }
  | { name: "profile" }
  /** The person's messages of the Events that are on (plan phase 8). */
  | { name: "messages" }
  | { name: "live-tournament"; tournamentId: string }
  | { name: "join"; code: string }
  /** A participant linking code (`<app>/link/<code>`): choose a password or link an existing account. */
  | { name: "link"; code: string }
  /** Ring mode (plan phase 6): keep score on the ring with this link token. */
  | { name: "ring"; token: string }
  /** The Event-day page: a section per role the person has in the Event. */
  | { name: "event-day"; eventId: string }
  /** The person's own QR code for the desk. */
  | { name: "my-code"; eventId: string }
  /** The check-in desk (`/desk`, check-in mode) and gear check (`/gear`, checks mode): one screen (plan phase 5). */
  | { name: "desk"; eventId: string; mode: "check-in" | "checks" }
  /** Event-day overviews (plan phase 4): all arenas, one arena, the timeline, own matches and duties, a match, a bracket. */
  | { name: "day-arenas"; eventId: string }
  | { name: "day-arena"; eventId: string; arenaId: string }
  | { name: "day-timeline"; eventId: string }
  /** Event admins: status and time slots (plan phase 7). */
  | { name: "day-manage"; eventId: string }
  /** The volunteer coordinator and Event admins: confirmations and messages (plan phase 8). */
  | { name: "day-volunteers"; eventId: string }
  | { name: "day-messages"; eventId: string }
  /** The director and Event admins: the display screens (plan phase 9). */
  | { name: "day-screens"; eventId: string }
  | { name: "day-my-matches"; eventId: string }
  | { name: "day-my-duties"; eventId: string }
  | { name: "day-match"; eventId: string; matchId: string }
  | { name: "day-bracket"; eventId: string; tournamentId: string }
  /** Final rankings, brackets and pools of the Event (plan phase 10). */
  | { name: "day-results"; eventId: string }
  /** The public page of an Event (`<app>/e/<eventId>`), for everyone, without signing in. */
  | { name: "public-event"; eventId: string };

/** The main tabs (sidebar on a laptop, bottom tabs on a phone). */
export type NavItem = "home" | "messages" | "competitions" | "profile";

const NAV_FOR: Record<Route["name"], NavItem> = {
  home: "home",
  competitions: "competitions",
  competition: "competitions",
  standings: "competitions",
  fighter: "competitions",
  bout: "competitions",
  profile: "profile",
  messages: "messages",
  "live-tournament": "home",
  join: "competitions",
  link: "home",
  ring: "home",
  "event-day": "home",
  "my-code": "home",
  desk: "home",
  "day-arenas": "home",
  "day-arena": "home",
  "day-timeline": "home",
  "day-manage": "home",
  "day-volunteers": "home",
  "day-messages": "home",
  "day-screens": "home",
  "day-my-matches": "home",
  "day-my-duties": "home",
  "day-match": "home",
  "day-bracket": "home",
  "day-results": "home",
  "public-event": "home",
};

/** The tab a page belongs to. */
export function navItemFor(route: Route): NavItem {
  return NAV_FOR[route.name];
}

/** The app's base path from Vite (`import.meta.env.BASE_URL`), always ending in "/". */
export const APP_BASE: string = normaliseBase(import.meta.env.BASE_URL ?? "/");

export function parseRoute(pathname: string, base: string = APP_BASE): Route {
  const relative = stripBase(pathname, normaliseBase(base));
  if (relative === null) {
    return { name: "home" };
  }
  let parts: string[];
  try {
    parts = relative.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return { name: "home" };
  }
  const [first, id, second, third] = parts;
  if (first === "profile" && parts.length === 1) {
    return { name: "profile" };
  }
  if (first === "messages" && parts.length === 1) {
    return { name: "messages" };
  }
  if (first === "join" && id && parts.length === 2) {
    return { name: "join", code: id };
  }
  if (first === "link" && id && parts.length === 2) {
    return { name: "link", code: id };
  }
  if (first === "ring" && id && parts.length === 2) {
    return { name: "ring", token: id };
  }
  if (first === "e" && id && parts.length === 2) {
    return { name: "public-event", eventId: id };
  }
  if (first === "events" && id && parts.length === 2) {
    return { name: "event-day", eventId: id };
  }
  if (first === "events" && id && second === "my-code" && parts.length === 3) {
    return { name: "my-code", eventId: id };
  }
  if (first === "events" && id && parts.length === 3) {
    if (second === "desk") return { name: "desk", eventId: id, mode: "check-in" };
    if (second === "gear") return { name: "desk", eventId: id, mode: "checks" };
    if (second === "arenas") return { name: "day-arenas", eventId: id };
    if (second === "timeline") return { name: "day-timeline", eventId: id };
    if (second === "manage") return { name: "day-manage", eventId: id };
    if (second === "volunteers") return { name: "day-volunteers", eventId: id };
    if (second === "messages") return { name: "day-messages", eventId: id };
    if (second === "results") return { name: "day-results", eventId: id };
    if (second === "screens") return { name: "day-screens", eventId: id };
  }
  if (first === "events" && id && third && parts.length === 4) {
    if (second === "arenas") return { name: "day-arena", eventId: id, arenaId: third };
    if (second === "matches") return { name: "day-match", eventId: id, matchId: third };
    if (second === "brackets") return { name: "day-bracket", eventId: id, tournamentId: third };
    if (second === "me" && third === "matches") return { name: "day-my-matches", eventId: id };
    if (second === "me" && third === "duties") return { name: "day-my-duties", eventId: id };
  }
  if (first === "tournaments" && id && parts.length === 2) {
    return { name: "live-tournament", tournamentId: id };
  }
  if (first === "competitions") {
    if (parts.length === 1) {
      return { name: "competitions" };
    }
    if (id && parts.length === 2) {
      return { name: "competition", competitionId: id };
    }
    if (id && second === "standings" && parts.length === 3) {
      return { name: "standings", competitionId: id };
    }
    if (id && second === "fighters" && third && parts.length === 4) {
      return { name: "fighter", competitionId: id, participantId: third };
    }
    if (id && second === "bouts" && third && parts.length === 4) {
      return { name: "bout", competitionId: id, boutId: third };
    }
  }
  return { name: "home" };
}

export function href(route: Route, base: string = APP_BASE): string {
  return normaliseBase(base) + relativePath(route);
}

function relativePath(route: Route): string {
  const e = encodeURIComponent;
  switch (route.name) {
    case "home":
      return "";
    case "competitions":
      return "competitions";
    case "competition":
      return `competitions/${e(route.competitionId)}`;
    case "standings":
      return `competitions/${e(route.competitionId)}/standings`;
    case "fighter":
      return `competitions/${e(route.competitionId)}/fighters/${e(route.participantId)}`;
    case "bout":
      return `competitions/${e(route.competitionId)}/bouts/${e(route.boutId)}`;
    case "profile":
      return "profile";
    case "messages":
      return "messages";
    case "live-tournament":
      return `tournaments/${e(route.tournamentId)}`;
    case "join":
      return `join/${e(route.code)}`;
    case "link":
      return `link/${e(route.code)}`;
    case "ring":
      return `ring/${e(route.token)}`;
    case "event-day":
      return `events/${e(route.eventId)}`;
    case "my-code":
      return `events/${e(route.eventId)}/my-code`;
    case "desk":
      return `events/${e(route.eventId)}/${route.mode === "checks" ? "gear" : "desk"}`;
    case "day-arenas":
      return `events/${e(route.eventId)}/arenas`;
    case "day-arena":
      return `events/${e(route.eventId)}/arenas/${e(route.arenaId)}`;
    case "day-timeline":
      return `events/${e(route.eventId)}/timeline`;
    case "day-manage":
      return `events/${e(route.eventId)}/manage`;
    case "day-volunteers":
      return `events/${e(route.eventId)}/volunteers`;
    case "day-messages":
      return `events/${e(route.eventId)}/messages`;
    case "day-screens":
      return `events/${e(route.eventId)}/screens`;
    case "day-my-matches":
      return `events/${e(route.eventId)}/me/matches`;
    case "day-my-duties":
      return `events/${e(route.eventId)}/me/duties`;
    case "day-match":
      return `events/${e(route.eventId)}/matches/${e(route.matchId)}`;
    case "day-bracket":
      return `events/${e(route.eventId)}/brackets/${e(route.tournamentId)}`;
    case "day-results":
      return `events/${e(route.eventId)}/results`;
    case "public-event":
      return `e/${e(route.eventId)}`;
  }
}

/** Pushes (or replaces) the route in the address bar and tells the app. */
export function navigate(route: Route, replace = false): void {
  const target = href(route);
  if (replace) {
    window.history.replaceState({}, "", target);
  } else if (window.location.pathname !== target) {
    window.history.pushState({}, "", target);
  }
  window.dispatchEvent(new PopStateEvent("popstate"));
}

function normaliseBase(base: string): string {
  const withLead = base.startsWith("/") ? base : `/${base}`;
  return withLead.endsWith("/") ? withLead : `${withLead}/`;
}

/** The path after the base, or null when the path is outside the app. */
function stripBase(pathname: string, base: string): string | null {
  if (pathname.startsWith(base)) {
    return pathname.slice(base.length);
  }
  if (`${pathname}/` === base) {
    return "";
  }
  return null;
}
