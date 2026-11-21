#!/usr/bin/env node
// Builds the HTML user manual from one Markdown file per topic.
//
//   node docs/manual/build.mjs            English (default)
//   node docs/manual/build.mjs --lang nl  Dutch, falling back to English per missing topic
//
// Sources: topics/<lang>/<id>.md (front matter + a small Markdown subset), manuals.json (which
// manuals exist, the part order and the topic order), assets/ (CSS and JS copied as-is).
// Output: site/ (or site-<lang>/ for other languages). site/screenshots/ holds the screenshots and
// is NOT generated. No npm packages: plain Node.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, copyFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const langArg = process.argv.indexOf("--lang");
const LANG = langArg > 0 ? process.argv[langArg + 1] : "en";
const OUT = path.join(ROOT, LANG === "en" ? "site" : `site-${LANG}`);
const config = JSON.parse(readFileSync(path.join(ROOT, "manuals.json"), "utf8"));
const ui = { ...config.ui.en, ...(config.ui[LANG] ?? {}) };

// ---------- topics ----------
function readTopics() {
  const byId = new Map();
  for (const lang of LANG === "en" ? ["en"] : ["en", LANG]) {
    const dir = path.join(ROOT, "topics", lang);
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
      const id = file.slice(0, -3);
      byId.set(id, parseTopic(id, readFileSync(path.join(dir, file), "utf8")));
    }
  }
  const ordered = [];
  for (const id of config.order) {
    const topic = byId.get(id);
    if (!topic) throw new Error(`manuals.json order names a missing topic: ${id}`);
    ordered.push(topic);
    byId.delete(id);
  }
  if (byId.size) throw new Error(`Topics missing from manuals.json order: ${[...byId.keys()].join(", ")}`);
  return ordered;
}

function parseTopic(id, source) {
  const text = source.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) throw new Error(`Topic ${id} has no front matter`);
  const meta = {};
  for (const line of match[1].split("\n")) {
    const at = line.indexOf(":");
    if (at > 0) meta[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  const manuals = (meta.manuals ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const m of manuals) {
    if (!config.manuals.some((x) => x.id === m)) throw new Error(`Topic ${id} names unknown manual ${m}`);
  }
  if (!config.parts.some((p) => p.id === meta.part)) throw new Error(`Topic ${id} has unknown part ${meta.part}`);
  return { id, title: meta.title ?? id, summary: meta.summary ?? "", part: meta.part, manuals, https: meta.https === "true", body: text.slice(match[0].length) };
}

// ---------- Markdown subset ----------
const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function inline(text, ctx) {
  const codes = [];
  let s = escapeHtml(text).replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    if (href.startsWith("topic:")) {
      const target = href.slice(6).split("#")[0];
      if (!ctx.allTopics.has(target)) throw new Error(`Link to unknown topic ${target} in ${ctx.topicId}`);
      const page = ctx.manualTopics.has(target) ? "" : "complete.html";
      return `<a href="${page}#t-${target}">${label}</a>`;
    }
    return `<a href="${href}"${/^https?:/.test(href) ? ' rel="noopener"' : ""}>${label}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
}

function markdown(body, ctx) {
  const lines = body.split("\n");
  const out = [];
  const headings = [];
  let i = 0;
  const isBlank = (l) => l === undefined || l.trim() === "";
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) { i++; continue; }
    let m;
    if ((m = /^(#{2,3})\s+(.*)$/.exec(line))) {
      const level = m[1].length + 2; // ## -> h4, ### -> h5 (topic title is h3)
      const id = `t-${ctx.topicId}-${slug(m[2])}`;
      out.push(`<h${level} id="${id}">${inline(m[2], ctx)}</h${level}>`);
      if (level === 4) headings.push({ id, text: m[2] });
      i++;
      continue;
    }
    if ((m = /^!\[([^\]]*)\]\(([^)\s]+)\)(?:\{([a-z ]+)\})?\s*$/.exec(line))) {
      const cls = m[3] ? ` ${m[3]}` : "";
      out.push(`<figure class="shot${cls}"><img src="${m[2]}" alt="${escapeHtml(m[1])}" decoding="async"><figcaption>${inline(m[1], ctx)}</figcaption></figure>`);
      i++;
      continue;
    }
    if (line.startsWith("|")) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      const cells = (r) => r.replace(/^\||\|\s*$/g, "").split("|").map((c) => c.trim());
      const head = cells(rows[0]);
      const bodyRows = rows.slice(/^\|[\s:-]+\|/.test(rows[1] ?? "") ? 2 : 1);
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c, ctx)}</th>`).join("")}</tr></thead><tbody>${bodyRows.map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c, ctx)}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
      continue;
    }
    if (line.startsWith(">")) {
      const parts = [];
      while (i < lines.length && lines[i].startsWith(">")) parts.push(lines[i++].replace(/^>\s?/, ""));
      const text = parts.join(" ");
      const kind = /^\*\*(Note|Tip|Warning|HTTPS)[:.]?\*\*/.exec(text)?.[1]?.toLowerCase() ?? "note";
      out.push(`<aside class="callout ${kind}"><p>${inline(text, ctx)}</p></aside>`);
      continue;
    }
    if ((m = /^(\s*)(-|\d+\.)\s+/.exec(line))) {
      const ordered = m[2] !== "-";
      const items = [];
      while (i < lines.length && !isBlank(lines[i])) {
        const item = /^(-|\d+\.)\s+(.*)$/.exec(lines[i]);
        if (item) items.push(item[2]);
        else items[items.length - 1] += ` ${lines[i].trim()}`;
        i++;
      }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}${ordered ? ' class="steps"' : ""}>${items.map((t) => `<li>${inline(t, ctx)}</li>`).join("")}</${tag}>`);
      continue;
    }
    const para = [];
    while (i < lines.length && !isBlank(lines[i]) && !/^(#{2,3}\s|!\[|\||>|-\s|\d+\.\s)/.test(lines[i])) para.push(lines[i++].trim());
    out.push(`<p>${inline(para.join(" "), ctx)}</p>`);
  }
  return { html: out.join("\n"), headings };
}

const slug = (s) => s.toLowerCase().replace(/[`*]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const plain = (html) => html.replace(/<[^>]+>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

// ---------- pages ----------
function header(manual) {
  return `<header class="topbar">
  <a class="brand" href="index.html">${escapeHtml(ui.siteTitle)}</a>
  ${manual ? `<span class="crumb">${escapeHtml(manual.title)}</span>` : ""}
  <div class="search" role="search">
    <input id="search-input" type="search" placeholder="${escapeHtml(ui.searchPlaceholder)}" aria-label="${escapeHtml(ui.searchPlaceholder)}" autocomplete="off">
    <div id="search-results" class="search-results" hidden></div>
  </div>
  <button id="ask-open" class="ask-open" type="button" hidden>${escapeHtml(ui.askButton)}</button>
</header>
<section id="ask-panel" class="ask-panel" hidden aria-label="${escapeHtml(ui.askButton)}">
  <form id="ask-form"><input id="ask-input" type="text" placeholder="${escapeHtml(ui.askPlaceholder)}" autocomplete="off"><button type="submit">${escapeHtml(ui.askSend)}</button><button id="ask-close" type="button" class="ghost">${escapeHtml(ui.close)}</button></form>
  <p class="ask-note">${escapeHtml(ui.askNote)}</p>
  <div id="ask-answer" class="ask-answer" aria-live="polite"></div>
</section>`;
}

function page(title, manual, main) {
  return `<!doctype html>
<html lang="${LANG}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="assets/manual.css">
</head>
<body>
${header(manual)}
${main}
<script src="search-index.js"></script>
<script src="assets/search.js"></script>
<script src="assets/ask.js"></script>
</body>
</html>
`;
}

function buildManual(manual, topics, allTopics) {
  const selected = manual.kind === "complete" ? topics : topics.filter((t) => t.manuals.includes(manual.id));
  const manualTopics = new Set(selected.map((t) => t.id));
  const sections = [];
  const toc = [];
  for (const part of config.parts) {
    const inPart = selected.filter((t) => t.part === part.id);
    if (!inPart.length) continue;
    sections.push(`<h2 class="part" id="p-${part.id}">${escapeHtml(part.title)}</h2>`);
    const items = [];
    for (const topic of inPart) {
      const { html, headings } = markdown(topic.body, { topicId: topic.id, allTopics, manualTopics });
      const badge = topic.https ? ` <span class="badge" title="${escapeHtml(ui.httpsTitle)}">${escapeHtml(ui.httpsBadge)}</span>` : "";
      sections.push(`<section class="topic" id="t-${topic.id}">\n<h3>${escapeHtml(topic.title)}${badge}</h3>\n${html}\n</section>`);
      items.push(`<li><a href="#t-${topic.id}">${escapeHtml(topic.title)}</a>${headings.length ? `<ul>${headings.map((h) => `<li><a href="#${h.id}">${inline(h.text, { allTopics, manualTopics, topicId: topic.id })}</a></li>`).join("")}</ul>` : ""}</li>`);
    }
    toc.push(`<li><a href="#p-${part.id}">${escapeHtml(part.title)}</a><ol>${items.join("")}</ol></li>`);
  }
  const others = config.manuals.filter((m) => m.id !== manual.id && m.kind === manual.kind);
  const main = `<div class="layout">
<nav class="toc" aria-label="${escapeHtml(ui.contents)}">
  <h2>${escapeHtml(ui.contents)}</h2>
  <ol>${toc.join("")}</ol>
  ${others.length ? `<p class="other-manuals">${escapeHtml(ui.otherManuals)}: ${others.map((m) => `<a href="${m.id}.html">${escapeHtml(m.title)}</a>`).join(" · ")} · <a href="complete.html">${escapeHtml(ui.complete)}</a></p>` : ""}
</nav>
<main class="manual" data-manual="${manual.id}">
<div class="cover">
  <p class="kicker">${escapeHtml(ui.siteTitle)}</p>
  <h1>${escapeHtml(manual.title)}</h1>
  <p class="lead">${escapeHtml(manual.intro)}</p>
  <p class="printed">${escapeHtml(ui.version)} ${new Date().toISOString().slice(0, 10)}</p>
</div>
<nav class="print-toc" aria-hidden="true"><h2>${escapeHtml(ui.contents)}</h2><ol>${toc.join("")}</ol></nav>
${sections.join("\n")}
</main>
</div>`;
  writeFileSync(path.join(OUT, `${manual.id}.html`), page(`${manual.title} — ${ui.siteTitle}`, manual, main));
  return selected.length;
}

function buildIndex(counts) {
  const group = (kind, heading) => `<section class="manual-group"><h2>${escapeHtml(heading)}</h2><ul class="cards">${config.manuals
    .filter((m) => m.kind === kind)
    .map((m) => `<li><a href="${m.id}.html"><strong>${escapeHtml(m.title)}</strong><span>${escapeHtml(m.intro)}</span><em>${counts[m.id]} ${escapeHtml(ui.topics)}</em></a></li>`)
    .join("")}</ul></section>`;
  const main = `<main class="home">
<div class="cover"><h1>${escapeHtml(ui.siteTitle)}</h1><p class="lead">${escapeHtml(ui.homeIntro)}</p></div>
${group("complete", ui.completeHeading)}
${group("role", ui.byRole)}
${group("app", ui.byApp)}
</main>`;
  writeFileSync(path.join(OUT, "index.html"), page(ui.siteTitle, null, main));
}

function buildSearchIndex(topics, allTopics) {
  const entries = topics.map((t) => {
    const { html } = markdown(t.body, { topicId: t.id, allTopics, manualTopics: allTopics });
    return { id: t.id, title: t.title, summary: t.summary, part: config.parts.find((p) => p.id === t.part).title, text: plain(html) };
  });
  const json = JSON.stringify({ lang: LANG, topics: entries });
  writeFileSync(path.join(OUT, "search-index.json"), json);
  writeFileSync(path.join(OUT, "search-index.js"), `window.MANUAL_INDEX = ${json};\nwindow.MANUAL_UI = ${JSON.stringify(ui)};\n`);
}

// ---------- main ----------
mkdirSync(path.join(OUT, "assets"), { recursive: true });
for (const file of readdirSync(path.join(ROOT, "assets"))) copyFileSync(path.join(ROOT, "assets", file), path.join(OUT, "assets", file));
const topics = readTopics();
const allTopics = new Set(topics.map((t) => t.id));
const counts = {};
for (const manual of config.manuals) counts[manual.id] = buildManual(manual, topics, allTopics);
buildIndex(counts);
buildSearchIndex(topics, allTopics);
// Every image a topic uses must exist.
const missing = [];
for (const t of topics) for (const m of t.body.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) if (!existsSync(path.join(OUT, m[1]))) missing.push(`${t.id}: ${m[1]}`);
if (missing.length) console.warn(`Missing images:\n  ${missing.join("\n  ")}`);
console.log(`Built ${config.manuals.length} manuals from ${topics.length} topics into ${path.relative(process.cwd(), OUT) || "."}`);
