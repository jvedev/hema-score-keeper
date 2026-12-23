import { describe, expect, it, vi } from "vitest";
import { escapeHtml } from "../../../../packages/ui/src/utils/escape-html";
import type { DayArena, DayArenas, DayBracket, DayMatchDetail, DayMe, DayTimeline } from "../api-types";
import { match, official, phase } from "../mappers/day-fixtures";

// The real @hema/ui defines custom elements, which need a browser; the builders only need these.
vi.mock("@hema/ui", () => ({
  escapeHtml,
  currentLocale: () => "en-GB",
  qrSvg: () => "",
  t: (key: string, params?: Record<string, string | number>) => (params ? `${key} ${JSON.stringify(params)}` : key),
}));

const overview = await import("./day-overview");
// The mocked t() puts its params in as JSON; the builders escape its quotes. Read them back as plain quotes.
const plain =
  <A extends unknown[]>(build: (...args: A) => string) =>
  (...args: A): string =>
    build(...args).replaceAll("&quot;", '"');
const arenasHtml = plain(overview.arenasHtml);
const arenaHtml = plain(overview.arenaHtml);
const timelineHtml = plain(overview.timelineHtml);
const myMatchesHtml = plain(overview.myMatchesHtml);
const myDutiesHtml = plain(overview.myDutiesHtml);
const matchDetailHtml = plain(overview.matchDetailHtml);
const bracketHtml = plain(overview.bracketHtml);
const { sectionActionHtml } = await import("./event-day");

describe("arenas", () => {
  const data: DayArenas = {
    now: "2026-12-21T10:00:00.000Z",
    currentSlot: { id: "sl1", label: "Morning", plannedStart: "", plannedStartTime: "10:30" },
    arenas: [
      {
        id: "a1",
        name: "Arena 1",
        phase: phase(),
        running: match({ id: "m5", status: "RUNNING", winnerEntryId: null }),
        next: [match({ id: "m6", status: "UPCOMING", scoreA: null, scoreB: null, winnerEntryId: null, mine: true }), match({ id: "m7" })],
        officials: { slot: "Afternoon", confirmed: 2, total: 3 },
      },
      { id: "a2", name: "Arena <2>", phase: null, running: null, next: [], officials: null },
    ],
  };

  it("a card per arena with progress, behind, ETA, running and next", () => {
    const html = arenasHtml(data, "e1");
    expect(html).toContain('href="/events/e1/arenas/a1"');
    expect(html).toContain('app.eventDay.progress {"fought":12,"total":20}');
    expect(html).toContain('data-tone="bad">app.eventDay.pace.behind {"minutes":5}');
    expect(html).toContain('app.eventDay.time.endsAbout {"time":"12:20"}');
    expect(html).toContain('app.eventDay.arenas.confirmed {"slot":"Afternoon","confirmed":2,"total":3}');
    expect(html).toContain("app.eventDay.arenas.now");
    expect(html.match(/<li/g)).toHaveLength(2);
    expect(html).toContain("<li data-mine>");
    expect(html).toContain('app.eventDay.arenas.currentSlot {"label":"Morning"}');
  });

  it("an arena with nothing left says so and escapes its name", () => {
    const html = arenasHtml(data, "e1");
    expect(html).toContain("app.eventDay.arenas.nothing");
    expect(html).toContain("Arena &lt;2&gt;");
  });

  it("no arenas", () => {
    expect(arenasHtml({ ...data, arenas: [] }, "e1")).toContain("app.eventDay.arenas.empty");
  });
});

describe("arena detail", () => {
  it("phases with standings and matches; own match highlighted and linked", () => {
    const data: DayArena = {
      now: "",
      arena: { id: "a1", name: "Arena 1" },
      phases: [
        {
          ...phase(),
          officials: [official()],
          standings: [
            { rank: 1, entryId: "eA", name: "Anna", matchesPlayed: 2, wins: 2, losses: 0, ties: 0, pointsScored: 6, pointsConceded: 2, netPoints: 4, matchPoints: 6 },
          ],
          matches: [match(), match({ id: "m2", mine: true, status: "UPCOMING", scoreA: null, scoreB: null, winnerEntryId: null })],
        },
        { ...phase({ id: "ph2", status: "NOT_STARTED", stage: { id: "s9", name: "Elimination", type: "ELIMINATION" } }), standings: null, matches: [], officials: null },
      ],
    };
    const html = arenaHtml(data, "e1");
    expect(html).toContain("<table");
    expect(html).toContain("+4");
    expect(html).toContain('href="/events/e1/matches/m2" data-nav data-mine data-status="UPCOMING"');
    expect(html).toContain('<span class="day-fighter" data-won>Anna</span>');
    expect(html).toContain("3 : 2");
    expect(html).toContain("app.eventDay.arena.noMatches");
    expect(html.match(/<table/g)).toHaveLength(1);
    expect(html.match(/data-replace-official="d1"/g)).toHaveLength(1);
    expect(html.match(/app.control.officials</g)).toHaveLength(1);
  });

  it("an empty arena", () => {
    expect(arenaHtml({ now: "", arena: { id: "a1", name: "A" }, phases: [] }, "e1")).toContain("app.eventDay.arena.empty");
  });
});

describe("timeline", () => {
  it("slots with time, the current one marked, check-in and break styled", () => {
    const data: DayTimeline = {
      now: "",
      currentSlotId: "s2",
      slots: [
        { id: "s1", label: "Check-in", plannedStart: "", plannedStartTime: "09:00", durationMinutes: 30, shiftMinutes: 0, isBreak: false, isCheckIn: true, phases: [] },
        { id: "s2", label: "Morning", plannedStart: "", plannedStartTime: "09:30", durationMinutes: 90, shiftMinutes: 0, isBreak: false, isCheckIn: false, phases: [phase()] },
        { id: "s3", label: "Lunch", plannedStart: "", plannedStartTime: "11:00", durationMinutes: 30, shiftMinutes: 0, isBreak: true, isCheckIn: false, phases: [] },
      ],
    };
    const html = timelineHtml(data, "e1");
    expect(html).toContain('data-kind="check-in"');
    expect(html).toContain('data-kind="fight" data-current');
    expect(html).toContain('data-kind="break"');
    expect(html).toContain("09:30");
    expect(html).toContain('href="/events/e1/arenas/a1"');
    expect(html).not.toContain("app.eventDay.timeline.noPhases");
  });
});

const me: DayMe = {
  now: "",
  phases: [phase({ status: "NOT_STARTED", expectedStartTime: "10:40", plannedStartTime: "10:30" })],
  matches: [
    {
      ...match({ status: "UPCOMING", scoreA: null, scoreB: null, winnerEntryId: null, expectedStartTime: "10:46", mine: true }),
      tournament: { id: "t1", name: "Longsword" },
      stage: { id: "s1", name: "Pools", type: "POOL" },
      phaseId: "ph1",
      arena: { id: "a1", name: "Arena 1" },
      side: "B",
      opponent: { entryId: "eA", name: "Anna" },
    },
    {
      ...match({ id: "m2", mine: true }),
      tournament: { id: "t1", name: "Longsword" },
      stage: { id: "s1", name: "Pools", type: "POOL" },
      phaseId: "ph1",
      arena: { id: "a1", name: "Arena 1" },
      side: "B",
      opponent: { entryId: "eA", name: "Anna" },
    },
  ],
  duties: [{ id: "d1", role: "FACILITATOR", phase: phase(), confirmation: { state: "NOT_ASKED", requestId: null } }],
  ringmasterArenaId: "a1",
};

describe("my matches", () => {
  it("pools with expected and planned start; matches against the opponent with the own score first", () => {
    const html = myMatchesHtml(me, "e1");
    expect(html).toContain('app.eventDay.time.expected {"time":"10:40"}');
    expect(html).toContain('app.eventDay.time.planned {"time":"10:30"}');
    expect(html).toContain('app.eventDay.myMatches.vs {"name":"Anna"}');
    expect(html).toContain('app.eventDay.time.expected {"time":"10:46"}');
    expect(html).toContain("2 : 3");
    expect(html).toContain('href="/events/e1/matches/m2"');
  });

  it("nothing yet", () => {
    const html = myMatchesHtml({ ...me, phases: [], matches: [] }, "e1");
    expect(html).toContain("app.eventDay.myMatches.noPools");
    expect(html).toContain("app.eventDay.myMatches.noMatches");
  });
});

describe("my duties", () => {
  it("role as Ringmaster, tournament, arena and slot", () => {
    const html = myDutiesHtml(me, "e1");
    expect(html).toContain("app.eventDay.duty.FACILITATOR");
    expect(html).toContain("Longsword · Pools");
    expect(html).toContain("Arena 1 · Morning");
    expect(html).toContain('href="/events/e1/arenas/a1"');
    expect(html).not.toContain("data-answer");
    expect(myDutiesHtml({ ...me, duties: [] }, "e1")).toContain("app.eventDay.duties.empty");
  });

  it("asks to confirm once requested, until the phase is done", () => {
    const duty = (state: "ASKED" | "NO", overrides = {}) =>
      myDutiesHtml({ ...me, duties: [{ id: "d1", role: "JUDGE", phase: phase(overrides), confirmation: { state, requestId: "r1" } }] }, "e1");
    expect(duty("ASKED")).toContain("app.eventDay.duties.question");
    expect(duty("ASKED")).toContain('data-answer="YES" data-message="r1"');
    expect(duty("NO")).toContain("app.messages.said.NO");
    expect(duty("ASKED", { status: "DONE" })).not.toContain("data-answer");
  });
});

describe("match detail", () => {
  const base: DayMatchDetail = {
    match: match(),
    tournament: { id: "t1", name: "Longsword" },
    stage: { id: "s1", name: "Pools", type: "POOL" },
    phaseId: "ph1",
    phaseName: "Pools · Arena 1 · Morning",
    arena: { id: "a1", name: "Arena 1" },
    detail: "RESULT",
    full: null,
    control: null,
  };

  it("result only for other people's matches", () => {
    const html = matchDetailHtml(base, "en-GB");
    expect(html).toContain("3 : 2");
    expect(html).toContain("app.eventDay.match.resultOnly");
    expect(html).not.toContain("day-exchanges");
  });

  it("full detail: times, warnings, exchanges (undone struck through) and corrections", () => {
    const html = matchDetailHtml(
      {
        ...base,
        detail: "FULL",
        full: {
          startedAt: "2026-12-21T09:31:00.000Z",
          finishedAt: null,
          warningsA: 1,
          warningsB: 0,
          exchanges: [
            { seq: 1, clientExchangeId: "x1", kind: "EXCHANGE", pointsA: 2, pointsB: 0, isDouble: false, firstScorer: "A", round: 1, at: "", time: "10:31:05", undone: false },
            { seq: 2, clientExchangeId: "x2", kind: "EXCHANGE", pointsA: 0, pointsB: 1, isDouble: false, firstScorer: "B", round: 1, at: "", time: "10:31:50", undone: true },
          ],
          corrections: [{ revision: 1, at: "", time: "10:40", byName: "Hans", oldScoreA: 2, oldScoreB: 2 }],
          changes: [{ kind: "FIGHTER_REPLACED", reason: "injured", details: { oldName: "Kees", name: "Anna" }, byName: "Rik", at: "", time: "10:20" }],
        },
      },
      "en-GB",
    );
    expect(html).toContain("app.eventDay.match.started");
    expect(html).not.toContain("app.eventDay.match.finished");
    expect(html).toContain('"warningsA":1');
    expect(html).toContain("10:31:05");
    expect(html).toContain('<tr class="undone"><td>10:31:50</td>');
    expect(html).toContain('"name":"Hans","score":"2 : 2"');
    expect(html).toContain('10:20 · app.control.change.FIGHTER_REPLACED {"oldName":"Kees","name":"Anna"} · app.control.change.by {"name":"Rik"} · injured');
    expect(html).not.toContain("app.eventDay.match.resultOnly");
    expect(html).not.toContain("match-control");
  });
});

describe("bracket", () => {
  it("a column per round with linked match cards; the winner marked", () => {
    const data: DayBracket = {
      tournament: { id: "t1", name: "Longsword" },
      stages: [
        {
          id: "st1",
          name: "Elimination",
          type: "ELIMINATION",
          rounds: [
            { round: 1, matches: [{ ...match({ id: "s1" }), position: 1, kind: "MAIN" }, { ...match({ id: "s2" }), position: 2, kind: "MAIN" }] },
            { round: 2, matches: [{ ...match({ id: "f", fighterA: null, winnerEntryId: null }), position: 1, kind: "MAIN" }] },
          ],
        },
        { id: "st2", name: "Final", type: "FINAL", rounds: [] },
      ],
    };
    const html = bracketHtml(data, "e1");
    expect(html.match(/class="bracket-column"/g)).toHaveLength(2);
    expect(html).toContain("app.eventDay.bracket.semiFinals");
    expect(html).toContain('href="/events/e1/matches/s1"');
    expect(html).toContain('<span class="bracket-row" data-won><span>Anna</span><span>3</span></span>');
    expect(html).toContain("app.eventDay.match.toBeDecided");
    expect(html).not.toContain("<h2>Final</h2>");
  });

  it("no bracket yet", () => {
    expect(bracketHtml({ tournament: { id: "t1", name: "L" }, stages: [] }, "e1")).toContain("app.eventDay.bracket.none");
  });
});

describe("Event page section actions", () => {
  const section = (kind: string, later = false) =>
    ({ kind, title: kind, description: "", later }) as Parameters<typeof sectionActionHtml>[0];

  it("live sections link to their overview", () => {
    expect(sectionActionHtml(section("arenas"), "e1", null)).toContain('href="/events/e1/arenas"');
    expect(sectionActionHtml(section("timeline"), "e1", null)).toContain('href="/events/e1/timeline"');
    expect(sectionActionHtml(section("my-matches"), "e1", null)).toContain('href="/events/e1/me/matches"');
    expect(sectionActionHtml(section("my-duties"), "e1", null)).toContain('href="/events/e1/me/duties"');
    expect(sectionActionHtml(section("ringmaster"), "e1", null)).toContain("open-ringmaster");
    expect(sectionActionHtml(section("event-admin"), "e1", null)).toContain('href="/events/e1/manage"');
    expect(sectionActionHtml(section("head-referee"), "e1", null)).toContain('href="/events/e1/arenas"');
    expect(sectionActionHtml(section("check-in-desk"), "e1", null)).toContain('href="/events/e1/desk"');
    expect(sectionActionHtml(section("gear-check"), "e1", null)).toContain('href="/events/e1/gear"');
  });

  it("brackets: a link per tournament, or none yet", () => {
    const html = sectionActionHtml(section("brackets"), "e1", [{ id: "t1", name: "Longsword" }]);
    expect(html).toContain('href="/events/e1/brackets/t1"');
    expect(html).toContain("Longsword");
    expect(sectionActionHtml(section("brackets"), "e1", [])).toContain("app.eventDay.section.brackets.none");
    expect(sectionActionHtml(section("brackets"), "e1", null)).toContain("app.eventDay.section.brackets.none");
  });

  it("volunteers and messages open for the coordinator; the director's section stays for later", () => {
    const html = sectionActionHtml(section("volunteer-coordinator"), "e1", null);
    expect(html).toContain('href="/events/e1/volunteers"');
    expect(html).toContain('href="/events/e1/messages"');
    expect(sectionActionHtml(section("director", true), "e1", null)).toContain("app.eventDay.later");
  });
});
