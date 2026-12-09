// Demo data for the user manual's screenshots, added through the backend's HTTP API only.
//
// Usage (Git Bash, from the repository root):
//   node .claude/skills/dev-services/scripts/manage.mjs stop backend
//   npm run backend:db:reset
//   node .claude/skills/dev-services/scripts/manage.mjs start backend
//   node docs/manual/demo-data.mjs            # API_URL=http://localhost:3001 by default
//
// On top of the seed (event "HEMA Championship 2026", competitions, accounts admin/jeroen) it adds:
//   1. Tournament "Feder Cup" in the same Event: 16 fighters (some with clubs), its own ruleset copy with a bronze
//      match and separate Final / Bronze final stages, arenas C and D, time slots Pools / Quarter-finals /
//      Semi-finals / Finals, 4 pools of 4 all fought, the bracket (top 8) filled with quarter- and semi-finals
//      fought, and the Final and Bronze final planned on a ring and time slot but not fought.
//   2. Competition "Autumn Longsword Open": objections and sign-up approval on; accounts eva, tom, lisa, noah
//      (accepted) and sam (sign-up pending), all with password "zwaard"; bouts: final ones, one waiting for the
//      referee, one approved and waiting for the fighters, one objected by eva with a chat.
// The tournament "Open Steel Longsword" from the seed is left alone.
// Each part is skipped when its data already exists (so a second run only prints the summary).
// Plain Node >= 22 (global fetch), no packages, no direct database access.

const API = (process.env.API_URL ?? "http://localhost:3001").replace(/\/$/, "");
const PASSWORD = "zwaard";

// ---------------------------------------------------------------------------------------------- helpers

async function api(method, path, body, token) {
  const response = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${method} ${path} -> ${response.status}: ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

async function login(username) {
  return (await api("POST", "/auth/login", { username, password: PASSWORD })).accessToken;
}

/** Deterministic pseudo-random numbers, so every run after a reset gives the same results. */
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = makeRandom(20261121);
const pick = (min, max) => min + Math.floor(random() * (max - min + 1));

/** Cumulative exchanges (1–3 points each) that end on the final score, as the match-complete route wants them. */
function exchangesFor(scoreA, scoreB) {
  const exchanges = [];
  let a = 0;
  let b = 0;
  while (a < scoreA || b < scoreB) {
    const leftA = scoreA - a;
    const leftB = scoreB - b;
    const sideA = leftB === 0 || (leftA > 0 && random() < leftA / (leftA + leftB));
    if (sideA) a += Math.min(leftA, pick(1, 3));
    else b += Math.min(leftB, pick(1, 3));
    exchanges.push({ scoreA: a, scoreB: b, details: { note: `Exchange ${exchanges.length + 1}: ${a}-${b}` } });
  }
  return exchanges;
}

/** Competition-bout exchanges (score-keeper format) for a final score. */
function boutExchanges(scoreA, scoreB) {
  const list = [];
  let second = 8;
  for (const exchange of exchangesFor(scoreA, scoreB)) {
    const previous = list.reduce((sum, item) => ({ a: sum.a + (item.side === "A" ? item.points : 0), b: sum.b + (item.side === "B" ? item.points : 0) }), { a: 0, b: 0 });
    const side = exchange.scoreA > previous.a ? "A" : "B";
    const points = side === "A" ? exchange.scoreA - previous.a : exchange.scoreB - previous.b;
    second += pick(6, 20);
    list.push({ atSeconds: second, kind: "SCORE", side, points, reason: null });
  }
  return list;
}

const log = (...parts) => console.log(...parts);

// ---------------------------------------------------------------------------------------------- shared data

const CLUBS = [
  { name: "Zwaardkring Utrecht", slug: "zwaardkring-utrecht", countryCode: "NL" },
  { name: "Ars Gladii Amsterdam", slug: "ars-gladii-amsterdam", countryCode: "NL" },
  { name: "Fechtschule Rheinland", slug: "fechtschule-rheinland", countryCode: "DE" },
];

// Strength drives the pool results, so the standings look like a real day (higher is better).
const FEDER_FIGHTERS = [
  { name: "Lars Hendriks", club: "zwaardkring-utrecht", strength: 9 },
  { name: "Sofie Claes", club: "ars-gladii-amsterdam", strength: 8 },
  { name: "Jonas Becker", club: "fechtschule-rheinland", strength: 9 },
  { name: "Marieke Vos", club: null, strength: 6 },
  { name: "Tobias Wagner", club: "fechtschule-rheinland", strength: 7 },
  { name: "Iris van Leeuwen", club: "zwaardkring-utrecht", strength: 7 },
  { name: "Ruben Mertens", club: null, strength: 5 },
  { name: "Anouk de Graaf", club: "ars-gladii-amsterdam", strength: 8 },
  { name: "Pieter Kuipers", club: null, strength: 4 },
  { name: "Lena Hoffmann", club: "fechtschule-rheinland", strength: 6 },
  { name: "Bram Dekker", club: "zwaardkring-utrecht", strength: 5 },
  { name: "Noor Willems", club: null, strength: 7 },
  { name: "Matteo Rossi", club: null, strength: 6 },
  { name: "Femke Bos", club: "ars-gladii-amsterdam", strength: 4 },
  { name: "Sven Lindqvist", club: null, strength: 8 },
  { name: "Julia Brandt", club: "fechtschule-rheinland", strength: 5 },
];

const COMPETITION_FIGHTERS = [
  { username: "eva", name: "Eva de Vries", club: "zwaardkring-utrecht" },
  { username: "tom", name: "Tom Bakker", club: "zwaardkring-utrecht" },
  { username: "lisa", name: "Lisa Janssen", club: "ars-gladii-amsterdam" },
  { username: "noah", name: "Noah Smit", club: "legacy-club" },
];
const PENDING_FIGHTER = { username: "sam", name: "Sam Peters", club: "ars-gladii-amsterdam" };

async function ensureClubs(adminToken) {
  const existing = await api("GET", "/clubs");
  const bySlug = new Map(existing.map((club) => [club.slug, club]));
  for (const club of CLUBS) {
    if (!bySlug.has(club.slug)) {
      bySlug.set(club.slug, await api("POST", "/clubs", club, adminToken));
    }
  }
  return bySlug;
}

// ---------------------------------------------------------------------------------------------- 1. Feder Cup

async function createFederCup(adminToken, event, clubs) {
  const existing = event.tournaments.find((tournament) => tournament.name === "Feder Cup");
  if (existing) {
    log("Feder Cup already exists; skipping the tournament part.");
    return existing.id;
  }
  const eventId = event.id;

  // Arenas: four rings, so each pool gets its own (pools are numbered in arena order).
  const arenas = [...event.arenas].sort((a, b) => a.order - b.order);
  for (const [letter, order] of [["C", 2], ["D", 3]]) {
    if (!arenas.some((arena) => arena.name.startsWith(`Arena ${letter}`))) {
      arenas.push(await api("POST", "/arenas", { eventId, name: `Arena ${letter}`, order }, adminToken));
    }
  }
  const ring = (letter) => arenas.find((arena) => arena.name.startsWith(`Arena ${letter}`));
  const rings = ["A", "B", "C", "D"].map(ring);

  // Its own ruleset (a copy of the event's). The bracket settings (bronze match, separate final stages) are the
  // tournament structure's defaults. The event ruleset is already used in matches, so it can't be changed.
  const base = event.ruleset ?? event.rulesets[0];
  const ruleset = await api("POST", `/events/${eventId}/rulesets`, {
    baseRulesetId: base.id,
    name: "Longsword Feder",
    definition: {
      ...(base.definition ?? {}),
      weaponClass: "Feder",
    },
  }, adminToken);

  // Time slots, after the seed's "Ronde 1 - Pools" (slots can't be reordered through the API).
  const slot = async (label, durationMinutes) =>
    api("POST", `/events/${eventId}/schedule/slots`, { label, durationMinutes }, adminToken);
  const slots = {
    pools: await slot("Pools", 90),
    quarter: await slot("Quarter-finals", 30),
    semi: await slot("Semi-finals", 30),
    finals: await slot("Finals", 30),
  };

  // The tournament comes with pools, an elimination stage and separate Final and Bronze final stages.
  const created = await api("POST", "/tournaments", { eventId, name: "Feder Cup", rulesetId: ruleset.id, order: 1, structure: "POOLS_ELIMINATION_FINALS", eliminationParticipantCount: 8 }, adminToken);
  const tournamentId = created.id;
  const stageOf = (tournament, type) => tournament.stages.find((stage) => stage.type === type);
  const poolStage = await api("PATCH", `/stages/${stageOf(created, "POOL").id}`, { name: "Pools", minPoolSize: 4, maxPoolSize: 4, preferredPoolSize: 4 }, adminToken);
  const eliminationStage = await api("PATCH", `/stages/${stageOf(created, "ELIMINATION").id}`, { name: "Elimination", eliminationParticipantCount: 8 }, adminToken);

  // Fighters: an account each, entered with a seed.
  const fighters = [];
  for (const [index, fighter] of FEDER_FIGHTERS.entries()) {
    const username = fighter.name; // like the seed: the app labels tournament entries by username
    const user = await api("POST", "/users", {
      name: fighter.name,
      username,
      clubId: fighter.club ? clubs.get(fighter.club).id : null,
    }, adminToken);
    const entry = await api("POST", "/entries", { tournamentId, userId: user.id, kind: "FIGHTER", seed: index + 1 }, adminToken);
    fighters.push({ ...fighter, user, entry });
  }
  const strengthOf = new Map(fighters.map((fighter) => [fighter.entry.id, fighter.strength]));

  // Pools: snake the seeds over the four rings, one scheduled phase per ring in the "Pools" slot.
  const poolMembers = [[], [], [], []];
  fighters.forEach((fighter, index) => {
    const round = Math.floor(index / 4);
    const pool = round % 2 === 0 ? index % 4 : 3 - (index % 4);
    poolMembers[pool].push(fighter);
  });
  for (const [index, members] of poolMembers.entries()) {
    const phase = await api("POST", "/scheduled-phases", { stageId: poolStage.id, arenaId: rings[index].id, timeSlotId: slots.pools.id }, adminToken);
    for (const member of members) {
      await api("POST", `/scheduled-phases/${phase.id}/assignments`, { userId: member.user.id, role: "FIGHTER" }, adminToken);
    }
  }

  // Fight every pool match: the stronger fighter usually wins, close ones are sometimes a draw.
  const loadStage = async (stageId) => {
    const current = await api("GET", `/events/${eventId}`);
    const tournament = current.tournaments.find((item) => item.id === tournamentId);
    return { tournament, stage: tournament.stages.find((item) => item.id === stageId), event: current };
  };
  const poolMatches = (await loadStage(poolStage.id)).stage.rounds.flatMap((round) => round.matches);
  let draws = 0;
  for (const match of poolMatches) {
    const edge = strengthOf.get(match.entryAId) - strengthOf.get(match.entryBId) + (random() * 6 - 3);
    let scoreA;
    let scoreB;
    let winnerEntryId;
    if (Math.abs(edge) < 0.8 && draws < 4) {
      draws += 1;
      scoreA = scoreB = pick(2, 4);
      winnerEntryId = null;
    } else {
      const winnerScore = pick(4, 7);
      const loserScore = Math.max(0, winnerScore - pick(1, 4));
      const aWins = edge >= 0;
      scoreA = aWins ? winnerScore : loserScore;
      scoreB = aWins ? loserScore : winnerScore;
      winnerEntryId = aWins ? match.entryAId : match.entryBId;
    }
    await api("POST", `/matches/${match.id}/complete`, { scoreA, scoreB, winnerEntryId, exchanges: exchangesFor(scoreA, scoreB) }, adminToken);
  }
  log(`Feder Cup: ${poolMatches.length} pool matches fought (${draws} draws).`);

  // On to the elimination: make it the active stage and fill the bracket from the pools.
  await api("PATCH", `/tournaments/${tournamentId}`, { currentStageId: eliminationStage.id }, adminToken);
  await api("POST", `/stages/${eliminationStage.id}/bracket`, undefined, adminToken);

  // Plan the bracket: quarter-finals on A and B, semi-finals on A and B, bronze and final on A.
  let { tournament } = await loadStage(eliminationStage.id);
  const finalStage = stageOf(tournament, "FINAL");
  const bronzeStage = stageOf(tournament, "BRONZE_FINAL");
  const phase = async (stageId, letter, timeSlotId) =>
    api("POST", "/scheduled-phases", { stageId, arenaId: ring(letter).id, timeSlotId }, adminToken);
  const qfPhases = [await phase(eliminationStage.id, "A", slots.quarter.id), await phase(eliminationStage.id, "B", slots.quarter.id)];
  const sfPhases = [await phase(eliminationStage.id, "A", slots.semi.id), await phase(eliminationStage.id, "B", slots.semi.id)];
  const bronzePhase = await phase(bronzeStage.id, "A", slots.finals.id);
  const finalPhase = await phase(finalStage.id, "A", slots.finals.id);

  const bracketMatches = (t) => t.stages.flatMap((stage) => (stage.rounds ?? []).flatMap((round) => round.matches)).filter((match) => match.bracketKind !== null);
  const byRound = (t, round, kind = "MAIN") =>
    bracketMatches(t).filter((match) => match.bracketRound === round && match.bracketKind === kind).sort((a, b) => a.bracketPosition - b.bracketPosition);

  const quarterFinals = byRound(tournament, 0);
  for (const [index, match] of quarterFinals.entries()) {
    await api("PUT", `/matches/${match.id}/schedule`, { scheduledPhaseId: qfPhases[index % 2].id, order: Math.floor(index / 2) + 1 }, adminToken);
  }
  for (const [index, match] of byRound(tournament, 1).entries()) {
    await api("PUT", `/matches/${match.id}/schedule`, { scheduledPhaseId: sfPhases[index].id, order: 1 }, adminToken);
  }
  await api("PUT", `/matches/${byRound(tournament, 2, "BRONZE")[0].id}/schedule`, { scheduledPhaseId: bronzePhase.id, order: 1 }, adminToken);
  await api("PUT", `/matches/${byRound(tournament, 2)[0].id}/schedule`, { scheduledPhaseId: finalPhase.id, order: 2 }, adminToken);

  // Fight the quarter-finals (one upset) and then the semi-finals; the app moves winners and losers on.
  const fight = async (match, aWins, winnerScore, loserScore) => {
    const scoreA = aWins ? winnerScore : loserScore;
    const scoreB = aWins ? loserScore : winnerScore;
    await api("POST", `/matches/${match.id}/complete`, {
      scoreA,
      scoreB,
      winnerEntryId: aWins ? match.entryAId : match.entryBId,
      exchanges: exchangesFor(scoreA, scoreB),
    }, adminToken);
  };
  const quarterResults = [[true, 7, 3], [false, 6, 5], [true, 8, 4], [true, 5, 4]];
  for (const [index, match] of quarterFinals.entries()) {
    await fight(match, ...quarterResults[index]);
  }
  ({ tournament } = await loadStage(eliminationStage.id));
  const semiResults = [[true, 6, 4], [false, 7, 6]];
  for (const [index, match] of byRound(tournament, 1).entries()) {
    await fight(match, ...semiResults[index]);
  }
  log("Feder Cup: bracket filled, quarter- and semi-finals fought; Final and Bronze final planned.");
  return tournamentId;
}

// ---------------------------------------------------------------------------------------------- 2. Autumn Longsword Open

async function ensureAccount(adminToken, fighter, clubs) {
  const users = await api("GET", "/users", undefined, adminToken);
  const found = (Array.isArray(users) ? users : users.users).find((user) => user.username === fighter.username);
  if (found) return { user: found, created: false };
  const result = await api("POST", "/auth/register", {
    username: fighter.username,
    name: fighter.name,
    password: PASSWORD,
    clubSlug: clubs.get(fighter.club)?.slug ?? "legacy-club",
  });
  return { user: result.user, created: true };
}

async function fillCompetition(adminToken, clubs) {
  const competitions = await api("GET", "/competitions/admin", undefined, adminToken);
  const competition = competitions.find((item) => item.name === "Autumn Longsword Open");
  if (!competition) throw new Error('Competition "Autumn Longsword Open" not found; reset the dev database first.');
  const competitionId = competition.id;

  const users = await api("GET", "/users", undefined, adminToken);
  const userList = Array.isArray(users) ? users : users.users;
  if (userList.some((user) => user.username === "eva")) {
    log("Account eva already exists; skipping the competition part.");
    // Find the bouts again for the summary: jeroen's Needs you and eva's To do list them.
    const needsYou = await api("GET", "/admin/needs-you", undefined, await login("jeroen"));
    const home = await api("GET", "/me/home", undefined, await login("eva"));
    const inCompetition = (list) => list.find((item) => item.competitionId === competitionId)?.boutId ?? "(not found)";
    return {
      competitionId,
      bouts: {
        objected: inCompetition(needsYou.objections),
        waiting: inCompetition(home.todo.toApprove),
        refereeWaiting: inCompetition(needsYou.awaitingReferee),
      },
    };
  }

  const jeroenToken = await login("jeroen");
  const jeroen = userList.find((user) => user.username === "jeroen");
  await api("PATCH", `/competitions/${competitionId}`, { objectionsEnabled: true, signupsNeedApproval: true }, jeroenToken);

  // Fighters sign up themselves; jeroen accepts all but sam.
  const people = {};
  const pendingParticipants = async () =>
    (await api("GET", `/competitions/${competitionId}/participants`, undefined, jeroenToken)).filter((item) => item.status === "PENDING");
  for (const fighter of [...COMPETITION_FIGHTERS, PENDING_FIGHTER]) {
    const { user } = await ensureAccount(adminToken, fighter, clubs);
    const token = await login(fighter.username);
    const signup = await api("POST", `/competitions/${competitionId}/signup`, {}, token);
    people[fighter.username] = { user, token };
    if (fighter !== PENDING_FIGHTER && signup.status === "PENDING") {
      const participant = (await pendingParticipants()).find((item) => item.userId === user.id);
      await api("POST", `/competitions/${competitionId}/participants/${participant.id}/decision`, { accept: true }, jeroenToken);
    }
  }

  // Bouts are recorded by the table (admin) with jeroen as referee.
  let minutesAgo = 150;
  const record = async (a, b, scoreA, scoreB, ring) => {
    minutesAgo -= 12;
    const winnerSide = scoreA === scoreB ? null : scoreA > scoreB ? "A" : "B";
    return api("POST", "/bouts", {
      fighterAUserId: people[a].user.id,
      fighterBUserId: people[b].user.id,
      refereeUserId: jeroen.id,
      ring,
      startedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
      startedInCompetitionId: competitionId,
      scoreA,
      scoreB,
      winnerSide,
      exchanges: boutExchanges(scoreA, scoreB),
    }, adminToken);
  };
  const refereeApproves = (bout, onSpot) =>
    api("POST", `/bouts/${bout.id}/referee-approval`, { fightersApprovedOnSpot: onSpot }, jeroenToken);

  // (d) Final bouts: approved by the referee with both fighters agreeing on the spot.
  for (const [a, b, scoreA, scoreB] of [
    ["eva", "lisa", 6, 3],
    ["tom", "noah", 4, 5],
    ["lisa", "noah", 5, 5],
    ["eva", "noah", 7, 2],
    ["tom", "lisa", 6, 4],
    ["noah", "lisa", 6, 2],
    ["lisa", "eva", 2, 6],
    ["noah", "tom", 3, 6],
  ]) {
    await refereeApproves(await record(a, b, scoreA, scoreB, "Ring 1"), { A: true, B: true });
  }

  // (a) eva vs tom: approved by the referee, then eva objects; the chat fills up.
  const objected = await record("eva", "tom", 4, 6, "Ring 2");
  await refereeApproves(objected, { A: false, B: false });
  await api("POST", `/bouts/${objected.id}/objection`, { reason: "The last exchange was an after-blow, not a clean hit." }, people.eva.token);
  for (const [author, body] of [
    ["eva", "Tom's last hit landed after mine; the referee called it clean. Can we look at the video?"],
    ["tom", "@eva I felt it as a clean hit, but fine by me to check the video."],
    ["jeroen", "I'll review the recording tonight and decide tomorrow morning."],
    ["eva", "Thanks, Jeroen!"],
  ]) {
    await api("POST", `/bouts/${objected.id}/chat`, { body }, author === "jeroen" ? jeroenToken : people[author].token);
  }

  // (b) eva vs tom again: approved by the referee, waiting for both fighters to check it.
  const waiting = await record("tom", "eva", 5, 3, "Ring 2");
  await refereeApproves(waiting, { A: false, B: false });

  // (c) lisa vs noah: scored, waiting for the referee.
  const refereeWaiting = await record("lisa", "noah", 3, 2, "Ring 1");

  log("Autumn Longsword Open: participants and bouts added.");
  return { competitionId, bouts: { objected: objected.id, waiting: waiting.id, refereeWaiting: refereeWaiting.id } };
}

// ---------------------------------------------------------------------------------------------- main

const adminToken = await login("admin");
const events = await api("GET", "/events");
const eventSummary = events.find((event) => event.eventName === "HEMA Championship 2026");
if (!eventSummary) throw new Error('Event "HEMA Championship 2026" not found; reset the dev database first.');
const event = await api("GET", `/events/${eventSummary.id}`);

const clubs = await ensureClubs(adminToken);
const tournamentId = await createFederCup(adminToken, event, clubs);
const { competitionId, bouts } = await fillCompetition(adminToken, clubs);

log("");
log("Summary");
log(`  Feder Cup:            /event-admin/events/${event.id}/tournaments/${tournamentId}`);
log(`  Competition id:       ${competitionId}`);
log(`  Objected bout:        ${bouts.objected}`);
log(`  Waiting for fighters: ${bouts.waiting}`);
log(`  Waiting for referee:  ${bouts.refereeWaiting}`);
