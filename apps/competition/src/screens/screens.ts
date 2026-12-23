import { escapeHtml, t } from "@hema/ui";
import type { ControlScreen, ControlView, ScreenChoice, ScreenControl, ScreenShowResult } from "../api-types";
import type { AppContext } from "../app-context";
import { controlRefusal } from "../mappers/match-control";
import type { Translate } from "../mappers/translate";
import { SessionExpiredError } from "../participant-client";
import { overviewScreen } from "./day-overview";
import { controlDialog } from "./match-control";

/** `/events/:id/screens` (the director and Event admins): what every display screen shows (plan 2026-12-23 phase 9). */

const translate = t as Translate;
const k = (key: string, params?: Record<string, string | number>): string => escapeHtml(translate(key, params));

/** The panel follows a match, so it is quicker than the other overviews. */
export const SCREENS_REFRESH_MS = 3000;

/** Built-in layouts have a name in the person's language; others keep the name they were given. */
const BUILT_IN = new Set(["scoreboard", "result", "on-call", "idle", "overview", "live-bars", "overlay-overview", "overlay-next", "result-bar", "banner-only"]);

export function layoutName(view: { name: string; templateKey: string | null }): string {
  return view.templateKey !== null && BUILT_IN.has(view.templateKey) ? translate(`app.screens.layout.${view.templateKey}`) : view.name;
}

function modeButton(screen: ControlScreen, mode: "AUTOMATIC" | "LIVE" | "OVERVIEW", label: string): string {
  const on = screen.mode === mode;
  const disabled = mode !== "AUTOMATIC" && !screen.canChoose;
  // Pressing Overview again takes it away: back to live on an overlay, to automatic in the hall.
  const next = mode === "OVERVIEW" && on ? (screen.kind === "OVERLAY" ? "LIVE" : "AUTOMATIC") : mode;
  return `<button type="button" data-screen="${escapeHtml(screen.id)}" data-mode="${next}" aria-pressed="${on}"${disabled ? " disabled" : ""}>${label}</button>`;
}

function screenHtml(screen: ControlScreen): string {
  const place = [translate(`app.screens.kind.${screen.kind}`), screen.arena?.name ?? translate("app.screens.free")].join(" · ");
  const match = screen.current ? `${screen.current.fighterLeft} – ${screen.current.fighterRight}` : "";
  const why = screen.chosen
    ? translate(screen.chosen.byName === null ? "app.screens.chosen" : "app.screens.chosenBy", { name: screen.chosen.byName ?? "" })
    : translate("app.screens.automatic");
  const overview = screen.mode === "OVERVIEW" ? k("app.screens.hideOverview") : k("app.screens.showOverview");
  return `<section class="panel screen-card">
      <div class="event-card-head">
        <h2>${escapeHtml(screen.name)}</h2>
        <span class="day-chip" data-tone="${screen.connected ? "good" : "bad"}">${k(screen.connected ? "app.screens.connected" : "app.screens.notConnected")}</span>
      </div>
      <p class="muted">${escapeHtml(place)}</p>
      <p>${k(`app.screens.state.${screen.state}`)}${match ? `: ${escapeHtml(match)}` : ""}</p>
      <p><span class="day-label">${k("app.screens.showing")}</span> <strong>${screen.showing ? escapeHtml(layoutName(screen.showing)) : "–"}</strong> <small class="muted">${escapeHtml(why)}</small></p>
      <div class="screen-buttons">
        ${screen.kind === "OVERLAY" ? modeButton(screen, "LIVE", k("app.screens.live")) : ""}
        ${modeButton(screen, "OVERVIEW", overview)}
        <button type="button" data-other="${escapeHtml(screen.id)}" aria-pressed="${screen.mode === "VIEW"}"${screen.canChoose ? "" : " disabled"}>${k("app.screens.other")}</button>
        ${modeButton(screen, "AUTOMATIC", k("app.screens.toAutomatic"))}
      </div>
      ${screen.canChoose ? "" : `<p class="muted">${k("app.screens.matchWins")}</p>`}
    </section>`;
}

export function screensHtml(data: ScreenControl): string {
  const head = `<div>
      <p class="eyebrow">${k("app.eventDay.title")}</p>
      <h1>${k("app.screens.title")}</h1>
    </div>`;
  if (data.screens.length === 0) return `${head}<p class="muted">${k("app.screens.empty")}</p>`;
  const all = data.screens.length < 2
    ? ""
    : `<div class="row">
        <button type="button" data-several>${k("app.screens.several")}</button>
        <button type="button" data-all-automatic${data.screens.every((screen) => screen.mode === "AUTOMATIC") ? " disabled" : ""}>${k("app.screens.allAutomatic")}</button>
      </div>`;
  return `${head}${all}<div class="day-cards">${data.screens.map(screenHtml).join("")}</div>`;
}

/** The answers of the layout list: a mode, or `VIEW:<id>`. */
export function parseChoice(value: string): ScreenChoice {
  return value.startsWith("VIEW:") ? { mode: "VIEW", viewId: value.slice("VIEW:".length) } : { mode: value as "AUTOMATIC" | "LIVE" | "OVERVIEW" };
}

function layoutOptions(views: readonly ControlView[]): string {
  return views.map((view) => `<option value="VIEW:${escapeHtml(view.id)}" data-kind="${view.kind}">${escapeHtml(layoutName(view))}</option>`).join("");
}

export function severalHtml(data: ScreenControl): string {
  const kinds = (["HALL", "OVERLAY"] as const).filter((kind) => data.screens.some((screen) => screen.kind === kind));
  const groups = kinds
    .map((kind) => {
      const live = kind === "OVERLAY" ? `<option value="LIVE" data-kind="OVERLAY">${k("app.screens.live")}</option>` : "";
      return `<optgroup label="${k(`app.screens.kind.${kind}`)}">${live}${layoutOptions(data.views.filter((view) => view.kind === kind))}</optgroup>`;
    })
    .join("");
  return `<label class="field"><span>${k("app.screens.layout")}</span><select name="choice">
        <option value="OVERVIEW">${k("app.screens.layout.overview")}</option>
        <option value="AUTOMATIC">${k("app.screens.toAutomatic")}</option>
        ${groups}
      </select></label>
    <fieldset class="choice-list"><legend>${k("app.screens.title")}</legend>${data.screens
      .map((screen) => `<label class="check"><input type="checkbox" name="screen" value="${escapeHtml(screen.id)}" data-kind="${screen.kind}" checked /> <span>${escapeHtml(screen.name)}</span></label>`)
      .join("")}</fieldset>`;
}

export function resultText(result: Pick<ScreenShowResult, "skipped">): string {
  if (result.skipped.length === 0) return translate("app.screens.done");
  return translate("app.screens.skipped", {
    screens: result.skipped.map((screen) => `${screen.name} (${translate(`app.screens.skipped.${screen.reason}`)})`).join(", "),
  });
}

async function show(context: AppContext, eventId: string, screenIds: string[], choice: ScreenChoice): Promise<void> {
  context.toast(resultText(await context.client.showOnScreens(eventId, screenIds, choice)));
}

async function chooseOther(context: AppContext, eventId: string, data: ScreenControl, screen: ControlScreen): Promise<boolean> {
  const views = data.views.filter((view) => view.kind === screen.kind);
  return controlDialog(context, {
    title: translate("app.screens.otherOn", { name: screen.name }),
    body: `<label class="field"><span>${k("app.screens.layout")}</span><select name="choice">${layoutOptions(views)}</select></label>`,
    submitLabel: translate("app.screens.show"),
    submit: async (form) => {
      await show(context, eventId, [screen.id], parseChoice(String(new FormData(form).get("choice"))));
      return null;
    },
  });
}

async function chooseSeveral(context: AppContext, eventId: string, data: ScreenControl): Promise<boolean> {
  return controlDialog(context, {
    title: translate("app.screens.several"),
    body: severalHtml(data),
    submitLabel: translate("app.screens.show"),
    setUp: (form) => {
      const choice = form.querySelector<HTMLSelectElement>("[name=choice]")!;
      choice.addEventListener("change", () => {
        // A layout for one kind of screen can only go on those.
        const kind = choice.selectedOptions[0]?.dataset.kind;
        for (const box of form.querySelectorAll<HTMLInputElement>("[name=screen]")) {
          const fits = kind === undefined || box.dataset.kind === kind;
          if (box.disabled === fits) box.checked = fits;
          box.disabled = !fits;
        }
      });
    },
    submit: async (form) => {
      const values = new FormData(form);
      const screenIds = values.getAll("screen").map(String);
      if (screenIds.length === 0) return translate("app.screens.noneChosen");
      await show(context, eventId, screenIds, parseChoice(String(values.get("choice"))));
      return null;
    },
  });
}

async function onClick(context: AppContext, eventId: string, target: Element, data: ScreenControl): Promise<boolean> {
  const mode = target.closest<HTMLElement>("[data-mode]");
  const other = target.closest<HTMLElement>("[data-other]")?.dataset.other;
  try {
    if (mode) await show(context, eventId, [mode.dataset.screen!], parseChoice(mode.dataset.mode!));
    else if (target.closest("[data-all-automatic]")) await show(context, eventId, data.screens.map((screen) => screen.id), { mode: "AUTOMATIC" });
    else if (target.closest("[data-several]")) return await chooseSeveral(context, eventId, data);
    else if (other) {
      const screen = data.screens.find((candidate) => candidate.id === other);
      return screen !== undefined && (await chooseOther(context, eventId, data, screen));
    } else return false;
    return true;
  } catch (error) {
    if (error instanceof SessionExpiredError) context.sessionExpired();
    else context.toast(controlRefusal(error, translate));
    return true;
  }
}

export function renderScreensScreen(container: HTMLElement, context: AppContext, eventId: string): Promise<() => void> {
  return overviewScreen<ScreenControl>(container, context, {
    load: () => context.client.screens(eventId),
    html: screensHtml,
    back: { label: t("app.eventDay.backToEvent"), route: { name: "event-day", eventId } },
    refreshMs: SCREENS_REFRESH_MS,
    onClick: async (target, data, refresh) => {
      if (await onClick(context, eventId, target, data)) await refresh();
    },
  });
}
