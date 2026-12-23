// Turns the seeded Event "HEMA Championship 2026" into a live event day, through the backend's HTTP API only, so the
// participant app's event-day overviews (arenas, timeline, my matches, duties, ringmaster, bracket) show real numbers.
//
// Usage (Git Bash, from the repository root), on a freshly seeded database or on the current dev database:
//   node .claude/skills/dev-services/scripts/manage.mjs stop backend     # only when resetting first
//   npm run backend:db:reset                                               # optional
//   node .claude/skills/dev-services/scripts/manage.mjs start backend     # only when resetting first
//   node docs/manual/demo-event-day.mjs        # API_URL=http://localhost:3001 by default
//   node docs/manual/demo-event-day.mjs --check-in   # stop at CHECK_IN (for the desk); run again without it to go live
//
// Run it on the machine that runs the backend: the Event's date and start time are set from this machine's clock.
//
// On top of the seed (tournament "Open Steel Longsword", arenas A/B, slots Check-in and "Ronde 1 - Pools" fought) it:
//   1. Adds time slot "Ronde 2 - Pools" (60 min) with a pool on Arena A (Iris, Jan, Koen, Lotte: the seeded fighters in
//      no pool) and one on Arena B (Maarten, Nina, Alex, Elena), 6 unfought matches each, and time slot
//      "Ronde 3 - Elimination" (45 min) with the Elimination stage on Arena A (its bracket stays unfilled).
//   2. Assigns officials (JUDGE, TABLE, FACILITATOR = ringmaster) to those phases from the Event's volunteers; the
//      fighter Iris de Vries is the ringmaster of the elimination phase.
//   3. Gives two people an account by claiming their linking code with password "zwaard": "iris" (fighter in the
//      Arena A pool, ringmaster later) and "olaf" (Olaf Hendriks, volunteer, JUDGE).
//   4. Sets the Event date to today and its start time so "Ronde 2 - Pools" started about 10 minutes ago, makes that
//      slot the current one, and moves the Event PLANNED -> CHECK_IN -> LIVE (the go-live pre-flight is printed).
//   5. Plays the first 3 matches of the Arena A pool through the live ring API (the admin claims the ring with its
//      keeper token; start, a few exchanges, finish) with short real waits so a measured pace exists, and leaves the
//      4th match running with one exchange. Arena B stays unplayed.
//   6. Check-in and checks (before going live): adding at the door on, one protection check for the Event, weapon
//      Longsword on "Open Steel Longsword"; a second tournament "Sword and Buckler" (open at the door, weapons Sword and
//      Buckler) with a pool on Arena B in "Ronde 3 - Elimination"; "olaf" at the check-in desk and "petra" as gear
//      checker (password "zwaard"); four fighters checked in, two of them checked.
// Each part is skipped when it has been done already (a second run only prints the summary).
// Plain Node >= 22 (global fetch), no packages, no direct database access.

const API = (process.env.API_URL ?? "http://localhost:3001").replace(/\/$/, "");
const PASSWORD = "zwaard";
const EVENT_NAME = "HEMA Championship 2026";
const TOURNAMENT_NAME = "Open Steel Longsword";
const POOL_SLOT = { label: "Ronde 2 - Pools", durationMinutes: 60 };
const ELIMINATION_SLOT = { label: "Ronde 3 - Elimination", durationMinutes: 45 };
const BUCKLER_NAME = "Sword and Buckler";
const STOP_AT_CHECK_IN = process.argv.includes("--check-in");
const DEVICE_ID = "demo-event-day-script";

// ---------------------------------------------------------------------------------------------- helpers

async function api(method, path, body, token, headers = {}) {
  const response = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${method} ${path} -> ${response.status}: ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

async function login(username, password = PASSWORD) {
  return (await api("POST", "/auth/login", { username, password })).accessToken;
}

const log = (...parts) => console.log(...parts);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const summary = [];

function localDate(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// ---------------------------------------------------------------------------------------------- 1. schedule

async function loadSchedule(adminToken, eventId) {
  return (await api("GET", `/events/${eventId}/schedule`, undefined, adminToken)).schedule;
}

async function ensureSlot(adminToken, eventId, slot) {
  const schedule = await loadSchedule(adminToken, eventId);
  const existing = schedule.timeSlots.find((item) => item.label === slot.label);
  if (existing) {
    log(`Time slot "${slot.label}" already exists.`);
    return existing.id;
  }
  const created = await api("POST", `/events/${eventId}/schedule/slots`, slot, adminToken);
  summary.push(`added time slot "${slot.label}" (${slot.durationMinutes} min)`);
  return created.id;
}

async function ensurePhase(adminToken, eventId, stageId, arenaId, timeSlotId) {
  const schedule = await loadSchedule(adminToken, eventId);
  const slot = schedule.timeSlots.find((item) => item.id === timeSlotId);
  const existing = slot.scheduledPhases.find((phase) => phase.stageId === stageId && phase.arenaId === arenaId);
  if (existing) return existing.id;
  const created = await api("POST", "/scheduled-phases", { stageId, arenaId, timeSlotId }, adminToken);
  return created.id;
}

async function ensureAssignments(adminToken, eventId, phaseId, wanted) {
  const schedule = await loadSchedule(adminToken, eventId);
  const phase = schedule.timeSlots.flatMap((slot) => slot.scheduledPhases).find((item) => item.id === phaseId);
  let added = 0;
  for (const { person, role } of wanted) {
    if (phase.assignments.some((assignment) => assignment.userId === person.userId && assignment.role === role)) continue;
    await api("POST", `/scheduled-phases/${phaseId}/assignments`, { userId: person.userId, role }, adminToken);
    added += 1;
  }
  return added;
}

// ---------------------------------------------------------------------------------------------- 3. accounts

/** Claims a person's linking code with a password; when done before, signs in instead. Returns { username, token }. */
async function ensureAccount(person, wantedUsername) {
  if (!person.linkedAt && !person.hasAccount) {
    const claimed = await api("POST", `/participant-links/${person.linkCode}/claim`, { username: wantedUsername, password: PASSWORD });
    summary.push(`claimed the linking code of ${person.user.name}: username "${claimed.user.username}", password "${PASSWORD}"`);
    return { username: claimed.user.username, token: claimed.accessToken };
  }
  for (const username of [wantedUsername, person.user.username]) {
    try {
      return { username, token: await login(username) };
    } catch {
      // try the next one
    }
  }
  log(`${person.user.name} already has an account that does not use password "${PASSWORD}"; not signed in.`);
  return { username: person.user.username, token: null };
}

// ---------------------------------------------------------------------------------------------- 6. check-in and checks

/** Settings, weapons, the second tournament and the desk roles. Needs an Event that is not live yet. */
async function ensureDeskSetup(adminToken, eventId, longsword, arenaB, person) {
  await api("PATCH", `/events/${eventId}`, { doorAddsAllowed: true, protectionCheckMode: "EVENT" }, adminToken);
  const ensureWeapons = async (tournament, names) => {
    for (const name of names) {
      if (!tournament.weapons.some((weapon) => weapon.name === name)) await api("POST", `/tournaments/${tournament.id}/weapons`, { name }, adminToken);
    }
  };
  await ensureWeapons(longsword, ["Longsword"]);

  const findBuckler = async () => (await api("GET", `/events/${eventId}`, undefined, adminToken)).tournaments.find((item) => item.name === BUCKLER_NAME);
  let buckler = await findBuckler();
  if (!buckler) {
    await api("POST", "/tournaments", { eventId, name: BUCKLER_NAME }, adminToken);
    buckler = await findBuckler();
    for (const name of ["Jan Klaassen", "Koen Bakker", "Hanna Meijer", "Beatrix de Ruiter"]) {
      await api("POST", "/entries", { tournamentId: buckler.id, userId: person(name).userId }, adminToken);
    }
    const slotId = await ensureSlot(adminToken, eventId, ELIMINATION_SLOT);
    const phaseId = await ensurePhase(adminToken, eventId, buckler.stages.find((stage) => stage.type === "POOL").id, arenaB.id, slotId);
    // Beatrix is left out of the pool on purpose: once checked in she shows up in the "not in a pool yet" notice.
    await ensureAssignments(adminToken, eventId, phaseId, ["Jan Klaassen", "Koen Bakker", "Hanna Meijer"].map((name) => ({ person: person(name), role: "FIGHTER" })));
    summary.push(`added tournament "${BUCKLER_NAME}" with 4 fighters, 3 of them in a pool`);
  }
  await api("PATCH", `/tournaments/${buckler.id}`, { doorAddsAllowed: true }, adminToken);
  await ensureWeapons(buckler, ["Sword", "Buckler"]);

  const { roles } = await api("GET", `/events/${eventId}/roles`, undefined, adminToken);
  for (const [name, role] of [["Olaf Hendriks", "CHECK_IN_DESK"], ["Petra Mulder", "GEAR_CHECKER"]]) {
    const userId = person(name).userId;
    if (roles.some((item) => item.user.id === userId && item.role === role)) continue;
    await api("POST", `/events/${eventId}/roles`, { userId, role }, adminToken);
    summary.push(`${name} is ${role}`);
  }
}

/** Checks four fighters in and records a few checks; only for people who have none yet. */
async function checkSomePeopleIn(adminToken, eventId, person) {
  const desk = await api("GET", `/events/${eventId}/desk`, undefined, adminToken);
  for (const name of ["Iris de Vries", "Jan Klaassen", "Koen Bakker", "Beatrix de Ruiter"]) {
    const row = desk.participants.find((item) => item.id === person(name).id);
    if (!row.checkedInAt) await api("POST", `/event-participants/${row.id}/check-in`, undefined, adminToken);
    const result = { "Iris de Vries": "PASSED", "Jan Klaassen": "FAILED" }[name];
    const gear = row.tiles.find((tile) => tile.kind === "PROTECTION");
    if (result && gear?.state === "NONE") {
      await api("PUT", `/event-participants/${row.id}/checks`, { kind: "PROTECTION", result, note: result === "FAILED" ? "Gorget missing" : null }, adminToken);
    }
  }
  summary.push("Iris, Jan, Koen and Beatrix are checked in; Iris' gear passed, Jan's failed");
}

// ---------------------------------------------------------------------------------------------- 5. live scoring

const POOL_SCRIPT = [
  // [leftPoints, rightPoints] per exchange
  [[1, 0], [0, 2], [3, 0], [1, 0]],
  [[0, 1], [0, 3], [2, 0], [0, 1]],
  [[2, 0], [1, 1], [0, 1], [4, 0]],
];

async function playArenaA(adminToken, eventId, phaseId) {
  const { rings } = await api("GET", `/events/${eventId}/arena-rings`, undefined, adminToken);
  const event = await api("GET", `/events/${eventId}`, undefined, adminToken);
  const arenaA = event.arenas.find((arena) => arena.name === "Arena A");
  const ring = rings.find((item) => item.sourceArenaId === arenaA.id) ?? rings.find((item) => item.name === "Arena A");
  if (!ring) {
    log("No live ring for Arena A; skipping the live scoring.");
    summary.push("SKIPPED live scoring: no ring for Arena A");
    return;
  }
  const bouts = (await api("GET", `/live-rings/${ring.id}/bouts`, undefined, adminToken)).bouts
    .filter((bout) => bout.scheduledPhaseId === phaseId)
    .sort((left, right) => left.order - right.order);
  if (bouts.length === 0) {
    log("The Arena A pool has no live bouts; skipping the live scoring.");
    summary.push("SKIPPED live scoring: no live bouts in the Arena A pool");
    return;
  }
  if (bouts.some((bout) => bout.status !== "PENDING")) {
    log("The Arena A pool has been played already; skipping the live scoring.");
    return;
  }

  await api("POST", `/live-rings/by-token/${ring.keeperToken}/claim`, { deviceId: DEVICE_ID, confirm: true }, adminToken);
  const headers = { "x-ring-token": ring.keeperToken, "x-device-id": DEVICE_ID };
  const post = (path, body) => api("POST", path, body, adminToken, headers);

  const toFinish = Math.min(POOL_SCRIPT.length, bouts.length);
  for (let index = 0; index < toFinish; index += 1) {
    const bout = bouts[index];
    log(`Arena A: ${bout.fighterLeft} vs ${bout.fighterRight} ...`);
    await post(`/live-bouts/${bout.id}/start`);
    let score = null;
    for (const [exchangeIndex, [leftPoints, rightPoints]] of POOL_SCRIPT[index].entries()) {
      await sleep(2000 + Math.floor(Math.random() * 1500));
      score = (await post(`/live-bouts/${bout.id}/exchanges`, {
        clientExchangeId: `demo-${bout.id}-${exchangeIndex + 1}`,
        kind: "EXCHANGE",
        leftPoints,
        rightPoints,
        ...(leftPoints > 0 && rightPoints > 0 ? { firstScorer: "LEFT" } : {}),
      })).score;
    }
    await sleep(1500);
    await post(`/live-bouts/${bout.id}/finish`);
    summary.push(`Arena A: finished ${bout.fighterLeft} vs ${bout.fighterRight} (${JSON.stringify(score)})`);
    await sleep(3000);
  }

  const running = bouts[toFinish];
  if (running) {
    await post(`/live-bouts/${running.id}/start`);
    await sleep(2000);
    await post(`/live-bouts/${running.id}/exchanges`, { clientExchangeId: `demo-${running.id}-1`, kind: "EXCHANGE", leftPoints: 1, rightPoints: 0 });
    summary.push(`Arena A: left ${running.fighterLeft} vs ${running.fighterRight} running at 1-0`);
  }
}

// ---------------------------------------------------------------------------------------------- main

async function main() {
  const adminToken = await login("admin");
  const events = await api("GET", "/events", undefined, adminToken);
  const listed = (events.events ?? events).find((event) => event.eventName === EVENT_NAME);
  if (!listed) throw new Error(`Event "${EVENT_NAME}" not found; seed the database first (npm run backend:db:reset).`);
  const eventId = listed.id;
  let event = await api("GET", `/events/${eventId}`, undefined, adminToken);
  const tournament = event.tournaments.find((item) => item.name === TOURNAMENT_NAME);
  const poolStage = tournament.stages.find((stage) => stage.type === "POOL");
  const eliminationStage = tournament.stages.find((stage) => stage.type === "ELIMINATION");
  const arenaA = event.arenas.find((arena) => arena.name === "Arena A");
  const arenaB = event.arenas.find((arena) => arena.name === "Arena B");

  const participants = await api("GET", `/events/${eventId}/participants`, undefined, adminToken);
  const people = new Map((participants.participants ?? participants).map((person) => [person.user.name, person]));
  const person = (name) => {
    const found = people.get(name);
    if (!found) throw new Error(`Event participant "${name}" not found.`);
    return found;
  };

  const editable = ["DRAFT", "PLANNED", "CHECK_IN"].includes(event.status);

  // 1 + 2. Schedule: the second pool round, the elimination slot, fighters and officials.
  let poolPhaseA = null;
  let poolPhaseB = null;
  if (editable || event.status === "LIVE") {
    const schedule = await loadSchedule(adminToken, eventId);
    const hasPoolSlot = schedule.timeSlots.some((slot) => slot.label === POOL_SLOT.label);
    if (!hasPoolSlot && !editable) {
      log(`Event is ${event.status}; not adding the schedule.`);
      summary.push(`SKIPPED schedule: Event is ${event.status} and has no "${POOL_SLOT.label}"`);
    } else {
      const poolSlotId = await ensureSlot(adminToken, eventId, POOL_SLOT);
      const eliminationSlotId = await ensureSlot(adminToken, eventId, ELIMINATION_SLOT);
      poolPhaseA = await ensurePhase(adminToken, eventId, poolStage.id, arenaA.id, poolSlotId);
      poolPhaseB = await ensurePhase(adminToken, eventId, poolStage.id, arenaB.id, poolSlotId);
      const eliminationPhase = await ensurePhase(adminToken, eventId, eliminationStage.id, arenaA.id, eliminationSlotId);

      if (editable) {
        const fighters = (names) => names.map((name) => ({ person: person(name), role: "FIGHTER" }));
        const officials = (judge, table, facilitator) => [
          { person: person(judge), role: "JUDGE" },
          { person: person(table), role: "TABLE" },
          { person: person(facilitator), role: "FACILITATOR" },
        ];
        let added = 0;
        added += await ensureAssignments(adminToken, eventId, poolPhaseA, [
          ...fighters(["Iris de Vries", "Jan Klaassen", "Koen Bakker", "Lotte Visser"]),
          ...officials("Olaf Hendriks", "Petra Mulder", "Casper van Dam"),
        ]);
        added += await ensureAssignments(adminToken, eventId, poolPhaseB, [
          ...fighters(["Maarten Smit", "Nina de Jong", "Alex 'The Blade' Visser", "Elena 'Shield' Smit"]),
          ...officials("Daan Bakker", "Floris de Jong", "Gijs Jansen"),
        ]);
        added += await ensureAssignments(adminToken, eventId, eliminationPhase, officials("Olaf Hendriks", "Petra Mulder", "Iris de Vries"));
        if (added > 0) summary.push(`added ${added} fighter/official assignments (pools A and B in "${POOL_SLOT.label}", elimination on Arena A)`);
        else log("Assignments already exist.");
      }

      // 4a. Date, start time and current slot, so the planned times are around now.
      if (editable) {
        const now = new Date();
        const today = localDate(now);
        const slots = (await loadSchedule(adminToken, eventId)).timeSlots.sort((left, right) => left.order - right.order);
        const minutesBefore = slots.filter((slot) => slot.order < slots.find((item) => item.id === poolSlotId).order)
          .reduce((sum, slot) => sum + slot.durationMinutes, 0);
        const nowMinutes = now.getHours() * 60 + now.getMinutes();
        const startTimeMinutes = Math.max(0, Math.floor((nowMinutes - minutesBefore - 10) / 5) * 5);
        if (event.date !== today) {
          await api("PATCH", `/events/${eventId}`, { date: today }, adminToken);
          summary.push(`Event date set to ${today}`);
        }
        if (schedule.currentTimeSlotId !== poolSlotId || event.startTimeMinutes !== startTimeMinutes) {
          await api("PATCH", `/events/${eventId}/schedule`, { startTimeMinutes, currentTimeSlotId: poolSlotId }, adminToken);
          const hhmm = `${String(Math.floor(startTimeMinutes / 60)).padStart(2, "0")}:${String(startTimeMinutes % 60).padStart(2, "0")}`;
          summary.push(`start time set to ${hhmm} ("${POOL_SLOT.label}" planned ${minutesBefore} min later), current slot "${POOL_SLOT.label}"`);
        }
      }
    }
  } else {
    summary.push(`SKIPPED schedule: Event is ${event.status}`);
  }

  // 3. Accounts.
  const iris = await ensureAccount(person("Iris de Vries"), "iris");
  const olaf = await ensureAccount(person("Olaf Hendriks"), "olaf");

  const petra = await ensureAccount(person("Petra Mulder"), "petra");

  // 6. Desk setup, before the Event opens.
  if (editable) await ensureDeskSetup(adminToken, eventId, tournament, arenaB, person);

  // 4b. Lifecycle.
  event = await api("GET", `/events/${eventId}`, undefined, adminToken);
  if (event.status === "PLANNED") {
    await api("POST", `/events/${eventId}/transitions`, { action: "OPEN_CHECK_IN" }, adminToken);
    summary.push("Event PLANNED -> CHECK_IN");
    event.status = "CHECK_IN";
  }
  if (event.status === "CHECK_IN") await checkSomePeopleIn(adminToken, eventId, person);
  if (event.status === "CHECK_IN" && !STOP_AT_CHECK_IN) {
    const checklist = await api("GET", `/events/${eventId}/go-live-checklist`, undefined, adminToken);
    log("Go-live pre-flight:", JSON.stringify(checklist));
    await api("POST", `/events/${eventId}/transitions`, { action: "GO_LIVE" }, adminToken);
    summary.push("Event CHECK_IN -> LIVE (pre-flight confirmed)");
    event.status = "LIVE";
  } else if (event.status !== "LIVE") {
    summary.push(`SKIPPED go-live: Event is ${event.status}`);
  } else {
    log("Event is LIVE already.");
  }

  // 5. Live scoring on Arena A.
  if (event.status === "LIVE" && poolPhaseA) {
    await playArenaA(adminToken, eventId, poolPhaseA);
  }

  // Summary.
  log("");
  log("Summary:");
  for (const line of summary) log(`  - ${line}`);
  if (summary.length === 0) log("  - nothing to do; everything existed already");
  log(`  Event: ${EVENT_NAME} (${eventId}), status ${event.status}`);
  log(`  Fighter account: "${iris.username}" / "${PASSWORD}" (Iris de Vries: Arena A pool in "${POOL_SLOT.label}", ringmaster of the elimination)`);
  log(`  Volunteer account: "${olaf.username}" / "${PASSWORD}" (Olaf Hendriks: JUDGE on Arena A, check-in desk)`);
  log(`  Gear checker account: "${petra.username}" / "${PASSWORD}" (Petra Mulder)`);
  log(`  Admin: "admin" / "${PASSWORD}". Overviews: GET /api/v1/events/${eventId}/day/arenas, /day/timeline, /day/me`);
}

await main();
