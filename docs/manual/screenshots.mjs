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
        if (["SCRIPT", "STYLE", "TEMPLATE"].includes(el.tagName)) continue;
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
async function signIn(page, username) {
  const password = page.locator('input[type="password"]').first();
  await password.waitFor({ timeout: 10000 });
  await page.locator('input:not([type="password"]):not([type="hidden"])').first().fill(username);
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

const steps = { eventAdmin };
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
