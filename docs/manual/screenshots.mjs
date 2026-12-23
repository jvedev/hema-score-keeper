#!/usr/bin/env node
// Retakes the manual's screenshots from the running dev stack with seed data.
//
//   node .claude/skills/dev-services/scripts/manage.mjs stop backend
//   npm run backend:db:reset
//   node .claude/skills/dev-services/scripts/manage.mjs start
//   node docs/manual/screenshots.mjs [name-filter]   then   node docs/manual/build.mjs
//
// Uses Playwright from the repo's node_modules (already a dev dependency) and its bundled Chromium.
// Screenshots go to docs/manual/site/screenshots/. Some shots change data (they add screens, start
// and score a bout, sign up fighters), so run it on a freshly reset dev database. With TEXT=1 the
// visible page text of each shot is written next to it as .txt (handy when writing topics; not committed).
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "site", "screenshots");
mkdirSync(OUT, { recursive: true });
const filter = process.argv[2];
const URL = {
  eventAdmin: "http://localhost:5182/event-admin",
  scoreKeeper: "http://localhost:5180/score-keeper",
  display: "http://localhost:5183/display",
  compAdmin: "http://localhost:5181/competition-admin",
  participant: "http://localhost:5173/hema-score-keeper/competition",
  api: "http://localhost:3001",
};
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 780 };
const PASSWORD = "zwaard";

const browser = await chromium.launch();
const done = [];

async function context(viewport = DESKTOP) {
  return browser.newContext({ viewport, deviceScaleFactor: viewport.width < 600 ? 2 : 1.5, locale: "en-GB", colorScheme: "dark" });
}

async function shot(page, name, options = {}) {
  if (filter && !name.includes(filter)) return;
  await page.waitForTimeout(options.wait ?? 600);
  const file = path.join(OUT, `${name}.png`);
  if (options.element) await page.locator(options.element).first().screenshot({ path: file });
  else await page.screenshot({ path: file, fullPage: options.fullPage ?? false });
  if (process.env.TEXT) writeFileSync(path.join(OUT, `${name}.txt`), await deepText(page));
  done.push(name);
  console.log(`  ${name}.png`);
}

/** Visible text including the apps' shadow DOM (web components), plus button and field labels. */
function deepText(page) {
  return page.evaluate(() => {
    const out = [];
    const walk = (root) => {
      for (const node of root.childNodes) {
        if (node.nodeType === 3) { const t = node.textContent.trim(); if (t) out.push(t); continue; }
        if (node.nodeType !== 1) continue;
        const el = node;
        if (["SCRIPT", "STYLE", "TEMPLATE"].includes(el.tagName) || (el.checkVisibility && !el.checkVisibility())) continue;
        if (el.tagName === "BUTTON") out.push("[button]");
        if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") out.push(`[${el.type || "field"}: ${el.getAttribute("aria-label") || el.placeholder || el.name || ""}${el.value ? ` = ${el.value}` : ""}]`);
        if (el.shadowRoot) walk(el.shadowRoot);
        walk(el);
      }
    };
    walk(document.body);
    return out.join("\n");
  });
}

/** Signs in on whatever sign-in form the app shows (all apps use username + password). */
async function signIn(page, username, beforeShot) {
  const password = page.locator('input[type="password"]:visible').first();
  if (!(await password.waitFor({ timeout: 6000 }).then(() => true, () => false))) return;
  if (beforeShot) await shot(page, beforeShot);
  await page.locator('input:not([type="password"]):not([type="hidden"]):not([type="checkbox"]):visible').first().fill(username);
  await password.fill(PASSWORD);
  await password.press("Enter");
  await page.waitForLoadState("networkidle");
}

async function apiLogin(username) {
  const res = await fetch(`${URL.api}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, password: PASSWORD }) });
  if (!res.ok) throw new Error(`login ${username}: ${res.status}`);
  return res.json();
}

// ---------------- Event-admin ----------------
async function eventAdmin() {
  const ctx = await context();
  const page = await ctx.newPage();
  await page.goto(`${URL.eventAdmin}/events`);
  await signIn(page, "admin");
  await page.goto(`${URL.eventAdmin}/events`);
  await page.getByText("HEMA Championship 2026").first().waitFor();
  await shot(page, "ea-events");
  await page.getByText("HEMA Championship 2026").first().click();
  await page.waitForLoadState("networkidle");
  const eventUrl = page.url();
  await shot(page, "ea-event-overview");
  await shot(page, "ea-event-arenas", { element: ".event-arenas" });
  await shot(page, "ea-event-colors", { element: ".event-colors" });
  await page.goto(`${eventUrl}/planning`);
  await page.waitForLoadState("networkidle");
  await shot(page, "ea-planning", { fullPage: true });
  await page.goto(`${eventUrl}/rulesets`);
  await page.waitForLoadState("networkidle");
  await shot(page, "ea-rulesets", { fullPage: true });
  await page.goto(`${eventUrl}/displays`);
  await page.waitForLoadState("networkidle");
  await shot(page, "ea-displays-empty");
  await page.goto(eventUrl);
  await page.getByText("Open Steel Longsword").first().click();
  await page.waitForLoadState("networkidle");
  const tournamentUrl = page.url();
  await shot(page, "ea-tournament-overview");
  for (const tab of ["Participants", "Stages", "Officials", "Access", "Live results"]) {
    await page.getByRole("tab", { name: tab }).or(page.getByRole("button", { name: tab, exact: true })).first().click();
    await page.waitForLoadState("networkidle");
    await shot(page, `ea-tournament-${tab.toLowerCase().replace(/ /g, "-")}`, { fullPage: true });
  }
  await ctx.close();
  return { eventUrl, tournamentUrl };
}

async function eventUrls(page) {
  await page.goto(`${URL.eventAdmin}/events`);
  await signIn(page, "admin");
  await page.goto(`${URL.eventAdmin}/events`);
  await page.getByText("HEMA Championship 2026").first().click();
  await page.waitForLoadState("networkidle");
  const eventUrl = page.url();
  await page.getByText("Open Steel Longsword").first().click();
  await page.waitForLoadState("networkidle");
  return { eventUrl, tournamentUrl: page.url() };
}

/** A made-up club logo, rendered to a PNG so it can be uploaded. */
async function makeLogo() {
  const file = path.join(OUT, "..", "..", "example-logo.png");
  const ctx = await browser.newContext({ viewport: { width: 400, height: 400 } });
  const page = await ctx.newPage();
  await page.setContent(`<body style="margin:0;background:transparent"><svg width="400" height="400" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#8a1c1c"/><path d="M50 12 L54 70 L50 78 L46 70 Z" fill="#f2e6c9"/><rect x="34" y="68" width="32" height="5" rx="2" fill="#f2e6c9"/><text x="50" y="92" font-size="10" text-anchor="middle" fill="#f2e6c9" font-family="Georgia">HEMA</text></svg></body>`);
  await page.locator("svg").screenshot({ path: file, omitBackground: true });
  await ctx.close();
  return file;
}

// ---------------- Displays ----------------
async function displays() {
  const ctx = await context();
  const page = await ctx.newPage();
  const { eventUrl } = await eventUrls(page);
  await page.goto(`${eventUrl}/displays`);
  await page.waitForLoadState("networkidle");
  const add = async (name, kind, ring) => {
    if (await page.getByText(name, { exact: true }).count()) return; // re-run: keep the existing screen
    await page.getByPlaceholder("Ring 1 scoreboard").fill(name);
    await page.getByLabel("Kind").selectOption({ label: kind });
    await page.getByLabel("Ring").selectOption({ label: ring });
    await page.getByRole("button", { name: "Add screen" }).click();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(400);
  };
  await add("Ring B scoreboard", "Hall", "Arena B (Pool 2)");
  await add("Hall main screen", "Hall", "Free (label only)");
  await add("OBS ring B", "Overlay", "Arena B (Pool 2)");
  if (!(await page.getByText("example-logo.png").count())) await page.locator('input[type="file"]').setInputFiles(await makeLogo());
  await page.waitForLoadState("networkidle");
  await shot(page, "ea-displays", { fullPage: true });
  await ctx.close();
}

/** The table (keeper) link of a ring, read from the tournament's Live results tab. */
async function ringLinks(ringIndex = 1, roundSeconds, format = {}, options = {}) {
  const ctx = await context();
  const page = await ctx.newPage();
  const urls = await eventUrls(page);
  await page.getByRole("button", { name: "Live results", exact: true }).first().click();
  await page.waitForLoadState("networkidle");
  const activate = page.getByRole("button", { name: "Activate live tournament" });
  // The activate button is always there (it reads "Live active" once live); the ring links appear only when live.
  await page.locator('a:has-text("Table keeper link")').first().waitFor({ timeout: 6000 }).catch(() => {});
  if (!(await page.locator('a:has-text("Table keeper link")').count())) {
    page.on("dialog", (d) => d.accept());
    await activate.click();
    await page.getByRole("button", { name: /^(Confirm|Activate|Yes)/ }).first().click({ timeout: 2000 }).catch(() => {});
    await page.waitForLoadState("networkidle");
    await page.locator('a:has-text("Table keeper link")').first().waitFor({ timeout: 10000 });
  }
  if (roundSeconds) {
    // Set the round time (and any format options) in the Ring rules form on the Live results tab.
    const form = page.locator("form.live-ring-rules");
    await form.waitFor({ timeout: 6000 });
    await form.locator("[name=maxDurationSeconds]").fill(String(roundSeconds));
    if (format.extensions !== undefined) await form.locator("[name=extensions]").fill(String(format.extensions));
    if (format.suddenDeath !== undefined) await form.locator("[name=suddenDeath]").setChecked(format.suddenDeath);
    await form.getByRole("button", { name: "Save rules" }).click();
    await form.getByText("Rules saved.").waitFor({ timeout: 5000 });
    if (options.shot) await shot(page, "ea-ring-rules", { element: "form.live-ring-rules" });
  }
  const keeper = await page.locator('a:has-text("Table keeper link")').nth(ringIndex).getAttribute("href");
  const scoreboard = await page.locator('a:has-text("Scoreboard link")').nth(ringIndex).getAttribute("href");
  await ctx.close();
  return { ...urls, keeper, scoreboard };
}

// ---------------- Score-keeper ----------------
async function scoreKeeper() {
  const { keeper } = await ringLinks(1);
  const ctx = await context(PHONE);
  const page = await ctx.newPage();
  page.on("dialog", (d) => d.accept());
  await page.goto(`${URL.scoreKeeper}/ring/${keeper}`);
  await signIn(page, "admin", "sk-ring-signin");
  await page.waitForTimeout(1000);
  const take = page.getByRole("button", { name: "Take this ring" });
  if (await take.count()) {
    await shot(page, "sk-ring-kept-by-other", { fullPage: true });
    await take.click();
    await page.waitForTimeout(1000);
  }
  await shot(page, "sk-ring", { fullPage: true });
  await page.locator("li.ring-bout-pending button[data-action=open]").first().click();
  await page.waitForTimeout(1200);
  await shot(page, "sk-bout");
  await ctx.close();
}

async function api(pathname, token, init = {}) {
  const res = await fetch(`${URL.api}${pathname}`, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
  if (!res.ok) throw new Error(`${pathname}: ${res.status}`);
  return res.json();
}

/** Screen links by screen name (the screens are made by the `displays` step). */
async function screenLinks() {
  const { accessToken } = await apiLogin("admin");
  const events = await api("/api/v1/events", accessToken);
  const list = events.events ?? events;
  const event = list.find((e) => Object.values(e).includes("HEMA Championship 2026")) ?? list[0];
  const { screens } = await api(`/api/v1/events/${event.id}/displays`, accessToken);
  return Object.fromEntries(screens.map((s) => [s.name, `${URL.display}/${s.token}`]));
}

// ---------------- A live bout: score-keeper + hall screen + OBS overlay ----------------
async function liveBout() {
  const links = await screenLinks();
  const { keeper } = await ringLinks(1, 15, {}, { shot: true });
  const hallCtx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, locale: "en-GB" });
  const hall = await hallCtx.newPage();
  const overlay = await hallCtx.newPage();
  await hall.goto(links["Ring B scoreboard"]);
  await overlay.goto(links["OBS ring B"]);
  await hall.waitForTimeout(2500);
  await shot(hall, "display-hall-oncall");
  const free = await hallCtx.newPage();
  await free.goto(links["Hall main screen"]);
  await free.waitForTimeout(2500);
  await shot(free, "display-hall-free");
  await free.close();

  const ctx = await context(PHONE);
  const sk = await ctx.newPage();
  sk.on("dialog", (d) => d.accept());
  await sk.goto(`${URL.scoreKeeper}/ring/${keeper}`);
  await signIn(sk, "admin");
  await sk.waitForTimeout(1000);
  const take = sk.getByRole("button", { name: "Take this ring" });
  if (await take.count()) { await shot(sk, "sk-ring-kept-by-other", { fullPage: true }); await take.click(); await sk.waitForTimeout(1000); }
  // Earlier runs may have left bouts running on this ring: finish them first.
  for (let i = 0; i < 6 && (await sk.locator("li.ring-bout-running button[data-action=open]").count()); i++) {
    await sk.locator("li.ring-bout-running button[data-action=open]").first().click();
    await sk.waitForTimeout(800);
    await sk.getByRole("button", { name: "End match", exact: true }).click();
    await sk.waitForTimeout(800);
    const back = sk.getByRole("button", { name: "Back to ring" });
    if (await back.isVisible()) await back.click();
    await sk.waitForTimeout(800);
  }
  await sk.locator("li.ring-bout-pending button[data-action=open]").first().click();
  await sk.waitForTimeout(1000);
  await sk.getByRole("button", { name: "Start", exact: true }).click();
  await shot(sk, "sk-bout-running", { wait: 800 });
  // A hit for the left fighter.
  await sk.getByRole("button", { name: "Hit", exact: true }).click();
  await shot(sk, "sk-hit-dialog", { wait: 300 });
  await sk.locator(".score-options[data-fighter=a] button", { hasText: "2" }).click().catch(() => sk.getByRole("button", { name: "2", exact: true }).first().click());
  await shot(sk, "sk-hit-dialog-chosen", { wait: 300 });
  await sk.locator(".outcomes button.hit").click();
  await sk.waitForTimeout(1200);
  await shot(hall, "display-hall-running", { wait: 200 });
  await shot(overlay, "display-overlay", { wait: 200 });
  // A warning for the right fighter.
  await sk.getByRole("button", { name: "Warning", exact: true }).click();
  await shot(sk, "sk-warning-fighter", { wait: 300 });
  await sk.locator("button.fighter-b").click();
  await shot(sk, "sk-warning-penalty", { wait: 300 });
  await sk.locator("button.penalty-option").first().click();
  await sk.locator("button.deduction-option").first().click();
  await shot(sk, "sk-warning-confirm", { wait: 300 });
  await sk.getByRole("button", { name: "Register warning" }).click();
  await sk.getByRole("button", { name: "Confirm warning?" }).click().catch(() => {});
  await sk.waitForTimeout(800);
  // Timeout: the hall screen says "Timeout" at once, and switches to the timeout content after 5 s.
  await sk.getByRole("button", { name: "Timeout", exact: true }).click();
  await shot(sk, "sk-timeout", { wait: 500 });
  await shot(hall, "display-hall-timeout", { wait: 800 });
  await sk.getByRole("button", { name: "Continue", exact: true }).click();
  await sk.waitForTimeout(16000); // the 15-second round runs out
  await shot(sk, "sk-time-up");
  await shot(hall, "display-hall-time-up", { wait: 200 });
  await sk.getByRole("button", { name: "End match", exact: true }).click();
  await shot(sk, "sk-end-match", { wait: 800 });
  await ctx.close();
  await hallCtx.close();
}

/** Competition admin: go to the Competitions list (the app opens on Needs you when something waits) and open one. */
async function openCompetition(page, name = "Autumn Longsword Open") {
  await page.getByRole("link", { name: "Competitions", exact: true }).or(page.getByRole("button", { name: "Competitions", exact: true })).first().click();
  await page.waitForTimeout(800);
  await page.getByRole("button", { name }).or(page.getByRole("link", { name })).first().click();
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
}

// ---------------- Competition admin ----------------
async function compAdmin() {
  const ctx = await context();
  const page = await ctx.newPage();
  page.on("dialog", (d) => d.accept());
  await page.goto(`${URL.compAdmin}/`);
  await signIn(page, "jeroen", "ca-signin");
  await page.waitForTimeout(800);
  await page.getByRole("link", { name: "Competitions", exact: true }).or(page.getByRole("button", { name: "Competitions", exact: true })).first().click();
  await shot(page, "ca-home", { fullPage: true, wait: 900 });
  await openCompetition(page);
  await shot(page, "ca-participants", { fullPage: true });
  for (const tab of ["Settings", "Board"]) {
    const link = page.getByRole("link", { name: tab, exact: true }).or(page.getByRole("button", { name: tab, exact: true })).or(page.getByRole("tab", { name: tab, exact: true }));
    if (await link.count()) {
      await link.first().click();
      await page.waitForLoadState("networkidle");
      await shot(page, `ca-${tab.toLowerCase()}`, { fullPage: true });
    }
  }
  await ctx.close();
}

// ---------------- Participant app (phone) ----------------
async function participant() {
  const ctx = await context(PHONE);
  const page = await ctx.newPage();
  page.on("dialog", (d) => d.accept());
  await page.goto(`${URL.participant}/`);
  await page.waitForTimeout(1500);
  await shot(page, "pa-signin");
  // Create the fighter account "anna" (or sign in when an earlier run made it).
  await page.getByText("No account yet? Create one").click();
  await page.waitForTimeout(400);
  await page.getByLabel("Name", { exact: true }).filter({ visible: true }).fill("Anna Visser");
  await page.getByLabel("Username").filter({ visible: true }).fill("anna");
  await page.getByLabel("Password").filter({ visible: true }).fill(PASSWORD);
  const club = page.getByLabel("Club").filter({ visible: true });
  if (await club.count()) await club.selectOption({ index: 1 }).catch(() => {});
  await shot(page, "pa-signup", { wait: 200 });
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForTimeout(1500);
  if (await page.locator('input[type="password"]:visible').count()) {
    await page.getByText("Already have an account? Sign in").click().catch(() => {});
    await signIn(page, "anna");
  }
  await shot(page, "pa-home", { wait: 1000 });

  // The organiser makes an invite link; Eva opens it and joins.
  const admin = await (await context()).newPage();
  admin.on("dialog", (d) => d.accept());
  await admin.goto(`${URL.compAdmin}/`);
  await signIn(admin, "jeroen");
  await openCompetition(admin);
  await admin.getByRole("link", { name: "Settings", exact: true }).or(admin.getByRole("button", { name: "Settings", exact: true })).first().click();
  await admin.waitForLoadState("networkidle");
  const make = admin.getByRole("button", { name: "Make an invite link" });
  await admin.getByText("Invite link", { exact: true }).first().waitFor();
  if (await make.count()) { await make.click(); await admin.getByRole("button", { name: "Copy link" }).waitFor({ timeout: 5000 }).catch(() => {}); }
  const invite = await admin.locator("input").evaluateAll((els) => els.map((e) => e.value).find((v) => /^https?:/.test(v)));
  await shot(admin, "ca-invite", { element: 'section:has-text("Invite link"), fieldset:has-text("Invite link")' }).catch(() => shot(admin, "ca-invite"));
  await page.goto(invite);
  await page.waitForTimeout(1200);
  await shot(page, "pa-invite");
  const join = page.getByRole("button", { name: "Join", exact: true });
  if (await join.count()) { await join.click(); await page.waitForTimeout(1200); await shot(page, "pa-joined"); }

  // The organiser accepts the sign-up on Needs you and posts on the board.
  await admin.goto(`${URL.compAdmin}/`);
  await admin.getByRole("link", { name: "Needs you" }).or(admin.getByRole("button", { name: "Needs you" })).first().click().catch(() => {});
  await admin.waitForTimeout(1000);
  await shot(admin, "ca-needs-you", { fullPage: true });
  const accept = admin.getByRole("button", { name: "Accept", exact: true });
  if (await accept.count()) { await accept.first().click(); await admin.waitForTimeout(800); }
  await admin.goto(`${URL.compAdmin}/`);
  await openCompetition(admin);
  await admin.getByRole("link", { name: "Board", exact: true }).or(admin.getByRole("button", { name: "Board", exact: true })).first().click();
  await admin.waitForLoadState("networkidle");
  if (!(await admin.getByText("Pools start at 10:00").count())) {
    await admin.getByPlaceholder("Write a post for the board").fill("Pools start at 10:00 in hall 2. Bring your own mask and gloves.");
    await admin.getByRole("button", { name: "Post", exact: true }).click();
    await admin.waitForTimeout(800);
    await admin.getByPlaceholder("Write a post for the board").fill("Welcome to the Autumn Longsword Open! Results count for the season ranking.");
    await admin.getByLabel("Public").check().catch(() => {});
    await admin.getByRole("button", { name: "Post", exact: true }).click();
    await admin.waitForTimeout(800);
    await admin.getByRole("button", { name: "Pin", exact: true }).last().click();
    await admin.waitForTimeout(800);
  }
  await shot(admin, "ca-board", { fullPage: true });
  await admin.context().close();

  // Eva's view: competition page with board, and her profile.
  await page.goto(`${URL.participant}/`);
  await page.waitForTimeout(1200);
  await shot(page, "pa-home-joined", { fullPage: true });
  await page.getByText("Autumn Longsword Open").first().click().catch(() => {});
  await page.waitForTimeout(1200);
  await shot(page, "pa-competition", { fullPage: true });
  await page.getByRole("link", { name: "Profile" }).or(page.getByRole("button", { name: "Profile" })).first().click().catch(() => {});
  await page.waitForTimeout(1000);
  await shot(page, "pa-profile", { fullPage: true });
  await ctx.close();
}

// ---------------- Feder Cup (made by demo-data.mjs): finished pools and the elimination bracket ----------------
async function federCup() {
  const ctx = await context();
  const page = await ctx.newPage();
  page.on("dialog", (d) => d.accept());
  await page.goto(`${URL.eventAdmin}/events`);
  await signIn(page, "admin");
  await page.goto(`${URL.eventAdmin}/events`);
  await page.getByText("HEMA Championship 2026").first().click();
  await page.waitForLoadState("networkidle");
  const eventUrl = page.url();
  await shot(page, "ea-event-overview");
  await page.getByText("Feder Cup").first().click();
  await page.waitForLoadState("networkidle");
  await shot(page, "ea-feder-overview");
  await page.getByRole("button", { name: "Stages", exact: true }).first().click();
  await page.waitForLoadState("networkidle");
  await shot(page, "ea-feder-pools", { fullPage: true });
  for (const name of ["Elimination", "Final", "Bronze final"]) {
    const item = page.locator(".stage-path-item").filter({ has: page.getByText(name, { exact: true }) }).first();
    if (!(await item.count())) continue;
    await item.click();
    await page.waitForLoadState("networkidle");
    await shot(page, `ea-feder-${name.toLowerCase().replace(/ /g, "-")}`, { fullPage: true });
  }
  await page.goto(`${eventUrl}/planning`);
  await page.waitForLoadState("networkidle");
  await shot(page, "ea-planning", { fullPage: true });
  // Ruleset editor and the Event's arenas and colours.
  await page.goto(`${eventUrl}/rulesets`);
  await page.waitForLoadState("networkidle");
  await page.locator('button[data-action="edit-ruleset"]').first().click().catch(() => {});
  await page.locator(".ruleset-modal-card").first().waitFor({ timeout: 5000 }).catch(() => {});
  await shot(page, "ea-ruleset-edit", { wait: 800 });
  await ctx.close();
}

// ---------------- Score-keeper: start screen, competition bout and the approval screen ----------------
async function competitionBout() {
  const ctx = await context(PHONE);
  const page = await ctx.newPage();
  page.on("dialog", (d) => d.accept());
  await page.goto(`${URL.scoreKeeper}/`);
  await page.waitForTimeout(1200);
  await shot(page, "sk-start");
  await page.getByRole("button", { name: "Competition bout" }).click();
  await signIn(page, "jeroen");
  await page.waitForTimeout(2000);
  const pick = async (label, option) => {
    const select = page.locator({ Competition: "select.competition", "Fighter A": "select.fighter-a", "Fighter B": "select.fighter-b" }[label]).first();
    await select.selectOption({ label: option }).catch(async () => {
      const options = await select.locator("option").allTextContents();
      const match = options.find((o) => o.includes(option));
      if (match) await select.selectOption({ label: match });
    });
    await page.waitForTimeout(400);
  };
  await pick("Competition", "Autumn Longsword Open");
  await pick("Fighter A", "Eva de Vries");
  await pick("Fighter B", "Tom Bakker");
  const referee = page.getByRole("searchbox", { name: "Referee" }).or(page.getByPlaceholder("Referee")).first();
  await referee.fill("Jeroen");
  await page.waitForTimeout(800);
  await page.getByRole("option", { name: /Jeroen/ }).or(page.locator("button, li", { hasText: /^Jeroen/ })).first().click().catch(() => {});
  await page.waitForTimeout(500);
  await shot(page, "sk-competition-setup", { fullPage: true });
  await page.getByRole("button", { name: "Start bout" }).click();
  await page.waitForTimeout(1200);
  await page.getByRole("button", { name: "Start", exact: true }).click();
  for (const points of ["3", "1"]) {
    await page.getByRole("button", { name: "Hit", exact: true }).click();
    await page.locator(".score-options[data-fighter=a] button", { hasText: points }).click();
    await page.locator(".outcomes button.hit").click();
    await page.waitForTimeout(500);
  }
  await page.getByRole("button", { name: "End match", exact: true }).click();
  await page.waitForTimeout(1500);
  await shot(page, "sk-approval", { fullPage: true });
  await ctx.close();
}

// ---------------- Objection review, bout chat, Needs you, To do ----------------
async function objections() {
  const ctx = await context();
  const admin = await ctx.newPage();
  admin.on("dialog", (d) => d.accept());
  await admin.goto(`${URL.compAdmin}/`);
  await signIn(admin, "jeroen");
  await admin.getByRole("link", { name: "Needs you" }).or(admin.getByRole("button", { name: "Needs you" })).first().click();
  await admin.waitForTimeout(1200);
  await shot(admin, "ca-needs-you", { fullPage: true });
  await admin.getByText(/objected/).first().click();
  await admin.waitForTimeout(1500);
  await shot(admin, "ca-objection-review", { fullPage: true });
  await admin.setViewportSize({ width: 820, height: 1000 });
  await shot(admin, "ca-objection-review-narrow", { fullPage: true });
  await ctx.close();

  const phone = await context(PHONE);
  const eva = await phone.newPage();
  await eva.goto(`${URL.participant}/`);
  await signIn(eva, "eva");
  await eva.waitForTimeout(1500);
  await shot(eva, "pa-home-todo", { fullPage: true });
  const objectedId = await eva.locator('li[data-kind]', { hasText: "under review" }).first().getAttribute("data-bout-id");
  await eva.goto(`${URL.participant}/competitions/competition-1/bouts/${objectedId}`);
  await eva.waitForTimeout(1500);
  await shot(eva, "pa-bout-chat", { fullPage: true });
  await phone.close();
}

// ---------------- Sudden death and the result on the hall screen (after liveBout) ----------------
async function suddenDeath() {
  const links = await screenLinks();
  const { keeper } = await ringLinks(1, 6, { suddenDeath: true, extensions: 0 });
  const hallCtx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, locale: "en-GB" });
  const hall = await hallCtx.newPage();
  await hall.goto(links["Ring B scoreboard"]);
  const ctx = await context(PHONE);
  const sk = await ctx.newPage();
  sk.on("dialog", (d) => d.accept());
  await sk.goto(`${URL.scoreKeeper}/ring/${keeper}`);
  await signIn(sk, "admin");
  await sk.waitForTimeout(1000);
  const take = sk.getByRole("button", { name: "Take this ring" });
  if (await take.count()) { await take.click(); await sk.waitForTimeout(1000); }
  await sk.locator("li.ring-bout-pending button[data-action=open]").first().click();
  await sk.waitForTimeout(1000);
  await sk.getByRole("button", { name: "Start", exact: true }).click();
  await sk.waitForTimeout(8000); // the 6 s round ends in a tie
  await shot(sk, "sk-sudden-death-offer");
  await sk.getByRole("button", { name: "Sudden death", exact: true }).click();
  await sk.waitForTimeout(5000); // sudden death counts on below zero
  await shot(sk, "sk-sudden-death");
  await shot(hall, "display-hall-sudden-death", { wait: 200 });
  await sk.getByRole("button", { name: "Hit", exact: true }).click();
  await sk.locator(".score-options[data-fighter=a] button", { hasText: "1" }).click();
  await sk.locator(".outcomes button.hit").click();
  await sk.waitForTimeout(800);
  const end = sk.getByRole("button", { name: "End match", exact: true });
  if (await end.isVisible()) await end.click();
  await ctx.close();
  await hallCtx.close();
}

// ---------------- The result on the hall screen: a short bout ended with End match ----------------
async function resultFlash() {
  const links = await screenLinks();
  const { keeper } = await ringLinks(1, 60);
  const hallCtx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, locale: "en-GB" });
  const hall = await hallCtx.newPage();
  await hall.goto(links["Ring B scoreboard"]);
  const ctx = await context(PHONE);
  const sk = await ctx.newPage();
  sk.on("dialog", (d) => d.accept());
  await sk.goto(`${URL.scoreKeeper}/ring/${keeper}`);
  await signIn(sk, "admin");
  await sk.waitForTimeout(1000);
  const take = sk.getByRole("button", { name: "Take this ring" });
  if (await take.count()) { await take.click(); await sk.waitForTimeout(1000); }
  for (let i = 0; i < 6 && (await sk.locator("li.ring-bout-running button[data-action=open]").count()); i++) {
    await sk.locator("li.ring-bout-running button[data-action=open]").first().click();
    await sk.waitForTimeout(800);
    await sk.getByRole("button", { name: "End match", exact: true }).click();
    await sk.waitForTimeout(1500);
    const back = sk.getByRole("button", { name: "Back to ring" });
    if (await back.isVisible()) await back.click();
    await sk.waitForTimeout(800);
  }
  await sk.locator("li.ring-bout-pending button[data-action=open]").first().click();
  await sk.waitForTimeout(1000);
  await sk.getByRole("button", { name: "Start", exact: true }).click();
  await sk.getByRole("button", { name: "Hit", exact: true }).click();
  await sk.locator(".score-options[data-fighter=a] button", { hasText: "3" }).click();
  await sk.locator(".outcomes button.hit").click();
  await sk.waitForTimeout(1000);
  await sk.getByRole("button", { name: "End match", exact: true }).click();
  await sk.waitForTimeout(1500);
  for (let i = 0; i < 8 && !(await hall.getByText("Result", { exact: true }).count()); i++) await hall.waitForTimeout(1000);
  await shot(hall, "display-hall-result", { wait: 200 });
  await ctx.close();
  await hallCtx.close();
}

const steps = { eventAdmin, displays, federCup, compAdmin, objections, competitionBout, participant, scoreKeeper, liveBout, suddenDeath, resultFlash };
const only = process.env.STEPS ? process.env.STEPS.split(",") : Object.keys(steps);
try {
  for (const step of only) {
    console.log(step);
    await steps[step]();
  }
} finally {
  await browser.close();
}
console.log(`${done.length} screenshots in ${OUT}`);
