import { clockFace, textColorFor, type BlockPlacement, type CurrentBout, type DataNeed, type DisplayValues, type OverviewMatch, type PhaseKind } from "@hema/display-domain";
import { escapeHtml } from "../../utils/escape-html.js";
import { registerBlock, type Translate } from "./registry.js";

/** The built-in blocks (spec 5.1), each in a `hall` and an `overlay` style. Importing this module registers them. */

const BOTH = ["hall", "overlay"] as const;
const DEFAULT_COLORS = { leftColor: "#d62828", rightColor: "#2f7dfa" };
/** Names longer than this shrink, then end in an ellipsis. */
const FIT_FROM = 20;

type Side = "left" | "right";

function wrap(id: string, placement: BlockPlacement, inner: string, style = ""): string {
  const classes = `blk blk-${id} style-${placement.style} size-${(placement.size ?? "M").toLowerCase()}`;
  return `<div class="${classes}"${style ? ` style="${style}"` : ""}>${inner}</div>`;
}

function sideColor(values: DisplayValues, side: Side): string {
  const colors = values.ring ?? DEFAULT_COLORS;
  return side === "left" ? colors.leftColor : colors.rightColor;
}

/** CSS variables for a fighter's side: the ring colour and a readable text colour on it. */
function sideVars(values: DisplayValues, side: Side): string {
  const color = sideColor(values, side);
  const safe = /^#[0-9a-f]{6}$/i.test(color) ? color : side === "left" ? DEFAULT_COLORS.leftColor : DEFAULT_COLORS.rightColor;
  return `--side:${safe};--side-text:${textColorFor(safe)}`;
}

function name(value: string, className: string): string {
  const fit = value.length > FIT_FROM ? " fit" : "";
  return `<span class="${className}${fit}" title="${escapeHtml(value)}">${escapeHtml(value)}</span>`;
}

function vs(left: string, right: string, t: Translate): string {
  return `${name(left, "pair-name")}<span class="pair-vs">${escapeHtml(t("display.vs"))}</span>${name(right, "pair-name")}`;
}

function needsCurrent(render: (current: CurrentBout, values: DisplayValues, placement: BlockPlacement, t: Translate) => string) {
  return (values: DisplayValues, placement: BlockPlacement, t: Translate) => (values.current ? render(values.current, values, placement, t) : "");
}

function register(id: string, needs: readonly DataNeed[], render: (values: DisplayValues, placement: BlockPlacement, t: Translate) => string): void {
  registerBlock({ id, needs, styles: BOTH, render });
}

register("banner", ["event"], (values, placement) => {
  const wanted = placement.options?.logoIds;
  // A banner that names its logos shows those that still exist, in its order; otherwise all of the Event's.
  const logos = Array.isArray(wanted)
    ? wanted.flatMap((id) => values.event.logos.filter((logo) => logo.id === id))
    : values.event.logos;
  const images = logos.map((logo) => `<img class="banner-logo" src="${escapeHtml(logo.url)}" alt="" />`).join("");
  return wrap(
    "banner",
    placement,
    `${images ? `<span class="banner-logos">${images}</span>` : ""}<span class="banner-name">${escapeHtml(values.event.name)}</span>`,
  );
});

for (const side of ["left", "right"] as const) {
  register(
    `nameplate-${side}`,
    ["current", "ring"],
    needsCurrent((current, values, placement) =>
      wrap(`nameplate-${side}`, placement, name(side === "left" ? current.fighterLeft : current.fighterRight, "nameplate-name"), sideVars(values, side)),
    ),
  );
}

register(
  "score",
  ["current", "ring"],
  needsCurrent((current, values, placement, t) => {
    const { display } = current;
    const cell = (side: Side) =>
      `<span class="score-side score-${side}" style="${sideVars(values, side)}"><span class="score-value">${display.score[side]}</span>${
        display.roundsWon ? `<span class="score-rounds" aria-label="${escapeHtml(t("display.roundsWon"))}">${display.roundsWon[side]}</span>` : ""
      }</span>`;
    const doubles = display.doubles > 0 ? `<span class="score-doubles">${escapeHtml(t("display.doubles", { count: display.doubles }))}</span>` : "";
    return wrap("score", placement, `<span class="score-pair">${cell("left")}<span class="score-sep">–</span>${cell("right")}</span>${doubles}`);
  }),
);

register(
  "warnings",
  ["current"],
  needsCurrent((current, _values, placement, t) => {
    const { left, right } = current.display.warnings;
    // An overlay shows no empty plate; the hall board keeps the row so the layout does not jump.
    if (placement.style === "overlay" && left === 0 && right === 0) return "";
    const cards = (count: number, side: Side) =>
      `<span class="warn warn-${side}${count === 0 ? " warn-none" : ""}" aria-label="${escapeHtml(t("display.warnings", { count }))}">${
        count > 3 ? `<i></i><b>×${count}</b>` : "<i></i>".repeat(count)
      }</span>`;
    return wrap("warnings", placement, `${cards(current.display.warnings.left, "left")}${cards(current.display.warnings.right, "right")}`);
  }),
);

register(
  "clock",
  ["current"],
  needsCurrent((current, _values, placement, t) => {
    const { display } = current;
    const face = clockFace({ period: display.period, remainingSeconds: display.remainingSeconds, overtimeSeconds: display.overtimeSeconds ?? null, timeout: current.timeout });
    if (face.label) return wrap("clock", placement, `<span class="clock-label">${escapeHtml(t("display.timeout"))}</span>`);
    const classes = ["clock-time", face.red ? "clock-red" : "", face.negative ? "clock-negative" : "", display.tone === "LAST_EXCHANGE" ? "clock-last" : "", display.running ? "" : "clock-paused"]
      .filter(Boolean)
      .join(" ");
    const caption =
      display.period === "BREAK"
        ? t("display.break")
        : display.period === "EXTENSION"
          ? t("display.extension", { n: display.extension ?? 1 })
          : display.period === "SUDDEN_DEATH"
            ? t("display.suddenDeath")
            : "";
    return wrap("clock", placement, `<span class="${classes}">${escapeHtml(face.text)}</span>${caption ? `<span class="clock-caption">${escapeHtml(caption)}</span>` : ""}`);
  }),
);

const PHASE_KEYS: Partial<Record<PhaseKind, string>> = {
  FINAL: "display.final",
  BRONZE_FINAL: "display.bronzeFinal",
  SEMI_FINAL: "display.semiFinal",
  QUARTER_FINAL: "display.quarterFinal",
};

register(
  "phase",
  ["current"],
  needsCurrent((current, _values, placement, t) => {
    const key = PHASE_KEYS[current.phaseKind];
    const title = key ? t(key) : current.phaseLabel;
    const round = current.display.round !== null && current.display.rounds !== null ? t("display.round", { round: current.display.round, rounds: current.display.rounds }) : "";
    return wrap("phase", placement, `<span class="phase-title${key ? " phase-final" : ""}">${escapeHtml(title)}</span>${round ? `<span class="phase-round">${escapeHtml(round)}</span>` : ""}`);
  }),
);

register("on-call", ["onCall"], (values, placement, t) => {
  if (values.onCall.length === 0) return "";
  const labels = [t("display.next"), t("display.afterThat")];
  const rows = values.onCall
    .slice(0, 2)
    .map((bout, index) => `<li class="oncall-row${index === 0 ? " oncall-next" : ""}"><span class="oncall-label">${escapeHtml(labels[index]!)}</span><span class="pair">${vs(bout.fighterLeft, bout.fighterRight, t)}</span></li>`)
    .join("");
  return wrap("on-call", placement, `<ul class="oncall-list">${rows}</ul>`);
});

register("result", ["lastResult", "ring"], (values, placement, t) => {
  const result = values.lastResult;
  if (!result) return "";
  const winner: Side | null = result.score.left > result.score.right ? "left" : result.score.right > result.score.left ? "right" : null;
  const side = (s: Side) =>
    `<span class="result-side result-${s}${winner === s ? " result-winner" : ""}" style="${sideVars(values, s)}">${name(s === "left" ? result.fighterLeft : result.fighterRight, "result-name")}<span class="result-score">${result.score[s]}</span></span>`;
  return wrap("result", placement, `<span class="result-title">${escapeHtml(t("display.result"))}</span><span class="result-pair">${side("left")}${side("right")}</span>`);
});

register("schedule", ["schedule"], (values, placement, t) => {
  if (values.schedule === null) return "";
  if (values.schedule.length === 0) return wrap("schedule", placement, `<p class="schedule-empty">${escapeHtml(t("display.noSchedule"))}</p>`);
  const rows = values.schedule
    .map((item) => `<li class="schedule-row"><span class="schedule-time">${escapeHtml(item.time ?? "")}</span><span class="schedule-label">${escapeHtml(item.label)}</span><span class="schedule-arena">${escapeHtml(item.arenaName)}</span></li>`)
    .join("");
  return wrap("schedule", placement, `<h2 class="schedule-title">${escapeHtml(t("display.schedule"))}</h2><ul class="schedule-list">${rows}</ul>`);
});

function signed(value: number): string {
  return value > 0 ? `+${value}` : value < 0 ? `−${-value}` : "0";
}

function overviewMatchHtml(match: OverviewMatch, t: Translate): string {
  const side = (s: Side) => {
    const fighter = s === "left" ? match.fighterLeft : match.fighterRight;
    return `<span class="overview-fighter overview-${s}${match.winner === s ? " overview-winner" : ""}">${escapeHtml(fighter ?? "–")}</span>`;
  };
  const middle = match.score ? `${match.score.left} – ${match.score.right}` : t("display.vs");
  return `<li class="overview-match${match.running ? " overview-running" : ""}">${side("left")}<span class="overview-score">${escapeHtml(middle)}</span>${side("right")}</li>`;
}

/** The pool's standings, or the matches of the elimination rounds around the ring's match. */
register("overview", ["overview"], (values, placement, t) => {
  const overview = values.overview;
  if (!overview) return "";
  const title = `<h2 class="overview-title">${escapeHtml(overview.title)}</h2>`;
  if (overview.type === "MATCHES") {
    const groups = overview.groups
      .map((group) => {
        const key = PHASE_KEYS[group.phaseKind];
        return `<section class="overview-group"><h3 class="overview-round">${escapeHtml(key ? t(key) : group.label)}</h3><ul class="overview-matches">${group.matches.map((match) => overviewMatchHtml(match, t)).join("")}</ul></section>`;
      })
      .join("");
    return wrap("overview", placement, title + groups);
  }
  const columns = ["wins", "ties", "losses", "net", "points"] as const;
  const head = `<tr><th></th><th></th>${columns.map((column) => `<th>${escapeHtml(t(`display.standings.${column}`))}</th>`).join("")}</tr>`;
  const rows = overview.rows
    .map(
      (row) =>
        `<tr><td class="overview-rank">${row.rank}</td><td class="overview-name">${escapeHtml(row.name)}</td><td>${row.wins}</td><td>${row.ties}</td><td>${row.losses}</td><td>${signed(row.netPoints)}</td><td class="overview-points">${row.matchPoints}</td></tr>`,
    )
    .join("");
  // A large pool gets smaller rows, so it still fits.
  return wrap("overview", placement, `${title}<table class="overview-table${overview.rows.length > 9 ? " overview-long" : ""}"><thead>${head}</thead><tbody>${rows}</tbody></table>`);
});
