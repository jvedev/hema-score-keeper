#!/usr/bin/env node
// Takes the manual's screenshots of an elimination day: the bracket, the finals, the final ranking, the public page,
// the director panel, and the hall screen and OBS overlay during the semi-finals, bronze match and final.
//
//   node docs/manual/demo-event-day.mjs            first: makes the seeded Event a live event day
//   node docs/manual/screenshots-event-day.mjs     then this one, and   node docs/manual/build.mjs
//
// It plays the rest of the day with fixed scores through the HTTP API and makes the Event public, so it runs once per
// seeded database; use a copy of the dev database to keep your own. Other addresses than the dev stack's: API_URL,
// PARTICIPANT_URL, EVENT_ADMIN_URL and DISPLAY_URL. Screenshots go to docs/manual/site/screenshots/.
import { chromium } from "playwright";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "site", "screenshots");
const API = `${process.env.API_URL ?? "http://localhost:3001"}/api/v1`;
const PARTICIPANT = process.env.PARTICIPANT_URL ?? "http://localhost:5173/hema-score-keeper/competition";
const EVENT_ADMIN = process.env.EVENT_ADMIN_URL ?? "http://localhost:5182/event-admin";
const DISPLAY = process.env.DISPLAY_URL ?? "http://localhost:5183/display";
const PASSWORD = "zwaard";
const DEVICE = "manual-screenshots";
const PHONE = { width: 390, height: 780 };
const WIDE = { width: 1280, height: 720 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let token = null;
async function api(method, url, body, headers = {}) {
  const response = await fetch(API + url, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${url} -> ${response.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

token = (await api("POST", "/auth/login", { username: "admin", password: PASSWORD })).accessToken;
const events = await api("GET", "/events");
const eventId = (events.events ?? events).find((event) => event.eventName === "HEMA Championship 2026").id;
const event = await api("GET", `/events/${eventId}`);
const results = async (name) => (await api("GET", `/events/${eventId}/day/results`)).tournaments.find((tournament) => tournament.name === name);
const LONGSWORD = "Open Steel Longsword";
const BUCKLER = "Sword and Buckler";

// ---------------------------------------------------------------------------------------------- playing the day

const rings = (await api("GET", `/events/${eventId}/rings`)).rings;
const ringOf = (arena) => rings.find((ring) => ring.arena.name === arena);
const post = (ring, url, body = {}) => api("POST", url, body, { "x-ring-token": ring.keeperToken, "x-device-id": DEVICE });
const boutsOf = async (ring) => (await api("GET", `/live-rings/${ring.id}/bouts`)).bouts;

/** Starts the match at its ring and scores `hits` ([left, right] points); the caller finishes it. */
async function startMatch(ring, matchId, hits) {
  const bout = (await boutsOf(ring)).find((candidate) => candidate.sourceMatchId === matchId);
  if (!bout) throw new Error(`Match ${matchId} is not on ${ring.arena.name}.`);
  await post(ring, `/live-bouts/${bout.id}/start`);
  await post(ring, `/live-bouts/${bout.id}/clock`, { seconds: 47, running: true });
  for (const [index, [leftPoints, rightPoints]] of hits.entries()) {
    await post(ring, `/live-bouts/${bout.id}/exchanges`, { clientExchangeId: `shots-${bout.id}-${index}`, kind: "EXCHANGE", leftPoints, rightPoints });
  }
  return bout;
}

const POOL_HITS = [[[3, 0], [2, 0], [0, 1]], [[0, 3], [1, 0]], [[2, 0], [0, 1], [3, 0]], [[1, 0], [0, 3], [0, 2]], [[3, 0], [0, 2]], [[0, 2], [0, 1]]];

async function playPools(name) {
  for (const ring of rings) {
    await post(ring, `/live-rings/by-token/${ring.keeperToken}/claim`, { deviceId: DEVICE, confirm: true });
    for (const bout of (await boutsOf(ring)).filter((candidate) => candidate.status === "RUNNING")) await post(ring, `/live-bouts/${bout.id}/finish`);
  }
  let index = 0;
  for (const pool of (await results(name)).pools) {
    for (const match of pool.matches.filter((candidate) => candidate.status === "UPCOMING")) {
      const bout = await startMatch(ringOf(pool.arena), match.id, POOL_HITS[index++ % POOL_HITS.length]);
      await post(ringOf(pool.arena), `/live-bouts/${bout.id}/finish`);
    }
  }
}

const stageId = (name, type) => event.tournaments.find((tournament) => tournament.name === name).stages.find((stage) => stage.type === type).id;
const bracketMatches = async (name) => (await results(name)).bracket.flatMap((stage) => stage.rounds.flatMap((round) => round.matches.map((match) => ({ ...match, round: round.round }))));

/** The small tournament's bracket has no arena: its results are entered by hand. */
async function playByHand(name) {
  for (let match; (match = (await bracketMatches(name)).find((candidate) => candidate.fighterA && candidate.fighterB && candidate.status === "UPCOMING"));) {
    await api("POST", `/matches/${match.id}/complete`, { winnerEntryId: match.fighterA.entryId, scoreA: 5, scoreB: 3, exchanges: [{ scoreA: 5, scoreB: 3, details: null }] });
  }
}

async function screenLink(name, kind, arenaId) {
  const existing = (await api("GET", `/events/${eventId}/displays`)).screens?.find((screen) => screen.name === name);
  return `${DISPLAY}/${(existing ?? (await api("POST", `/events/${eventId}/display-screens`, { name, kind, arenaId }))).token}`;
}

// ---------------------------------------------------------------------------------------------- pictures

const browser = await chromium.launch();
const taken = [];
async function shot(page, name, options = {}) {
  await page.waitForTimeout(options.wait ?? 600);
  const target = options.element ? page.locator(options.element).first() : page;
  await target.screenshot({ path: path.join(OUT, `${name}.png`), ...(options.element ? {} : { fullPage: options.fullPage ?? false }) });
  taken.push(name);
  console.log(`  ${name}.png`);
}
async function context(viewport) {
  const created = await browser.newContext({ viewport, deviceScaleFactor: viewport.width < 600 ? 2 : 1.5, locale: "en-GB", colorScheme: "dark" });
  created.setDefaultTimeout(10_000);
  return created;
}
async function signIn(page, username) {
  await page.locator('input[type="password"]').first().waitFor();
  await page.locator('input:not([type="password"]):not([type="hidden"]):not([type="checkbox"]):visible').first().fill(username);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.locator('input[type="password"]').first().press("Enter");
  await page.locator('input[type="password"]').first().waitFor({ state: "detached" });
}

try {
  await api("PATCH", `/events/${eventId}`, { isPublic: true });
  // The demo's second tournament has stages without a name.
  for (const [type, name] of [["POOL", "Pools"], ["ELIMINATION", "Elimination"], ["BRONZE_FINAL", "Bronze final"], ["FINAL", "Final"]]) {
    await api("PATCH", `/stages/${stageId(BUCKLER, type)}`, { name });
  }
  const arenaA = ringOf("Arena A").arena.id;
  const links = { hall: await screenLink("Hall ring A", "HALL", arenaA), overlay: await screenLink("OBS ring A", "OVERLAY", arenaA) };
  await playPools(LONGSWORD);
  await playPools(BUCKLER);
  for (const name of [LONGSWORD, BUCKLER]) {
    if (!(await bracketMatches(name)).some((match) => match.fighterA)) await api("POST", `/stages/${stageId(name, "ELIMINATION")}/bracket`);
  }
  await playByHand(BUCKLER);

  const wide = await context(WIDE);
  const hall = await wide.newPage();
  const overlay = await wide.newPage();
  await hall.goto(links.hall);
  await overlay.goto(links.overlay);
  // The overlay is transparent: a plain gradient stands in for the camera picture.
  await overlay.addStyleTag({ content: "html { background: linear-gradient(#566778, #335542) !important; }" });
  const phone = await context(PHONE);
  const app = await phone.newPage();
  await app.goto(`${PARTICIPANT}/`);
  await signIn(app, "admin");
  const tournamentId = (await results(LONGSWORD)).id;

  const ring = ringOf("Arena A");
  const ofRound = async (round, bronze = false) => (await bracketMatches(LONGSWORD)).filter((match) => match.round === round && (match.kind === "BRONZE") === bronze);
  console.log("semi-finals");
  // The last pool match's result stays up for about 15 seconds.
  await hall.waitForTimeout(2500);
  for (const screen of [hall, overlay]) await screen.getByText("Result", { exact: true }).first().waitFor({ state: "hidden", timeout: 25_000 });
  await shot(hall, "display-elimination-hall-oncall");
  await shot(overlay, "display-elimination-overlay-next");
  const [first, second] = await ofRound(0);
  let bout = await startMatch(ring, first.id, [[2, 0], [0, 1]]);
  await shot(hall, "display-elimination-hall", { wait: 2000 });
  await shot(overlay, "display-elimination-overlay");
  await app.goto(`${PARTICIPANT}/events/${eventId}/screens`);
  // Taller than a phone, so both screens fit above the tabs at the bottom.
  await app.setViewportSize({ width: PHONE.width, height: 900 });
  await shot(app, "pa-day-screens", { wait: 1500 });
  await app.setViewportSize(PHONE);
  await post(ring, `/live-bouts/${bout.id}/timeout`, { active: true });
  await shot(overlay, "display-elimination-overlay-overview", { wait: 7000 });
  await post(ring, `/live-bouts/${bout.id}/finish`);
  bout = await startMatch(ring, second.id, [[0, 3], [1, 0]]);
  await post(ring, `/live-bouts/${bout.id}/finish`);

  console.log("bronze match and final");
  const [bronze] = await ofRound(1, true);
  bout = await startMatch(ring, bronze.id, [[1, 0], [3, 0]]);
  await shot(hall, "display-bronze-hall", { wait: 2000 });
  await shot(overlay, "display-bronze-overlay");
  await post(ring, `/live-bouts/${bout.id}/finish`);
  const [final] = await ofRound(1);
  bout = await startMatch(ring, final.id, [[2, 0], [0, 1], [1, 0]]);
  await shot(hall, "display-final-hall", { wait: 2000 });
  await shot(overlay, "display-final-overlay");
  const visitor = await (await context(PHONE)).newPage();
  await visitor.goto(`${PARTICIPANT}/e/${eventId}`);
  await shot(visitor, "pa-public-live", { wait: 1500 });
  await post(ring, `/live-bouts/${bout.id}/timeout`, { active: true });
  await shot(overlay, "display-final-overlay-overview", { wait: 7000 });
  await post(ring, `/live-bouts/${bout.id}/timeout`, { active: false });
  await post(ring, `/live-bouts/${bout.id}/finish`);
  await shot(overlay, "display-final-overlay-result", { wait: 1200 });

  console.log("results");
  await app.goto(`${PARTICIPANT}/events/${eventId}/brackets/${tournamentId}`);
  await shot(app, "pa-day-bracket", { wait: 1500 });
  await app.goto(`${PARTICIPANT}/events/${eventId}/results`);
  await shot(app, "pa-day-results", { wait: 1500 });
  const laptop = await context({ width: 1280, height: 800 });
  const page = await laptop.newPage();
  await page.goto(`${PARTICIPANT}/e/${eventId}`);
  await page.locator(".tournament-results").first().waitFor();
  await shot(page, "pa-public-results", { element: ".tournament-results" });
  await page.goto(`${EVENT_ADMIN}/events`);
  await signIn(page, "admin");
  // Not the Longsword bracket: Event-admin shows the user name of a fighter with an account ("iris") instead of their name.
  for (const [tournament, stage, name] of [[BUCKLER, "Final", "ea-final-stage"]]) {
    await page.goto(`${EVENT_ADMIN}/events/${eventId}/tournaments/${event.tournaments.find((candidate) => candidate.name === tournament).id}`);
    await page.getByRole("button", { name: "Stages", exact: true }).or(page.getByRole("tab", { name: "Stages" })).first().click();
    await page.locator(".stage-path-item").filter({ has: page.getByText(stage, { exact: true }) }).last().click();
    await shot(page, name, { wait: 1500, fullPage: true });
  }
} finally {
  await browser.close();
}
console.log(`${taken.length} screenshots in ${OUT}`);
