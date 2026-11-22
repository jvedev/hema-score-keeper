import os from "node:os";

interface LandingApp {
  id: string;
  base: string;
}

interface LandingOptions {
  apps: readonly LandingApp[];
  /** True when the user manual is served at /manual/. */
  manual: boolean;
  /** The port the server listens on, for the addresses phones can use. */
  port?: number;
  /** Network addresses to show; defaults to this machine's IPv4 LAN addresses. */
  addresses?: readonly string[];
}

const APPS: Record<string, { title: string; who: string; text: string }> = {
  "event-admin": {
    title: "Event-admin",
    who: "Organisers",
    text: "Events, arenas, planning, tournaments with pools and brackets, rulesets, participants, live scoring links and hall screens.",
  },
  "score-keeper": {
    title: "Score-keeper",
    who: "Table officials",
    text: "Score bouts on a phone or tablet: tournament bouts through a ring link, and rating-competition bouts.",
  },
  display: {
    title: "Display screens",
    who: "Hall screens and OBS",
    text: "Hall scoreboards and OBS overlays. Each screen opens from its own link on the Event-admin Displays page.",
  },
  "competition-admin": {
    title: "Competition admin",
    who: "Competition organisers",
    text: "Rating competitions: sign-ups, invite links, the Needs you list, objections with bout chat and the board.",
  },
  competition: {
    title: "Participant app",
    who: "Fighters",
    text: "Join competitions, follow standings and your bouts, approve or object to results, chat and notifications.",
  },
};

const ORDER = ["event-admin", "score-keeper", "display", "competition-admin", "competition"];

const MANUALS: Array<[string, string]> = [
  ["complete.html", "Complete manual"],
  ["organiser.html", "Organiser"],
  ["table.html", "Table / score keeper"],
  ["referee.html", "Referee and officials"],
  ["fighter.html", "Fighter"],
  ["competition-manager.html", "Competition admin"],
  ["screens-director.html", "Screens and OBS"],
  ["system-admin.html", "System admin"],
];

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function lanAddresses(): string[] {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((entry): entry is os.NetworkInterfaceInfo => !!entry && entry.family === "IPv4" && !entry.internal)
    .map((entry) => entry.address)
    .filter((address) => !address.startsWith("169.254."));
}

/** The start page of the server: one card per app, the manual, and the addresses phones can use. */
export function renderLandingPage(options: LandingOptions): string {
  const byId = new Map(options.apps.map((app) => [app.id, app] as const));
  const ids = [...ORDER.filter((id) => byId.has(id)), ...options.apps.map((app) => app.id).filter((id) => !ORDER.includes(id))];
  const cards = ids
    .map((id) => {
      const app = byId.get(id)!;
      const info = APPS[id] ?? { title: id, who: "", text: "" };
      return `<li><a class="card" href="${escapeHtml(app.base)}"><span class="who">${escapeHtml(info.who)}</span><strong>${escapeHtml(info.title)}</strong><span>${escapeHtml(info.text)}</span></a></li>`;
    })
    .join("");
  const manual = options.manual
    ? `<section><h2>Help</h2><p>The manual explains every app step by step, with screenshots, search and a printable version.</p>
<ul class="manuals">${MANUALS.map(([file, label]) => `<li><a href="/manual/${file}">${escapeHtml(label)}</a></li>`).join("")}<li><a href="/manual/">All manuals and search</a></li></ul></section>`
    : "";
  const addresses = options.addresses ?? lanAddresses();
  const network =
    options.port && addresses.length
      ? `<section><h2>Phones and tablets</h2><p>On the same Wi-Fi, open one of these addresses:</p><ul class="addresses">${addresses
          .map((address) => `<li><code>http://${escapeHtml(address)}:${options.port}/</code></li>`)
          .join("")}</ul><p class="muted">If phones cannot connect, allow the program through Windows Firewall on private networks.</p></section>`
      : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>HEMA Score Keeper</title>
<style>
:root { --bg: #fbfaf7; --paper: #fff; --ink: #1f2328; --muted: #5b6470; --line: #dcd8cf; --accent: #8a1c1c; }
@media (prefers-color-scheme: dark) { :root { --bg: #16181b; --paper: #1d2024; --ink: #e8e6e1; --muted: #a3a9b1; --line: #343a40; --accent: #e57c6e; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 64rem; margin: 0 auto; padding: 2rem 1rem 4rem; }
h1 { font: 600 2.2rem/1.15 Georgia, serif; margin: 0 0 0.4rem; }
h2 { font: 600 1.3rem Georgia, serif; margin: 2.2rem 0 0.6rem; }
.lead, .muted { color: var(--muted); }
ul { list-style: none; padding: 0; margin: 0; }
.apps { display: grid; grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr)); gap: 0.8rem; margin-top: 1.2rem; }
.card { display: flex; flex-direction: column; gap: 0.25rem; height: 100%; padding: 1rem; background: var(--paper); border: 1px solid var(--line); border-radius: 10px; color: var(--ink); text-decoration: none; }
.card:hover { border-color: var(--accent); }
.card strong { font-size: 1.15rem; }
.card span { color: var(--muted); font-size: 0.93rem; }
.card .who { color: var(--accent); font-size: 0.75rem; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; }
.manuals { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.manuals a { display: inline-block; padding: 0.35rem 0.75rem; border: 1px solid var(--line); border-radius: 999px; background: var(--paper); color: var(--ink); text-decoration: none; }
.manuals a:hover { border-color: var(--accent); }
.addresses li { margin: 0.25rem 0; }
code { font-size: 1.05rem; }
</style>
</head>
<body>
<main>
<h1>HEMA Score Keeper</h1>
<p class="lead">Tournaments, table scoring, hall screens and rating competitions for HEMA events. Choose an app.</p>
<ul class="apps">${cards}</ul>
${manual}
${network}
</main>
</body>
</html>
`;
}
