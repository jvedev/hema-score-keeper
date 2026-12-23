import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../../i18n/i18n.js";
import type { ApiEvent, ApiEventCompetition } from "@hema/event-admin-api";
import { ApiError } from "@hema/event-admin-api";
import { refusalMessage } from "./event-overview-view.js";
import type { EventOverviewView } from "./event-overview-view.js";

const mockEvent: ApiEvent = {
  id: "evt-1",
  eventName: "HEMA Open 2026",
  ruleset: {
    id: "r1",
    eventId: "evt-1",
    name: "Standard Longsword Rules",
    version: 1,
    definition: null,
  },
  allFightersAreVolunteers: false, isPublic: false, status: "PLANNED", date: null, venueName: null, address: null, minimumOfficials: { JUDGE: 1, JURY: 1, TABLE: 1, FACILITATOR: 0 }, startTimeMinutes: 540, endTimeMinutes: null, doorAddsAllowed: false, protectionCheckMode: "NONE", allowedActions: [],
  tournaments: [
    {
      id: "trn-1",
      eventId: "evt-1",
      name: "Open Longsword",
      order: 1,
      color: "#2563eb",
      doorAddsAllowed: false,
      protectionCheck: false,
      weapons: [],
      ruleset: null,
      stages: [
        {
          id: "stg-1",
          tournamentId: "trn-1",
          type: "POOL",
          name: "Pool Phase",
          ruleset: null,
          minPoolSize: 4,
          maxPoolSize: 6,
          preferredPoolSize: 5,
          eliminationParticipantCount: null,
          timeBetweenMatchesMinutes: 2, seeding: null, pairing: null, bronzeMatch: null, separateFinalStages: null,
          rounds: [],
          arenas: [],
          officials: [],
        },
      ],
      entries: [
        {
          id: "e1",
          tournamentId: "trn-1",
          userId: "u1",
          eventParticipantId: "ep1",
          participantStatus: "CONFIRMED",
          isVolunteer: false,
          checkedIn: false,
          seed: 1,
          user: { id: "u1", name: "Fighter 1", username: "Fighter 1", judgeVolunteer: false, juryVolunteer: false, tableVolunteer: false, otherVolunteer: false },
        },
        {
          id: "e2",
          tournamentId: "trn-1",
          userId: "u2",
          eventParticipantId: "ep2",
          participantStatus: "CONFIRMED",
          isVolunteer: false,
          checkedIn: false,
          seed: 2,
          user: { id: "u2", name: "Fighter 2", username: "Fighter 2", judgeVolunteer: false, juryVolunteer: false, tableVolunteer: false, otherVolunteer: false },
        },
      ],
    },
  ],
  arenas: [
    { id: "a1", eventId: "evt-1", name: "Arena Red", order: 1 },
    { id: "a2", eventId: "evt-1", name: "Arena Blue", order: 2 },
  ],
  rulesets: [],
  colors: [],
};

const mockCompetitions: ApiEventCompetition[] = [
  {
    id: "cmp-1",
    name: "Autumn Rating Cup",
    slug: "autumn-rating-cup",
    status: "RUNNING",
    date: "2026-11-20",
    visibility: "PUBLIC",
    clubId: null,
    eventId: "evt-1",
  },
];

let view: EventOverviewView;
const $$ = (selector: string) => [...view.shadowRoot!.querySelectorAll<HTMLElement>(selector)];
const $ = (selector: string) => view.shadowRoot!.querySelector<HTMLElement>(selector);

beforeEach(() => {
  view = document.createElement("event-overview-view") as EventOverviewView;
  view.event = mockEvent;
  view.competitions = mockCompetitions;
  document.body.appendChild(view);
});

afterEach(() => {
  view.remove();
  sessionStorage.clear();
  setLocale("en");
});

describe("event-overview-view", () => {
  it("renders event header, ruleset, arenas and planning action", () => {
    expect($(".event-title")!.textContent).toBe("HEMA Open 2026");
    expect($(".ruleset-info")!.textContent).toContain("Standard Longsword Rules");
    expect($(".planning-link-btn")!.textContent).toContain("Event planning");
    expect($(".monitors-section")).not.toBeNull();
  });

  it("renders tournaments list with participants and stage counts", () => {
    const tournamentCards = $$(".tournament-card");
    expect(tournamentCards).toHaveLength(1);
    expect(tournamentCards[0]!.textContent).toContain("Open Longsword");
    expect(tournamentCards[0]!.textContent).toContain("2 participants");
    expect(tournamentCards[0]!.textContent).toContain("1 stage");
  });

  it("renders attached rating competitions", () => {
    const competitionCards = $$(".competition-card");
    expect(competitionCards).toHaveLength(1);
    expect(competitionCards[0]!.textContent).toContain("Autumn Rating Cup");
  });

  it("fires tournament-selected when clicking tournament card", () => {
    let selectedTournamentId = "";
    view.addEventListener("tournament-selected", (e: any) => {
      selectedTournamentId = e.detail.tournamentId;
    });

    $(".tournament-card")!.click();
    expect(selectedTournamentId).toBe("trn-1");
  });

  it("requests tournament deletion only after confirmation", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    let deletedTournamentId = "";
    view.addEventListener("tournament-delete-requested", (e: any) => {
      deletedTournamentId = e.detail.tournamentId;
    });

    $(".tournament-delete-btn")!.click();

    expect(confirm).toHaveBeenCalledWith("Delete tournament Open Longsword? This cannot be undone.");
    expect(deletedTournamentId).toBe("trn-1");
  });

  it("does not request tournament deletion when confirmation is cancelled", () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    let deleteRequested = false;
    view.addEventListener("tournament-delete-requested", () => {
      deleteRequested = true;
    });

    $(".tournament-delete-btn")!.click();

    expect(deleteRequested).toBe(false);
  });

  it("fires competition-selected when clicking competition card", () => {
    let selectedCompetitionId = "";
    view.addEventListener("competition-selected", (e: any) => {
      selectedCompetitionId = e.detail.competitionId;
    });

    $(".competition-card")!.click();
    expect(selectedCompetitionId).toBe("cmp-1");
  });

  it("fires planning-requested when clicking planning button", () => {
    let planningEventId = "";
    view.addEventListener("planning-requested", (e: any) => {
      planningEventId = e.detail.eventId;
    });

    $(".planning-link-btn")!.click();
    expect(planningEventId).toBe("evt-1");
  });

  it("fires participants-requested when clicking the participants button", () => {
    let participantsEventId = "";
    view.addEventListener("participants-requested", (e: any) => {
      participantsEventId = e.detail.eventId;
    });

    $(".participants-link-btn")!.click();
    expect(participantsEventId).toBe("evt-1");
  });

  it("fires roles-requested (and not planning-requested) when clicking the roles button", () => {
    const fired: string[] = [];
    view.addEventListener("roles-requested", (e: any) => fired.push(`roles:${e.detail.eventId}`));
    view.addEventListener("planning-requested", () => fired.push("planning"));

    $(".roles-link-btn")!.click();
    expect(fired).toEqual(["roles:evt-1"]);
  });

  it("explains the participant refusals in both languages", () => {
    const refusal = (reason: string) => new ApiError("raw server text", 409, undefined, { error: "raw server text", reason });
    expect(refusalMessage(refusal("WITHDRAWAL_APPLIED"))).toBe("The withdrawal has already changed matches, so it can no longer be undone.");
    expect(refusalMessage(refusal("PARTICIPANT_EXISTS"))).toBe("This person already takes part in the event.");
    setLocale("nl");
    expect(refusalMessage(refusal("PARTICIPANT_WITHDRAWN"))).toContain("teruggetrokken");
  });

  it("renders zero-components state properly", () => {
    view.event = {
      ...mockEvent,
      tournaments: [],
    };
    view.competitions = [];

    expect($(".zero-components-notice")).not.toBeNull();
    expect($(".zero-components-notice")!.textContent).toContain("This event has no components yet");
  });

  it("opens create tournament dialog when clicking new tournament", () => {
    $(".create-tournament-btn")!.click();
    const dialog = $("dialog.create-tournament-dialog") as HTMLDialogElement;
    expect(dialog.open).toBe(true);
  });

  it("asks for the tournament structure and sends it with the name", () => {
    let detail: any = null;
    view.addEventListener("tournament-create-requested", (e: any) => (detail = e.detail));
    $(".create-tournament-btn")!.click();
    ($("input[name='tournamentName']") as HTMLInputElement).value = "Sabre";
    const structure = $("select[name='structure']") as HTMLSelectElement;
    structure.value = "POOLS_ELIMINATION";
    structure.dispatchEvent(new Event("change"));
    ($("input[name='eliminationParticipantCount']") as HTMLInputElement).value = "8";
    ($("input[name='bronzeMatch']") as HTMLInputElement).checked = false;
    ($("form.create-tournament-form") as HTMLFormElement).requestSubmit();
    expect(detail).toEqual({
      eventId: "evt-1",
      name: "Sabre",
      structure: "POOLS_ELIMINATION",
      eliminationParticipantCount: 8,
      bronzeMatch: false,
      separateFinalStages: false,
    });
  });

  it("hides the elimination fields for pools only and sends everyone for an empty count", () => {
    let detail: any = null;
    view.addEventListener("tournament-create-requested", (e: any) => (detail = e.detail));
    $(".create-tournament-btn")!.click();
    const structure = $("select[name='structure']") as HTMLSelectElement;
    structure.value = "POOLS_ONLY";
    structure.dispatchEvent(new Event("change"));
    expect(($(".structure-elimination-fields") as HTMLElement).hidden).toBe(true);
    structure.value = "ELIMINATION_ONLY";
    structure.dispatchEvent(new Event("change"));
    expect(($(".structure-count-field") as HTMLElement).hidden).toBe(true);
    structure.value = "POOLS_ELIMINATION_FINALS";
    structure.dispatchEvent(new Event("change"));
    ($("input[name='tournamentName']") as HTMLInputElement).value = "Rapier";
    ($("input[name='eliminationParticipantCount']") as HTMLInputElement).value = "";
    ($("form.create-tournament-form") as HTMLFormElement).requestSubmit();
    expect(detail).toMatchObject({ structure: "POOLS_ELIMINATION_FINALS", eliminationParticipantCount: null, separateFinalStages: true });
  });

  it("offers pools -> semi-finals -> bronze -> gold and pools -> bronze -> gold with separate finals and no elimination count", () => {
    let detail: any = null;
    view.addEventListener("tournament-create-requested", (e: any) => (detail = e.detail));
    const options = $$("select[name='structure'] option").map((option) => option.textContent);
    expect(options).toContain("Pools → Bronze → Gold");
    expect(options).toContain("Pools → Semi-finals → Bronze → Gold");
    $(".create-tournament-btn")!.click();
    const dialog = $("dialog.create-tournament-dialog") as HTMLDialogElement;
    const structure = $("select[name='structure']") as HTMLSelectElement;
    for (const value of ["POOLS_FINALS", "POOLS_SEMI_FINALS"]) {
      structure.value = value;
      structure.dispatchEvent(new Event("change"));
      expect(($(".structure-count-field") as HTMLElement).hidden).toBe(true);
      expect(($(".structure-separate-field") as HTMLElement).hidden).toBe(true);
    }
    structure.value = "POOLS_SEMI_FINALS";
    structure.dispatchEvent(new Event("change"));
    ($("input[name='tournamentName']") as HTMLInputElement).value = "Sabre";
    ($("input[name='eliminationParticipantCount']") as HTMLInputElement).value = "8";
    ($("input[name='bronzeMatch']") as HTMLInputElement).checked = true;
    ($("form.create-tournament-form") as HTMLFormElement).requestSubmit();
    expect(detail).toEqual({
      eventId: "evt-1",
      name: "Sabre",
      structure: "POOLS_SEMI_FINALS",
      eliminationParticipantCount: null,
      bronzeMatch: true,
      separateFinalStages: true,
    });
    expect(dialog.open).toBe(false);
  });

  it("creates a new competition from the add-competition dialog", () => {
    let detail: any = null;
    view.addEventListener("competition-create-requested", (e: any) => (detail = e.detail));
    $(".attach-competition-btn")!.click();
    expect(($("dialog.attach-competition-dialog") as HTMLDialogElement).open).toBe(true);
    expect($(".competition-attach-fields")!.hidden).toBe(true);
    ($("input[name='compName']") as HTMLInputElement).value = "Winter Cup";
    ($("input[name='compSlug']") as HTMLInputElement).value = "winter-cup";
    ($("input[name='compDate']") as HTMLInputElement).value = "2026-12-01";
    ($("form.attach-competition-form") as HTMLFormElement).requestSubmit();
    expect(detail).toEqual({ eventId: "evt-1", name: "Winter Cup", slug: "winter-cup", date: "2026-12-01" });
  });

  it("attaches an existing standalone competition, offering only unattached ones", () => {
    view.attachableCompetitions = [
      { ...mockCompetitions[0]!, id: "cmp-free", name: "Free Cup", eventId: null },
      { ...mockCompetitions[0]!, id: "cmp-taken", name: "Taken Cup", eventId: "evt-other" },
    ];
    let detail: any = null;
    view.addEventListener("competition-attach-requested", (e: any) => (detail = e.detail));
    $(".attach-competition-btn")!.click();
    const attachRadio = $("input[name='compMode'][value='attach']") as HTMLInputElement;
    attachRadio.checked = true;
    attachRadio.dispatchEvent(new Event("change"));
    expect($(".competition-create-fields")!.hidden).toBe(true);
    expect($(".competition-submit-btn")!.textContent).toBe("Attach");
    const options = $$("select[name='compAttach'] option").map((option) => (option as HTMLOptionElement).value);
    expect(options).toEqual(["cmp-free"]);
    ($("form.attach-competition-form") as HTMLFormElement).requestSubmit();
    expect(detail).toEqual({ eventId: "evt-1", competitionId: "cmp-free" });
  });

  it("explains when there is nothing to attach and disables attaching", () => {
    view.attachableCompetitions = [];
    $(".attach-competition-btn")!.click();
    const attachRadio = $("input[name='compMode'][value='attach']") as HTMLInputElement;
    attachRadio.checked = true;
    attachRadio.dispatchEvent(new Event("change"));
    expect($(".no-attachable-competitions")!.textContent).toContain("no standalone competitions");
    expect(($(".competition-submit-btn") as HTMLButtonElement).disabled).toBe(true);
  });

  it("remembers the sections the user opened for this event", () => {
    sessionStorage.clear();
    const program = $('details[data-section="program"]') as HTMLDetailsElement;
    expect(program.open).toBe(false);

    program.querySelector("summary")!.click();
    expect(sessionStorage.getItem("event-overview-sections:evt-1")).toContain('"program":true');

    // A re-render keeps the user's choice instead of falling back to the default.
    view.event = { ...mockEvent };
    expect(($('details[data-section="program"]') as HTMLDetailsElement).open).toBe(true);
  });

  it("renders in Dutch", () => {
    setLocale("nl");
    expect($(".planning-link-btn")!.textContent).toContain("Evenementenplanning");
    expect($(".tournaments-section h2")!.textContent).toBe("Toernooien");
  });
});

describe("event fighter colours", () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const palette = [
    { id: "c-red", eventId: "evt-1", name: null, preset: "RED" as const, hex: "#d62828", order: 0 },
    { id: "c-blue", eventId: "evt-1", name: null, preset: "BLUE" as const, hex: "#2f7dfa", order: 1 },
  ];

  beforeEach(() => {
    view.event = { ...mockEvent, colors: palette };
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows the colour list with its rows and an add form", () => {
    expect($(".event-colors")).not.toBeNull();
    expect($$("form[data-action='event-color-save']")).toHaveLength(2);
    expect($("form[data-action='event-color-add']")).not.toBeNull();
    // At two colours none can be removed.
    expect($$("[data-action='event-color-remove']").every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
  });

  it("adds a colour with POST /events/:id/colors and shows the new list", async () => {
    const added = [...palette, { id: "c-yellow", eventId: "evt-1", name: "Yellow", preset: null, hex: "#ffd400", order: 2 }];
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/displays")) return json({ screens: [], logos: [] });
      if (String(url).includes("/events/evt-1") && !String(url).includes("/colors") && !String(url).includes("/arenas")) return json(mockEvent);
      return json({ colors: added });
    });
    vi.stubGlobal("fetch", fetchMock);
    const form = $("form[data-action='event-color-add']") as HTMLFormElement;
    form.querySelector<HTMLInputElement>("[name='name']")!.value = "Yellow";
    form.requestSubmit();
    await vi.waitFor(() => expect($$("form[data-action='event-color-save']")).toHaveLength(3));
    const colorCall = (fetchMock.mock.calls as any[]).find((c: any) => String(c[0]).includes("/colors") && !String(c[0]).includes("/order"));
    expect(colorCall![0]).toContain("/events/evt-1/colors");
    expect(JSON.parse(colorCall![1]!.body as string)).toEqual({ name: "Yellow", hex: "#ffd400" });
    expect($(".event-color-notice")?.textContent).toBeTruthy();
    expect(view.event?.colors).toHaveLength(3);
  });

  it("moves a colour with PUT /events/:id/colors/order", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/displays")) return json({ screens: [], logos: [] });
      if (String(url).includes("/events/evt-1") && !String(url).includes("/colors") && !String(url).includes("/arenas")) return json(mockEvent);
      return json({ colors: [palette[1], palette[0]] });
    });
    vi.stubGlobal("fetch", fetchMock);
    ($("[data-action='event-color-move'][data-direction='down'][data-color-id='c-red']") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const orderCall = (fetchMock.mock.calls as any[]).find((c: any) => String(c[0]).includes("/colors/order"));
    expect(orderCall![0]).toContain("/events/evt-1/colors/order");
    expect(JSON.parse(orderCall![1]!.body as string)).toEqual({ colorIds: ["c-blue", "c-red"] });
  });

  it("shows a refusal in the editor", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ error: "in use", reason: "COLOR_IN_USE" }, 409)));
    const row = $("form[data-action='event-color-save'][data-color-id='c-red']") as HTMLFormElement;
    row.querySelector<HTMLInputElement>("[name='hex']")!.value = "#000000";
    row.requestSubmit();
    await vi.waitFor(() => expect($(".event-color-error")).not.toBeNull());
  });
});

describe("event arenas", () => {
  const json = (body: unknown, status = 200) =>
    new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const palette = [
    { id: "c-red", eventId: "evt-1", name: null, preset: "RED" as const, hex: "#d62828", order: 0 },
    { id: "c-blue", eventId: "evt-1", name: null, preset: "BLUE" as const, hex: "#2f7dfa", order: 1 },
    { id: "c-yellow", eventId: "evt-1", name: "Yellow", preset: null, hex: "#ffd400", order: 2 },
  ];
  const arenas = [
    { id: "a-1", eventId: "evt-1", name: "Ring 1", order: 1, leftColor: "#d62828", rightColor: "#2f7dfa" },
    { id: "a-2", eventId: "evt-1", name: "Ring 2", order: 2, leftColor: "#d62828", rightColor: "#2f7dfa" },
  ];

  beforeEach(() => {
    view.event = { ...mockEvent, colors: palette, arenas };
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const row = (id: string) => $(`form[data-action='arena-save'][data-arena-id='${id}']`) as HTMLFormElement;

  it("lists the arenas in order with colour selects from the Event's colour list, and an add form", () => {
    expect($(".event-arenas")).not.toBeNull();
    expect($$("form[data-action='arena-save']").map((form) => (form.querySelector("[name='name']") as HTMLInputElement).value)).toEqual(["Ring 1", "Ring 2"]);
    expect(row("a-1").querySelectorAll("[name='leftColor'] option")).toHaveLength(3);
    expect($("form[data-action='arena-add']")).not.toBeNull();
  });

  it("adds an arena after the last one with POST /arenas", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/displays")) return json({ screens: [], logos: [] });
      if (String(url).includes("/events/evt-1") && !String(url).includes("/colors") && !String(url).includes("/arenas")) return json(mockEvent);
      return json({ id: "a-3", eventId: "evt-1", name: "Ring 3", order: 3, leftColor: "#ffd400", rightColor: "#2f7dfa" });
    });
    vi.stubGlobal("fetch", fetchMock);
    const form = $("form[data-action='arena-add']") as HTMLFormElement;
    (form.querySelector("[name='name']") as HTMLInputElement).value = "Ring 3";
    (form.querySelector("[name='leftColor']") as HTMLSelectElement).value = "#ffd400";
    form.requestSubmit();
    await vi.waitFor(() => expect($$("form[data-action='arena-save']")).toHaveLength(3));
    const arenaAddCall = (fetchMock.mock.calls as any[]).find((c: any) => String(c[0]).includes("/arenas") && (c[1] as RequestInit)?.method === "POST");
    expect(arenaAddCall![0]).toContain("/arenas");
    expect(JSON.parse(arenaAddCall![1]!.body as string)).toEqual({ eventId: "evt-1", name: "Ring 3", order: 3, leftColor: "#ffd400", rightColor: "#2f7dfa" });
    expect(view.event?.arenas).toHaveLength(3);
  });

  it("refuses the same colour on both sides before asking the server", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    (row("a-1").querySelector("[name='rightColor']") as HTMLSelectElement).value = "#d62828";
    row("a-1").requestSubmit();
    await vi.waitFor(() => expect($(".event-arena-error")).not.toBeNull());
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes("/arenas") || String(call[0]).includes("/colors"))).toBe(false);
  });

  it("renames an arena with PATCH and sends only what changed", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/displays")) return json({ screens: [], logos: [] });
      if (String(url).includes("/events/evt-1") && !String(url).includes("/colors") && !String(url).includes("/arenas")) return json(mockEvent);
      return json({ ...arenas[0], name: "Ring A" });
    });
    vi.stubGlobal("fetch", fetchMock);
    (row("a-1").querySelector("[name='name']") as HTMLInputElement).value = "Ring A";
    row("a-1").requestSubmit();
    await vi.waitFor(() => expect($(".event-arena-notice")).not.toBeNull());
    const arenaRenameCall = (fetchMock.mock.calls as any[]).find((c: any) => String(c[0]).includes("/arenas/a-1"));
    expect(arenaRenameCall![0]).toContain("/arenas/a-1");
    expect(arenaRenameCall![1]!.method).toBe("PATCH");
    expect(JSON.parse(arenaRenameCall![1]!.body as string)).toEqual({ name: "Ring A" });
  });

  it("moves an arena down by swapping orders", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/arena-rings")) return json({ rings: [] });
      if (String(url).includes("/live")) return json({ active: false, liveTournamentId: null, rings: 0, bouts: 0 });
      const id = url.split("/").pop()!;
      return json({ ...arenas.find((arena) => arena.id === id), ...JSON.parse(init!.body as string) });
    });
    vi.stubGlobal("fetch", fetchMock);
    ($("[data-action='arena-move'][data-direction='down'][data-arena-id='a-1']") as HTMLButtonElement).click();
    await vi.waitFor(() => expect($$("form[data-action='arena-save']")[0]!.dataset.arenaId).toBe("a-2"));
    const bodies = fetchMock.mock.calls
      .filter(([url]) => String(url).includes("/arenas/"))
      .map(([url, init]) => [String(url).split("/").pop(), JSON.parse((init as RequestInit).body as string)]);
    expect(bodies).toEqual(expect.arrayContaining([["a-2", { order: 1 }], ["a-1", { order: 2 }]]));
  });

  it("deletes after confirmation, and says clearly when the arena is in use", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/displays") || String(url).includes("/events/evt-1") && !String(url).includes("/arenas")) {
        return json({ screens: [], logos: [], arenas: [], tournaments: [], colors: [] });
      }
      return json({ error: "in use", reason: "ARENA_IN_USE" }, 409);
    }));
    ($("[data-action='arena-remove'][data-arena-id='a-1']") as HTMLButtonElement).click();
    await vi.waitFor(() => expect($(".event-arena-error")?.textContent).toContain("used by the schedule"));
    expect($$("form[data-action='arena-save']")).toHaveLength(2);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(null, 204)));
    ($("[data-action='arena-remove'][data-arena-id='a-1']") as HTMLButtonElement).click();
    await vi.waitFor(() => expect($$("form[data-action='arena-save']")).toHaveLength(1));
    expect(window.confirm).toHaveBeenCalledTimes(2);
  });
});

describe("event lifecycle", () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const checklist = {
    tournamentsWithoutFighters: [],
    unscheduledStages: [],
    scheduleOverrunsEnd: false,
    understaffedPhases: [{ scheduledPhaseId: "p1", tournamentName: "Open Longsword", stageName: "Pools", arenaName: "Arena Red", startTime: "09:30", role: "TABLE", assigned: 0, required: 1 }],
    scheduledPhaseCount: 1,
    notCheckedIn: [{ participantId: "ep2", userId: "u2", name: "Fighter 2" }],
  };
  let calls: Array<{ url: string; method: string; body: unknown }>;

  function stubFetch(transition: (body: any) => Response) {
    calls = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      if (url.endsWith("/go-live-checklist")) return json(checklist);
      if (url.endsWith("/transitions")) return transition(body);
      if (url.includes("/arena-rings")) return json({ rings: [] });
      if (url.match(/\/tournaments\/[^/]+\/live$/)) return json({ active: false, liveTournamentId: null, rings: 0, bouts: 0 });
      if (url.endsWith("/events/evt-1") && method === "PATCH") return json({ ...mockEvent, ...body, minimumOfficials: { ...mockEvent.minimumOfficials, ...(body?.minimumOfficials ?? {}) } });
      return json({});
    }));
  }

  const transitionCalls = () => calls.filter((call) => call.url.endsWith("/transitions"));
  const actions = () => $$("button[data-transition]").map((button) => button.dataset.transition);

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows the status badge and a button for exactly the allowed actions", () => {
    stubFetch(() => json({}));
    view.event = { ...mockEvent, status: "CHECK_IN", allowedActions: ["CLOSE_CHECK_IN", "GO_LIVE"] };
    expect($(".event-status")?.textContent?.trim()).toBe("Check-in");
    expect(actions()).toEqual(["CLOSE_CHECK_IN", "GO_LIVE"]);
    expect($(".start-tournament-btn")).toBeNull();
    expect($("[data-action='activate-live-event']")).toBeNull();
  });

  it("shows the public link only while the Event is public, and opens it from published on", () => {
    stubFetch(() => json({}));
    view.setAttribute("participant-app-url", "https://club.example/app/");
    view.event = { ...mockEvent };
    expect($(".public-link")).toBeNull();
    view.event = { ...mockEvent, isPublic: true, status: "DRAFT" };
    expect($(".public-link a")).toBeNull();
    expect($(".public-link")?.textContent).toContain("once the Event is published");
    view.event = { ...mockEvent, isPublic: true };
    expect($(".public-link a")?.getAttribute("href")).toBe("https://club.example/app/e/evt-1");
  });

  it("offers the export of bouts once the Event is finished", async () => {
    stubFetch(() => json({}));
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).endsWith("/bout-export") ? json({ bouts: [] }) : json({}))));
    view.event = { ...mockEvent, status: "LIVE" };
    expect($(".export-bouts-btn")).toBeNull();
    view.event = { ...mockEvent, status: "FINISHED" };
    $(".export-bouts-btn")!.click();
    await vi.waitFor(() => expect($(".transition-error")?.textContent).toContain("no fought bouts"));
  });

  it("shows the go-live checklist and only goes live after confirmation", async () => {
    stubFetch(() => json({ ...mockEvent, status: "LIVE", allowedActions: ["FINISH"] }));
    view.event = { ...mockEvent, status: "CHECK_IN", allowedActions: ["CLOSE_CHECK_IN", "GO_LIVE"] };
    $("button[data-transition='GO_LIVE']")!.click();
    await vi.waitFor(() => expect($(".go-live-dialog")?.textContent).toContain("Phases short of officials"));
    expect($(".go-live-dialog")?.textContent).toContain("09:30 Arena Red · Open Longsword Pools: Table 0/1");
    expect($(".go-live-dialog")?.textContent).toContain("Not checked in");
    expect($(".go-live-dialog")?.textContent).toContain("Fighter 2");
    expect(transitionCalls()).toEqual([]);
    $(".go-live-confirm")!.click();
    await vi.waitFor(() => expect($(".event-status")?.textContent?.trim()).toBe("Live"));
    expect(transitionCalls().map((call) => call.body)).toEqual([{ action: "GO_LIVE" }]);
    expect(actions()).toEqual(["FINISH"]);
  });

  it("only reopens with a reason", async () => {
    stubFetch(() => json({ ...mockEvent, status: "LIVE", allowedActions: ["FINISH"] }));
    view.event = { ...mockEvent, status: "FINISHED", allowedActions: ["REOPEN", "ARCHIVE"] };
    $("button[data-transition='REOPEN']")!.click();
    const confirm = () => $(".reopen-confirm") as HTMLButtonElement;
    const reason = $(".reopen-reason") as HTMLTextAreaElement;
    expect(confirm().disabled).toBe(true);
    reason.value = "   ";
    reason.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    expect(confirm().disabled).toBe(true);
    reason.value = "Wrong score in the final";
    reason.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    expect(confirm().disabled).toBe(false);
    confirm().click();
    await vi.waitFor(() => expect(transitionCalls()).toHaveLength(1));
    expect(transitionCalls()[0]!.body).toEqual({ action: "REOPEN", reason: "Wrong score in the final" });
  });

  it("explains a refusal by its reason", async () => {
    stubFetch(() => json({ error: "Bouts have already been fought.", reason: "BOUTS_STARTED" }, 409));
    view.event = { ...mockEvent, status: "LIVE", allowedActions: ["BACK_TO_CHECK_IN", "FINISH"] };
    $("button[data-transition='BACK_TO_CHECK_IN']")!.click();
    await vi.waitFor(() => expect($(".transition-error")?.textContent).toContain("Bouts have already been fought, so the event cannot go back to check-in."));
    expect($(".event-status")?.textContent?.trim()).toBe("Live");
  });

  it("edits date, venue, address, times and minimum officials in the details section", async () => {
    stubFetch(() => json({}));
    view.event = { ...mockEvent, allowedActions: [] };
    const form = $("form[data-action='event-details-save']") as HTMLFormElement;
    form.querySelector<HTMLInputElement>("[name='date']")!.value = "2027-04-10";
    form.querySelector<HTMLInputElement>("[name='venueName']")!.value = "Sporthal De Brug";
    form.querySelector<HTMLInputElement>("[name='address']")!.value = "Brugweg 12, Utrecht";
    form.querySelector<HTMLInputElement>("[name='startTime']")!.value = "08:30";
    form.querySelector<HTMLInputElement>("[name='endTime']")!.value = "18:00";
    form.querySelector<HTMLInputElement>("[name='min-TABLE']")!.value = "2";
    form.requestSubmit();
    await vi.waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(calls.find((call) => call.method === "PATCH")!.body).toEqual({
      date: "2027-04-10",
      venueName: "Sporthal De Brug",
      address: "Brugweg 12, Utrecht",
      startTimeMinutes: 510,
      endTimeMinutes: 1080,
      minimumOfficials: { JUDGE: 1, JURY: 1, TABLE: 2, FACILITATOR: 0 },
      doorAddsAllowed: false,
      protectionCheckMode: "NONE",
    });
    await vi.waitFor(() => expect($(".event-details-notice")?.textContent).toContain("Details saved."));
  });

  it("switches door adds on and sets the protection check mode in the details section", async () => {
    stubFetch(() => json({}));
    view.event = { ...mockEvent, allowedActions: [] };
    const form = $("form[data-action='event-details-save']") as HTMLFormElement;
    const door = form.querySelector<HTMLInputElement>("[name='doorAddsAllowed']")!;
    const mode = form.querySelector<HTMLSelectElement>("[name='protectionCheckMode']")!;
    expect(door.checked).toBe(false);
    expect([...mode.options].map((option) => option.textContent)).toEqual(["Not recorded", "Once per event", "Per tournament"]);
    door.checked = true;
    mode.value = "PER_TOURNAMENT";
    form.requestSubmit();
    await vi.waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(calls.find((call) => call.method === "PATCH")!.body).toMatchObject({ doorAddsAllowed: true, protectionCheckMode: "PER_TOURNAMENT" });
    await vi.waitFor(() => expect($(".event-details-notice")).not.toBeNull());
    expect(($("[name='doorAddsAllowed']") as HTMLInputElement).checked).toBe(true);
    expect(($("[name='protectionCheckMode']") as HTMLSelectElement).value).toBe("PER_TOURNAMENT");
  });
});

describe("pool notice", () => {
  it("names new fighters without a pool per tournament and opens the planner; hidden when empty", () => {
    expect($(".pool-notice")).toBeNull();
    view.poolNotices = {
      tournaments: [
        { tournamentId: "trn-1", tournamentName: "Open Longsword", fighters: [{ participantId: "ep1", userId: "u1", name: "Anna" }, { participantId: "ep3", userId: "u3", name: "Bram" }] },
        { tournamentId: "trn-2", tournamentName: "Sabre", fighters: [{ participantId: "ep4", userId: "u4", name: "Cas" }] },
      ],
    };
    expect($(".pool-notice")!.textContent).toContain(
      "New fighters are not in a pool yet: Anna, Bram (Open Longsword); Cas (Sabre). Re-assign the pools in the planner?",
    );
    const requested = vi.fn();
    view.addEventListener("planning-requested", requested);
    ($(".pool-notice-open") as HTMLButtonElement).click();
    expect(requested).toHaveBeenCalledTimes(1);
    view.poolNotices = { tournaments: [] };
    expect($(".pool-notice")).toBeNull();
  });
});
