import "@hema/ui/event-planner-view";
import "@hema/ui/events-index-view";
import "@hema/ui/event-overview-view";
import "@hema/ui/event-participants-view";
import "@hema/ui/event-roles-view";
import "@hema/ui/tournament-workspace-view";
import "@hema/ui/ruleset-view";
import "@hema/ui/displays-view";
import {
  parseEventAdminRoute,
  formatEventAdminRoute,
  stripAppBase,
  withAppBase,
  setLocale,
  escapeHtml,
  refusalMessage,
  t,
  type EventAdminRoute,
  type EventParticipantsView,
  type EventRolesView,
  type EventRoleAddDetail,
  eventRoleCandidates,
  eventRoleRefusalMessage,
  type ParticipantAddDetail,
  type ParticipantBulkAddDetail,
  type ParticipantChanges,
  type EventsIndexView,
  type EventOverviewView,
  type TournamentWorkspaceView,
} from "@hema/ui";
import { renderHostedCompetition, type AdminCompetitionDetail } from "@hema/competition-admin/hosted";
import {
  ApiError,
  createApiClient,
  getEventAdminApiSession,
  type EventAdminSession,
  type ApiEvent,
  type ApiEventCompetition,
  type ApiEventPlaceInput,
} from "@hema/event-admin-api";
import "./auth.css";

const appRoot = document.querySelector<HTMLElement>("#app");
if (!appRoot) {
  throw new Error("App root not found.");
}
const app: HTMLElement = appRoot;
const api = createApiClient();
const baseUrl = import.meta.env.BASE_URL;

let currentEventsList: ApiEvent[] = [];
let activeEvent: ApiEvent | null = null;
let activeCompetition: AdminCompetitionDetail | null = null;
let competitionRenderToken = 0;

function navigateTo(route: EventAdminRoute, replace = false): void {
  const url = formatEventAdminRoute(route, baseUrl);
  if (replace) {
    window.history.replaceState({}, "", url);
  } else {
    window.history.pushState({}, "", url);
    window.scrollTo(0, 0);
  }
  renderRoute();
}

function renderRoute(): void {
  const session = api.currentSession();
  if (!session) {
    renderLogin();
    return;
  }

  if (session.user.language) {
    setLocale(session.user.language);
  }

  const route = parseEventAdminRoute(window.location.pathname, baseUrl);
  renderShell(session, route);

  const contentArea = app.querySelector<HTMLElement>(".event-admin-content");
  if (!contentArea) return;

  switch (route.kind) {
    case "events-index":
      renderEventsIndex(contentArea);
      break;
    case "event-overview":
      renderEventOverview(contentArea, route.eventId);
      break;
    case "tournament-workspace":
      renderTournamentWorkspace(contentArea, route.eventId, route.tournamentId);
      break;
    case "competition-workspace":
      renderCompetitionWorkspace(contentArea, route);
      break;
    case "event-planning":
      renderEventPlanning(contentArea, route.eventId);
      break;
    case "event-rulesets":
      renderEventRulesets(contentArea, route.eventId);
      break;
    case "event-displays":
      renderEventDisplays(contentArea, route.eventId);
      break;
    case "event-participants":
      renderEventParticipants(contentArea, route.eventId);
      break;
    case "event-roles":
      renderEventRoles(contentArea, route.eventId);
      break;
    case "not-found":
      renderNotFound(contentArea, route.path);
      break;
  }
}

function renderShell(session: EventAdminSession, route: EventAdminRoute): void {
  let shell = app.querySelector<HTMLElement>(".event-admin-shell");
  if (!shell) {
    app.innerHTML = `
      <div class="event-admin-shell">
        <header class="event-admin-session-bar">
          <div class="event-admin-nav-left">
            <a href="${withAppBase("/events", baseUrl)}" data-route class="event-admin-brand">HEMA Event-admin</a>
            <a href="${withAppBase("/events", baseUrl)}" data-route class="event-admin-nav-link events-link">${session.user.language === "nl" ? "Evenementen" : "Events"}</a>
            <div class="event-admin-event-switcher" style="display: none;">
              <select aria-label="Switch event"></select>
            </div>
          </div>
          <div class="event-admin-nav-right">
            <span class="event-admin-session-user"></span>
            <button type="button" class="event-admin-sign-out"></button>
          </div>
        </header>
        <div class="event-admin-breadcrumbs-bar" style="display: none;"></div>
        <main class="event-admin-content"></main>
      </div>
    `;
    shell = app.querySelector<HTMLElement>(".event-admin-shell")!;

    const signOut = shell.querySelector<HTMLButtonElement>(".event-admin-sign-out");
    signOut?.addEventListener("click", () => {
      void api.logout().then(renderRoute);
    });

    const switcherSelect = shell.querySelector<HTMLSelectElement>(".event-admin-event-switcher select");
    switcherSelect?.addEventListener("change", (e) => {
      const target = e.target as HTMLSelectElement;
      if (target.value) {
        navigateTo({ kind: "event-overview", eventId: target.value });
      }
    });
  }

  const account = shell.querySelector<HTMLElement>(".event-admin-session-user");
  const signOut = shell.querySelector<HTMLButtonElement>(".event-admin-sign-out");
  const eventsLink = shell.querySelector<HTMLAnchorElement>(".events-link");
  const isDutch = session.user.language === "nl";

  if (account) account.textContent = `${session.user.name} (${session.user.role})`;
  if (signOut) signOut.textContent = isDutch ? "Uitloggen" : "Sign out";
  if (eventsLink) {
    eventsLink.textContent = isDutch ? "Evenementen" : "Events";
    eventsLink.classList.toggle("active", route.kind === "events-index");
  }

  // Update Breadcrumbs & Event Switcher
  const breadcrumbsBar = shell.querySelector<HTMLElement>(".event-admin-breadcrumbs-bar");
  const switcher = shell.querySelector<HTMLElement>(".event-admin-event-switcher");
  const switcherSelect = switcher?.querySelector<HTMLSelectElement>("select");

  if (route.kind === "events-index" || route.kind === "not-found") {
    if (breadcrumbsBar) breadcrumbsBar.style.display = "none";
    if (switcher) switcher.style.display = "none";
  } else {
    if (breadcrumbsBar) {
      breadcrumbsBar.style.display = "flex";
      renderBreadcrumbs(breadcrumbsBar, route, isDutch);
    }
    if (switcher && switcherSelect && currentEventsList.length > 0) {
      switcher.style.display = "block";
      const targetEventId = "eventId" in route ? route.eventId : "";
      switcherSelect.innerHTML = currentEventsList
        .map(
          (evt) =>
            `<option value="${escapeHtml(evt.id)}" ${evt.id === targetEventId ? "selected" : ""}>${escapeHtml(evt.eventName)}</option>`,
        )
        .join("");
    }
  }
}

function renderBreadcrumbs(bar: HTMLElement, route: EventAdminRoute, isDutch: boolean): void {
  const eventsLabel = isDutch ? "Evenementen" : "Events";
  const eventsUrl = withAppBase("/events", baseUrl);

  if (route.kind === "event-overview") {
    const eventName = activeEvent?.id === route.eventId ? activeEvent.eventName : (isDutch ? "Evenement" : "Event");
    bar.innerHTML = `
      <a href="${eventsUrl}" data-route>${eventsLabel}</a>
      <span>/</span>
      <span>${escapeHtml(eventName)}</span>
    `;
  } else if (route.kind === "tournament-workspace") {
    const eventName = activeEvent?.id === route.eventId ? activeEvent.eventName : (isDutch ? "Evenement" : "Event");
    const eventUrl = withAppBase(`/events/${encodeURIComponent(route.eventId)}`, baseUrl);
    const tournament = activeEvent?.id === route.eventId ? activeEvent.tournaments.find((t) => t.id === route.tournamentId) : null;
    const tournamentName = tournament?.name ?? (isDutch ? "Toernooi" : "Tournament");
    bar.innerHTML = `
      <a href="${eventsUrl}" data-route>${eventsLabel}</a>
      <span>/</span>
      <a href="${eventUrl}" data-route>${escapeHtml(eventName)}</a>
      <span>/</span>
      <span>${escapeHtml(tournamentName)}</span>
    `;
  } else if (route.kind === "competition-workspace") {
    const eventName = activeEvent?.id === route.eventId ? activeEvent.eventName : (isDutch ? "Evenement" : "Event");
    const eventUrl = withAppBase(`/events/${encodeURIComponent(route.eventId)}`, baseUrl);
    const competitionName =
      activeCompetition?.id === route.competitionId ? activeCompetition.name : isDutch ? "Competitie" : "Competition";
    bar.innerHTML = `
      <a href="${eventsUrl}" data-route>${eventsLabel}</a>
      <span>/</span>
      <a href="${eventUrl}" data-route>${escapeHtml(eventName)}</a>
      <span>/</span>
      <span>${escapeHtml(competitionName)}</span>
    `;
  } else if (route.kind === "event-displays") {
    const eventName = activeEvent?.id === route.eventId ? activeEvent.eventName : (isDutch ? "Evenement" : "Event");
    const eventUrl = withAppBase(`/events/${encodeURIComponent(route.eventId)}`, baseUrl);
    bar.innerHTML = `
      <a href="${eventsUrl}" data-route>${eventsLabel}</a>
      <span>/</span>
      <a href="${eventUrl}" data-route>${escapeHtml(eventName)}</a>
      <span>/</span>
      <span>${isDutch ? "Schermen" : "Displays"}</span>
    `;
  } else if (route.kind === "event-participants") {
    const eventName = activeEvent?.id === route.eventId ? activeEvent.eventName : (isDutch ? "Evenement" : "Event");
    const eventUrl = withAppBase(`/events/${encodeURIComponent(route.eventId)}`, baseUrl);
    bar.innerHTML = `
      <a href="${eventsUrl}" data-route>${eventsLabel}</a>
      <span>/</span>
      <a href="${eventUrl}" data-route>${escapeHtml(eventName)}</a>
      <span>/</span>
      <span>${isDutch ? "Deelnemers" : "Participants"}</span>
    `;
  } else if (route.kind === "event-roles") {
    const eventName = activeEvent?.id === route.eventId ? activeEvent.eventName : (isDutch ? "Evenement" : "Event");
    const eventUrl = withAppBase(`/events/${encodeURIComponent(route.eventId)}`, baseUrl);
    bar.innerHTML = `
      <a href="${eventsUrl}" data-route>${eventsLabel}</a>
      <span>/</span>
      <a href="${eventUrl}" data-route>${escapeHtml(eventName)}</a>
      <span>/</span>
      <span>${escapeHtml(t("eventRoles.title"))}</span>
    `;
  } else if (route.kind === "event-rulesets") {
    const eventName = activeEvent?.id === route.eventId ? activeEvent.eventName : (isDutch ? "Evenement" : "Event");
    const eventUrl = withAppBase(`/events/${encodeURIComponent(route.eventId)}`, baseUrl);
    bar.innerHTML = `
      <a href="${eventsUrl}" data-route>${eventsLabel}</a>
      <span>/</span>
      <a href="${eventUrl}" data-route>${escapeHtml(eventName)}</a>
      <span>/</span>
      <span>${isDutch ? "Regels" : "Rulesets"}</span>
    `;
  } else if (route.kind === "event-planning") {
    const eventName = activeEvent?.id === route.eventId ? activeEvent.eventName : (isDutch ? "Evenement" : "Event");
    const eventUrl = withAppBase(`/events/${encodeURIComponent(route.eventId)}`, baseUrl);
    bar.innerHTML = `
      <a href="${eventsUrl}" data-route>${eventsLabel}</a>
      <span>/</span>
      <a href="${eventUrl}" data-route>${escapeHtml(eventName)}</a>
      <span>/</span>
      <span>${isDutch ? "Planning" : "Planning"}</span>
    `;
  }
}

function renderEventsIndex(container: HTMLElement): void {
  let view = container.querySelector<EventsIndexView>("events-index-view");
  if (!view) {
    view = document.createElement("events-index-view") as EventsIndexView;
    view.setAttribute("base-url", baseUrl);
    container.replaceChildren(view);

    view.addEventListener("event-selected", (e: any) => {
      const eventId = e.detail.eventId;
      navigateTo({ kind: "event-overview", eventId });
    });

    view.addEventListener("event-create-requested", async (e: any) => {
      const targetView = container.querySelector<EventsIndexView>("events-index-view");
      if (targetView) targetView.loading = true;
      try {
        // The index view only puts filled-in date, venue and address in the detail.
        const detail = e.detail as { eventName: string } & ApiEventPlaceInput;
        const created = await api.createEvent(detail);
        navigateTo({ kind: "event-overview", eventId: created.id });
      } catch (err: any) {
        if (targetView) {
          targetView.loading = false;
          targetView.error = err instanceof Error ? err.message : "Failed to create event";
        }
      }
    });

    view.addEventListener("events-include-archived-changed", () => renderEventsIndex(container));
  }

  const activeView = view;
  activeView.loading = true;
  api
    .listEvents({ includeArchived: activeView.includeArchived })
    .then((events) => {
      currentEventsList = events;
      activeView.events = events;
      activeView.loading = false;
    })
    .catch((err) => {
      activeView.error = err instanceof Error ? err.message : "Failed to load events";
      activeView.loading = false;
    });
}

function renderEventOverview(container: HTMLElement, eventId: string): void {
  let view = container.querySelector<EventOverviewView>("event-overview-view");
  if (!view) {
    view = document.createElement("event-overview-view") as EventOverviewView;
    view.setAttribute("score-keeper-url", import.meta.env.VITE_SCORE_KEEPER_URL ?? "");
    view.setAttribute("participant-app-url", participantAppUrl());
    container.replaceChildren(view);

    view.addEventListener("tournament-selected", (e: any) => {
      navigateTo({
        kind: "tournament-workspace",
        eventId,
        tournamentId: e.detail.tournamentId,
      });
    });

    view.addEventListener("competition-selected", (e: any) => {
      navigateTo({
        kind: "competition-workspace",
        eventId,
        competitionId: e.detail.competitionId,
      });
    });

    view.addEventListener("planning-requested", () => {
      navigateTo({ kind: "event-planning", eventId });
    });

    view.addEventListener("participants-requested", () => {
      navigateTo({ kind: "event-participants", eventId });
    });

    view.addEventListener("roles-requested", () => {
      navigateTo({ kind: "event-roles", eventId });
    });

    view.addEventListener("rulesets-requested", () => {
      navigateTo({ kind: "event-rulesets", eventId });
    });

    view.addEventListener("displays-requested", () => {
      navigateTo({ kind: "event-displays", eventId });
    });

    view.addEventListener("tournament-create-requested", async (e: any) => {
      const targetView = container.querySelector<EventOverviewView>("event-overview-view");
      if (targetView) targetView.loading = true;
      try {
        await api.createTournament({
          eventId,
          name: e.detail.name,
          structure: e.detail.structure,
          eliminationParticipantCount: e.detail.eliminationParticipantCount,
          bronzeMatch: e.detail.bronzeMatch,
          separateFinalStages: e.detail.separateFinalStages,
        });
        renderEventOverview(container, eventId);
      } catch (err: any) {
        if (targetView) {
          targetView.loading = false;
          targetView.error = err instanceof Error ? err.message : "Failed to create tournament";
        }
      }
    });

    view.addEventListener("tournament-delete-requested", async (e: any) => {
      const targetView = container.querySelector<EventOverviewView>("event-overview-view");
      if (targetView) targetView.loading = true;
      try {
        await api.deleteTournament(e.detail.tournamentId);
        renderEventOverview(container, eventId);
      } catch (err) {
        if (targetView) {
          targetView.loading = false;
          targetView.error = refusalMessage(err);
        }
      }
    });

    view.addEventListener("competition-create-requested", async (e: any) => {
      const targetView = container.querySelector<EventOverviewView>("event-overview-view");
      if (targetView) targetView.loading = true;
      try {
        await api.createEventCompetition(eventId, {
          name: e.detail.name,
          slug: e.detail.slug,
          date: e.detail.date,
        });
        renderEventOverview(container, eventId);
      } catch (err: any) {
        if (targetView) {
          targetView.loading = false;
          targetView.error = err instanceof Error ? err.message : "Failed to create competition";
        }
      }
    });

    view.addEventListener("competition-attach-requested", async (e: any) => {
      const targetView = container.querySelector<EventOverviewView>("event-overview-view");
      if (targetView) targetView.loading = true;
      try {
        await api.setCompetitionEvent(e.detail.competitionId, eventId);
        renderEventOverview(container, eventId);
      } catch (err: any) {
        if (targetView) {
          targetView.loading = false;
          targetView.error = err instanceof Error ? err.message : "Failed to attach competition";
        }
      }
    });
  }

  const activeView = view;
  activeView.loading = true;
  Promise.all([
    api.getEvent(eventId),
    api.listEventCompetitions(eventId).catch(() => []),
    // Only Competition- and system-admin accounts may list managed Competitions; others have none to attach.
    api.listManagedCompetitions().catch(() => []),
    // New checked-in fighters in no pool yet; only Event admins may read them (others see no notice).
    api.poolNotices(eventId).catch(() => null),
  ])
    .then(([event, competitions, managed, poolNotices]) => {
      activeEvent = event;
      activeView.event = event;
      activeView.poolNotices = poolNotices;
      activeView.competitions = competitions;
      activeView.attachableCompetitions = managed.filter((competition) => competition.eventId === null);
      activeView.loading = false;
      const session = api.currentSession();
      if (session) {
        renderShell(session, { kind: "event-overview", eventId });
      }
    })
    .catch((err) => {
      activeView.error = err instanceof Error ? err.message : "Failed to load event";
      activeView.loading = false;
    });
}

function renderCompetitionWorkspace(
  container: HTMLElement,
  route: Extract<EventAdminRoute, { kind: "competition-workspace" }>,
): void {
  const token = ++competitionRenderToken;
  const refreshShell = () => {
    const session = api.currentSession();
    if (session && token === competitionRenderToken) {
      renderShell(session, route);
    }
  };
  if (activeEvent?.id !== route.eventId) {
    void api
      .getEvent(route.eventId)
      .then((event) => {
        activeEvent = event;
        refreshShell();
      })
      .catch(() => undefined);
  }
  void renderHostedCompetition(
    container,
    {
      session: getEventAdminApiSession(),
      navigate: (target, replace) => navigateTo(target, replace),
      href: (target) => formatEventAdminRoute(target, baseUrl),
      sessionExpired: () => renderLogin(),
    },
    route,
  ).then(({ competition }) => {
    if (token !== competitionRenderToken) return;
    activeCompetition = competition;
    refreshShell();
  });
}

function renderTournamentWorkspace(
  container: HTMLElement,
  eventId: string,
  tournamentId: string,
): void {
  let view = container.querySelector<TournamentWorkspaceView>("tournament-workspace-view");
  if (!view) {
    view = document.createElement("tournament-workspace-view") as TournamentWorkspaceView;
    view.setAttribute("score-keeper-url", import.meta.env.VITE_SCORE_KEEPER_URL ?? "");

    view.addEventListener("planning-requested", () => navigateTo({ kind: "event-planning", eventId }));
    // Volunteering, wishes, skills and withdrawals are kept per Event on the participants page.
    view.addEventListener("participants-requested", (e: any) => navigateTo({ kind: "event-participants", eventId: e.detail?.eventId ?? eventId }));

    // The workspace saves through the API itself; it reports a refreshed event so the breadcrumb follows renames.
    view.addEventListener("event-refreshed", (e: any) => {
      activeEvent = e.detail.event;
      const session = api.currentSession();
      if (session) renderShell(session, { kind: "tournament-workspace", eventId, tournamentId });
    });

    container.replaceChildren(view);
  }

  const activeView = view;
  activeView.loading = true;
  Promise.all([api.getEvent(eventId), api.listEventParticipants(eventId)])
    .then(([event, participants]) => {
      activeEvent = event;
      activeView.event = event;
      activeView.eventParticipants = participants;
      activeView.tournamentId = tournamentId;
      activeView.loading = false;
      const session = api.currentSession();
      if (session) {
        renderShell(session, { kind: "tournament-workspace", eventId, tournamentId });
      }
    })
    .catch((err) => {
      activeView.error = err instanceof Error ? err.message : "Failed to load tournament";
      activeView.loading = false;
    });
}

function renderEventRulesets(container: HTMLElement, eventId: string): void {
  const view = document.createElement("ruleset-view");
  view.setAttribute("event-id", eventId);
  container.replaceChildren(view);
  // The breadcrumb shows the Event's name, which a direct link has not loaded yet.
  if (activeEvent?.id !== eventId) {
    void api
      .getEvent(eventId)
      .then((event) => {
        activeEvent = event;
        const session = api.currentSession();
        if (session) renderShell(session, { kind: "event-rulesets", eventId });
      })
      .catch(() => undefined);
  }
}

/**
 * The Event's participants page. Status changes (withdraw, undo, remove) are for Event admins only; the page learns
 * whether the signed-in user is one from `GET /events/:id/admins`, which only an Event admin (or system admin) may read.
 */
function renderEventParticipants(container: HTMLElement, eventId: string): void {
  // A fresh element per visit, so its listeners always belong to this Event and this rights check.
  const activeView = document.createElement("event-participants-view") as EventParticipantsView;
  activeView.linkBase = participantAppUrl();
  container.replaceChildren(activeView);
  let canChangeStatus = false;

  const reload = async (): Promise<void> => {
    const event = await api.getEvent(eventId);
    activeEvent = event;
    const participants = await api.listEventParticipants(eventId);
    activeView.data = { event, participants, canChangeStatus };
  };

  /** Runs one change and shows the new list, or the refusal in words. */
  const run = async (work: () => Promise<unknown>): Promise<void> => {
    activeView.error = null;
    try {
      await work();
      await reload();
    } catch (err) {
      activeView.error = refusalMessage(err);
    }
  };

  activeView.addEventListener("participant-add", (e: Event) => {
    const detail = (e as CustomEvent<ParticipantAddDetail>).detail;
    void run(async () => {
      // As the tournament workspace's add form: a name that is not known yet creates the person.
      let userId = detail.userId;
      if (!userId) {
        userId = (await api.createUser({ username: detail.username })).id;
        // Known from now on, so a retry after a refused add finds the person instead of creating them again.
        activeView.people = await api.listUsers();
      }
      await api.addEventParticipant(eventId, { userId, isVolunteer: detail.isVolunteer, tournamentIds: detail.tournamentIds });
    });
  });
  activeView.addEventListener("participant-bulk-add", (e: Event) => {
    const detail = (e as CustomEvent<ParticipantBulkAddDetail>).detail;
    void (async () => {
      activeView.error = null;
      try {
        const users = await api.listUsers();
        for (const username of detail.usernames) {
          let user = users.find((candidate) => candidate.username.localeCompare(username, undefined, { sensitivity: "accent" }) === 0);
          if (!user) {
            user = await api.createUser({ username });
            users.push(user);
          }
          try {
            await api.addEventParticipant(eventId, {
              userId: user.id,
              isVolunteer: detail.isVolunteer,
              tournamentIds: detail.tournamentIds,
              preferences: detail.preferences,
              assessedSkills: detail.assessedSkills,
            });
          } catch (err) {
            // Someone who already takes part (e.g. from an earlier attempt) is skipped, so a retry is safe.
            if (!(err instanceof ApiError && err.body.reason === "PARTICIPANT_EXISTS")) throw err;
          }
        }
        activeView.people = users;
        await reload();
      } catch (err) {
        // Show the refusal first: it keeps the form (with its names and defaults) open, then show what was added.
        activeView.error = t("participants.bulkPartialError", { message: refusalMessage(err) });
        await reload().catch(() => undefined);
      }
    })();
  });
  activeView.addEventListener("participant-update", (e: Event) => {
    const { id, changes } = (e as CustomEvent<{ id: string; changes: ParticipantChanges }>).detail;
    void run(() => api.updateEventParticipant(id, changes));
  });
  activeView.addEventListener("participant-withdraw", (e: Event) => {
    const { id } = (e as CustomEvent<{ id: string }>).detail;
    void run(() => api.updateEventParticipant(id, { status: "WITHDRAWN" }));
  });
  activeView.addEventListener("participant-delete", (e: Event) => {
    const { id } = (e as CustomEvent<{ id: string }>).detail;
    void run(() => api.deleteEventParticipant(id));
  });
  activeView.addEventListener("participant-new-link", (e: Event) => {
    const { id } = (e as CustomEvent<{ id: string }>).detail;
    void run(() => api.newParticipantLinkCode(id));
  });
  activeView.addEventListener("participant-check-in", (e: Event) => {
    const { id } = (e as CustomEvent<{ id: string }>).detail;
    void run(() => api.checkInParticipant(id));
  });
  activeView.addEventListener("participant-undo-check-in", (e: Event) => {
    const { id } = (e as CustomEvent<{ id: string }>).detail;
    void run(() => api.undoCheckIn(id));
  });

  activeView.loading = true;
  void Promise.all([
    api.eventAdmins(eventId).then(() => true, () => false),
    api.listUsers().catch(() => []),
    api.listClubs().catch(() => []),
  ])
    .then(async ([isEventAdmin, people, clubs]) => {
      canChangeStatus = isEventAdmin;
      activeView.people = people;
      activeView.clubs = clubs;
      await reload();
      activeView.loading = false;
      const session = api.currentSession();
      if (session) renderShell(session, { kind: "event-participants", eventId });
    })
    .catch((err) => {
      activeView.loading = false;
      activeView.error = refusalMessage(err);
    });
}

/**
 * The Event's roles page (Event admins only: the roles list itself is refused to others). Candidates are the Event's
 * participants that have not withdrawn and its Event admins.
 */
function renderEventRoles(container: HTMLElement, eventId: string): void {
  // A fresh element per visit, so its listeners always belong to this Event.
  const activeView = document.createElement("event-roles-view") as EventRolesView;
  container.replaceChildren(activeView);

  const reload = async (): Promise<void> => {
    const [event, roles, participants, admins] = await Promise.all([
      api.getEvent(eventId),
      api.eventRoles(eventId),
      api.listEventParticipants(eventId),
      api.eventAdmins(eventId),
    ]);
    activeEvent = event;
    activeView.data = { event, roles, candidates: eventRoleCandidates(participants, admins), canEdit: true };
  };

  /** Runs one change and shows the new list, or the refusal in words. */
  const run = async (work: () => Promise<unknown>): Promise<void> => {
    activeView.error = null;
    try {
      await work();
      await reload();
    } catch (err) {
      activeView.error = eventRoleRefusalMessage(err);
    }
  };

  activeView.addEventListener("event-role-add", (e: Event) => {
    const detail = (e as CustomEvent<EventRoleAddDetail>).detail;
    void run(() => api.addEventRole(eventId, detail));
  });
  activeView.addEventListener("event-role-remove", (e: Event) => {
    const { id } = (e as CustomEvent<{ id: string }>).detail;
    void run(() => api.removeEventRole(id));
  });

  activeView.loading = true;
  void reload()
    .then(() => {
      activeView.loading = false;
      const session = api.currentSession();
      if (session) renderShell(session, { kind: "event-roles", eventId });
    })
    .catch((err) => {
      activeView.loading = false;
      activeView.error = eventRoleRefusalMessage(err);
    });
}

/**
 * Where the participant app lives: linking links are `<url>/link/<code>`. Set VITE_PARTICIPANT_APP_URL to override;
 * as `participantAppUrl()` in the competition admin.
 */
function participantAppUrl(): string {
  const configured = import.meta.env.VITE_PARTICIPANT_APP_URL;
  if (typeof configured === "string" && configured !== "") return configured;
  // Dev: the participant app's dev server (port 5173). Otherwise the same site, where the apps are published side by side.
  return import.meta.env.DEV ? "http://localhost:5173/hema-score-keeper/competition" : `${window.location.origin}/hema-score-keeper/competition`;
}

/** Where screens open: the display app on this site, or `VITE_DISPLAY_URL` (a separate dev server). */
function displayAppUrl(): string {
  const configured = import.meta.env.VITE_DISPLAY_URL;
  return typeof configured === "string" && configured !== "" ? configured : `${window.location.origin}/display`;
}

function renderEventDisplays(container: HTMLElement, eventId: string): void {
  const view = document.createElement("displays-view");
  view.setAttribute("display-url", displayAppUrl());
  view.setAttribute("event-id", eventId);
  container.replaceChildren(view);
  // The breadcrumb shows the Event's name, which a direct link has not loaded yet.
  if (activeEvent?.id !== eventId) {
    void api
      .getEvent(eventId)
      .then((event) => {
        activeEvent = event;
        const session = api.currentSession();
        if (session) renderShell(session, { kind: "event-displays", eventId });
      })
      .catch(() => undefined);
  }
}

function renderEventPlanning(container: HTMLElement, eventId: string): void {
  let view = container.querySelector<HTMLElement>("event-planner-view");
  if (!view) {
    view = document.createElement("event-planner-view");
    if (eventId) {
      view.setAttribute("event-id", eventId);
    }
    container.replaceChildren(view);
  } else if (eventId) {
    view.setAttribute("event-id", eventId);
  }
  // The breadcrumb shows the Event's name, which a direct link to the planner has not loaded yet.
  if (eventId && activeEvent?.id !== eventId) {
    void api
      .getEvent(eventId)
      .then((event) => {
        activeEvent = event;
        const session = api.currentSession();
        if (session) renderShell(session, { kind: "event-planning", eventId });
      })
      .catch(() => undefined);
  }
}

function renderNotFound(container: HTMLElement, path: string): void {
  const isDutch = api.currentSession()?.user.language === "nl";
  container.innerHTML = `
    <div class="event-admin-not-found">
      <h2>${isDutch ? "Pagina niet gevonden" : "Page not found"}</h2>
      <p>${path}</p>
      <p>
        <a href="${withAppBase("/events", baseUrl)}" data-route class="event-admin-not-found-link">
          ${isDutch ? "Naar evenementen" : "Go to events"}
        </a>
      </p>
    </div>
  `;
}

function renderLogin(errorMessage?: string): void {
  const language = navigator.language.toLowerCase().startsWith("nl") ? "nl" : "en";
  const copy =
    language === "nl"
      ? {
          title: "Inloggen op Event-admin",
          username: "Gebruikersnaam",
          password: "Wachtwoord",
          submit: "Inloggen",
          error: "Inloggen mislukt.",
        }
      : {
          title: "Sign in to Event-admin",
          username: "Username",
          password: "Password",
          submit: "Sign in",
          error: "Sign-in failed.",
        };
  const form = document.createElement("form");
  form.className = "event-admin-login";
  form.innerHTML = `
    <h1>${copy.title}</h1>
    <label>${copy.username}<input name="username" autocomplete="username" required /></label>
    <label>${copy.password}<input name="password" type="password" autocomplete="current-password" required /></label>
    <p class="event-admin-login-error" role="alert"></p>
    <button type="submit">${copy.submit}</button>
  `;
  const error = form.querySelector<HTMLElement>(".event-admin-login-error");
  if (error) error.textContent = errorMessage ?? "";
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const button = form.querySelector<HTMLButtonElement>("button[type=submit]");
    if (button) button.disabled = true;
    void api
      .login(String(data.get("username") ?? ""), String(data.get("password") ?? ""))
      .then(renderRoute)
      .catch((failure: unknown) => {
        if (error) error.textContent = failure instanceof Error ? failure.message : copy.error;
        if (button) button.disabled = false;
      });
  });
  app.replaceChildren(form);
}

window.addEventListener("popstate", renderRoute);
window.addEventListener("event-admin-session-expired", () => renderLogin());
window.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }

  const link = target.closest<HTMLAnchorElement>("a[data-route]");
  if (
    !link ||
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey
  ) {
    return;
  }

  const destination = new URL(link.href);
  if (destination.origin !== window.location.origin) {
    return;
  }

  event.preventDefault();
  window.history.pushState(
    {},
    "",
    `${withAppBase(destination.pathname, baseUrl)}${destination.search}${destination.hash}`,
  );
  renderRoute();
});

renderRoute();
