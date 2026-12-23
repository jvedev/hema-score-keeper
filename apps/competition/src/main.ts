import "@hema/ui";
import { setLocale, t } from "@hema/ui";
import "./styles.css";
import type { AppContext } from "./app-context";
import { DEFAULT_HOME_BLOCKS } from "./mappers/home";
import type { InviteState } from "./mappers/join";
import { ParticipantClient, SessionExpiredError, type Session } from "./participant-client";
import { registerPwa } from "./pwa";
import { href, navigate as navigateTo, navItemFor, parseRoute, type Route } from "./router";
import { renderSignInPage } from "./screens/auth";
import { renderHomeScreen } from "./screens/home";
import { renderLiveTournamentScreen } from "./screens/live-tournament";
import { joinWithInvite, renderJoinLanding, renderJoinScreen } from "./screens/join";
import { renderCompetitionScreen } from "./screens/competition";
import { renderCompetitionsScreen } from "./screens/competitions";
import { renderProfileScreen } from "./screens/profile";
import { renderEventDayScreen, renderMyCodeScreen } from "./screens/event-day";
import {
  renderDayArenaScreen,
  renderDayArenasScreen,
  renderDayBracketScreen,
  renderDayMatchScreen,
  renderDayMyDutiesScreen,
  renderDayMyMatchesScreen,
  renderDayTimelineScreen,
} from "./screens/day-overview";
import { renderDayManageScreen } from "./screens/day-manage";
import { renderDeskScreen } from "./screens/desk";
import { renderRingScreen } from "./screens/ring";
import { linkAccount, renderLinkLanding, renderLinkScreen } from "./screens/link";
import { createShell, type Shell } from "./shell";
import { handleTodoAction } from "./todo-actions";

const root = document.querySelector<HTMLElement>("#app");
if (!root) {
  throw new Error("App root not found.");
}
const appRoot = root;
const client = new ParticipantClient(import.meta.env.VITE_API_BASE_URL || "/api/v1");

let shell: Shell | null = null;
let renderToken = 0;
let routeCleanup: (() => void) | null = null;
let leaveGuard: (() => boolean) | null = null;
/** The page now shown and the one before it: leaving a ring goes back there. */
let shownRoute: Route | null = null;
let previousRoute: Route | null = null;

const context: AppContext = {
  client,
  navigate: (route, replace) => navigateTo(route, replace),
  toast: (message) => shell?.toast(message),
  homeBlocks: DEFAULT_HOME_BLOCKS,
  todoAction: (action, boutId, feedback) => handleTodoAction(action, boutId, context, feedback),
  relabel: () => shell?.relabel(),
  sessionExpired: () => showSignedOut(parseRoute(window.location.pathname)),
  guardLeave: (guard) => {
    leaveGuard = guard;
  },
  signOut: () => {
    void client.logout().then(() => {
      navigateTo({ name: "home" }, true);
    });
  },
};

registerPwa();
window.addEventListener("popstate", () => {
  if (leaveGuard && shownRoute && !leaveGuard()) {
    // Refused: put the address back, the screen never left.
    window.history.pushState({}, "", href(shownRoute));
    return;
  }
  void showRoute(parseRoute(window.location.pathname));
});

const existing = client.currentSession();
if (existing) {
  startShell(existing);
} else {
  setLocale(navigator.language.toLowerCase().startsWith("nl") ? "nl" : "en");
}
void showRoute(parseRoute(window.location.pathname));

/** Not signed in: the invite landing for /join/:code, the linking landing for /link/:code, the sign-in page for everything else. */
function showSignedOut(route: Route): void {
  shell = null;
  if (route.name === "join") {
    const code = route.code;
    void renderJoinLanding(appRoot, client, code, (session, state) => joinAfterSignIn(session, state, code));
    return;
  }
  if (route.name === "link") {
    const code = route.code;
    void renderLinkLanding(appRoot, client, code, {
      claimed: (session, eventId, eventName) => {
        startShell(session);
        context.toast(t("app.link.claimed", { event: eventName }));
        navigateTo({ name: "event-day", eventId }, true);
      },
      signedInToLink: (session) => linkAfterSignIn(session, code),
      signedIn: (session) => {
        startShell(session);
        navigateTo({ name: "home" }, true);
      },
    });
    return;
  }
  renderSignInPage(appRoot, client, (session) => {
    startShell(session);
    void showRoute(parseRoute(window.location.pathname));
  });
}

/** Signed in (or just signed up) from an invite: join in one go and land on the competition. */
async function joinAfterSignIn(session: Session, state: InviteState, code: string): Promise<void> {
  startShell(session);
  shell!.content.innerHTML = `<p class="loading">${t("app.loading")}</p>`;
  if (!(await joinWithInvite(context, state, code)) && client.currentSession()) {
    // Refused (the reason is in the toast): show the signed-in invite page with its Join button.
    void showRoute(parseRoute(window.location.pathname));
  }
}

/** Signed in from a linking code with an existing account: link in one go and land on the Event. */
async function linkAfterSignIn(session: Session, code: string): Promise<void> {
  startShell(session);
  shell!.content.innerHTML = `<p class="loading">${t("app.loading")}</p>`;
  if (!(await linkAccount(context, code)) && client.currentSession()) {
    // Refused (the reason is in the toast): show the signed-in link page.
    void showRoute(parseRoute(window.location.pathname));
  }
}

function startShell(session: Session): void {
  setLocale(session.user.language);
  shell = createShell(appRoot, { navigate: (next) => context.navigate(next) });
  shell.setUser(session.user.name);
}

/** Renders the screen for a route; a newer navigation cancels an older one still loading. */
async function showRoute(next: Route): Promise<void> {
  routeCleanup?.();
  routeCleanup = null;
  if (shownRoute?.name !== "ring") previousRoute = shownRoute;
  shownRoute = next;
  if (!client.currentSession()) {
    showSignedOut(next);
    return;
  }
  if (!shell) {
    startShell(client.currentSession()!);
  }
  const frame = shell!;
  const token = ++renderToken;
  // Ring mode can sign in someone else.
  frame.setUser(client.currentSession()!.user.name);
  frame.setActive(navItemFor(next));
  frame.content.innerHTML = `<p class="loading">${t("app.loading")}</p>`;
  const screen = document.createElement("div");
  screen.className = "screen";
  let cleanup: (() => void) | void = undefined;
  try {
    switch (next.name) {
      case "home":
        await renderHomeScreen(screen, context);
        break;
      case "join":
        await renderJoinScreen(screen, context, next.code);
        break;
      case "competitions":
        await renderCompetitionsScreen(screen, context);
        break;
      case "competition":
      case "standings":
      case "fighter":
      case "bout":
        await renderCompetitionScreen(screen, context, next);
        break;
      case "profile":
        await renderProfileScreen(screen, context);
        break;
      case "link":
        await renderLinkScreen(screen, context, next.code);
        break;
      case "event-day":
        await renderEventDayScreen(screen, context, next.eventId);
        break;
      case "my-code":
        await renderMyCodeScreen(screen, context, next.eventId);
        break;
      case "live-tournament":
        cleanup = await renderLiveTournamentScreen(screen, context, next.tournamentId);
        break;
      case "ring":
        cleanup = await renderRingScreen(context, next.token, previousRoute ?? { name: "home" });
        break;
      case "desk":
        cleanup = await renderDeskScreen(screen, context, next.eventId, next.mode);
        break;
      case "day-arenas":
        cleanup = await renderDayArenasScreen(screen, context, next.eventId);
        break;
      case "day-arena":
        cleanup = await renderDayArenaScreen(screen, context, next.eventId, next.arenaId);
        break;
      case "day-timeline":
        cleanup = await renderDayTimelineScreen(screen, context, next.eventId);
        break;
      case "day-manage":
        cleanup = await renderDayManageScreen(screen, context, next.eventId);
        break;
      case "day-my-matches":
        cleanup = await renderDayMyMatchesScreen(screen, context, next.eventId);
        break;
      case "day-my-duties":
        cleanup = await renderDayMyDutiesScreen(screen, context, next.eventId);
        break;
      case "day-match":
        cleanup = await renderDayMatchScreen(screen, context, next.eventId, next.matchId);
        break;
      case "day-bracket":
        cleanup = await renderDayBracketScreen(screen, context, next.eventId, next.tournamentId);
        break;
    }
    if (token === renderToken) {
      frame.content.replaceChildren(screen);
      routeCleanup = cleanup ?? null;
    } else {
      cleanup?.();
    }
  } catch (error) {
    if (error instanceof SessionExpiredError) {
      showSignedOut(next);
      return;
    }
    if (token === renderToken) {
      const message = document.createElement("p");
      message.className = "error";
      message.textContent = error instanceof Error ? error.message : String(error);
      frame.content.replaceChildren(message);
    }
  }
}
