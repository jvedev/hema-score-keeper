import { escapeHtml, t } from "@hema/ui";
import type { LiveTournamentBout, LiveTournamentFighterView } from "../api-types";
import type { AppContext } from "../app-context";
import { SessionExpiredError } from "../participant-client";
import { pushSettingsPanel } from "../push";

const REFRESH_MS = 7_000;

/** The linked fighter's schedule and the latest imported pool results. */
export async function renderLiveTournamentScreen(container: HTMLElement, context: AppContext, tournamentId: string): Promise<() => void> {
  const initial = await context.client.liveTournamentFighterView(tournamentId);
  container.classList.add("wide");
  container.innerHTML = `<div>
      <p class="eyebrow">${t("liveTournament.kicker")}</p>
      <h1 data-title></h1>
    </div>
    <section class="live-tournament-status panel" aria-live="polite">
      <div><strong data-fighter></strong><span data-updated class="muted"></span></div>
      <button type="button" data-refresh>${t("liveTournament.refresh")}</button>
      <p class="error" data-error role="alert" hidden></p>
    </section>
    <div data-push-slot></div>
    <section class="block">
      <h2>${t("liveTournament.schedule")}</h2>
      <div class="live-fixtures" data-schedule></div>
    </section>
    <section class="block">
      <h2>${t("liveTournament.results")}</h2>
      <div class="live-pools" data-pools></div>
    </section>`;

  const title = container.querySelector<HTMLElement>("[data-title]")!;
  const fighter = container.querySelector<HTMLElement>("[data-fighter]")!;
  const updated = container.querySelector<HTMLElement>("[data-updated]")!;
  const error = container.querySelector<HTMLElement>("[data-error]")!;
  const schedule = container.querySelector<HTMLElement>("[data-schedule]")!;
  const pools = container.querySelector<HTMLElement>("[data-pools]")!;
  const refreshButton = container.querySelector<HTMLButtonElement>("[data-refresh]")!;
  let lastUpdated = Date.now();
  let refreshing = false;

  const draw = (view: LiveTournamentFighterView): void => {
    title.textContent = view.tournament.name;
    fighter.textContent = view.fighter.name;
    updated.textContent = t("liveTournament.updated", { seconds: Math.max(0, Math.floor((Date.now() - lastUpdated) / 1000)) });
    schedule.innerHTML = view.schedule.length === 0
      ? `<p class="muted">${t("liveTournament.noUpcoming")}</p>`
      : view.schedule.map((bout) => fixtureCard(bout)).join("");
    pools.innerHTML = view.pools.length === 0
      ? `<p class="muted">${t("liveTournament.noResults")}</p>`
      : view.pools.map((pool) => `<section class="live-pool">
          <h3>${escapeHtml(pool.name)}</h3>
          <div class="live-fixtures">${pool.bouts.map((bout) => fixtureCard(bout)).join("")}</div>
        </section>`).join("");
  };

  const refresh = async (): Promise<void> => {
    if (refreshing || !container.isConnected) return;
    refreshing = true;
    refreshButton.disabled = true;
    error.hidden = true;
    try {
      const fresh = await context.client.liveTournamentFighterView(tournamentId);
      lastUpdated = Date.now();
      draw(fresh);
    } catch (caught) {
      if (caught instanceof SessionExpiredError) {
        context.sessionExpired();
        return;
      }
      error.textContent = caught instanceof Error ? caught.message : String(caught);
      error.hidden = false;
      updated.textContent = t("liveTournament.stale", { seconds: Math.max(0, Math.floor((Date.now() - lastUpdated) / 1000)) });
    } finally {
      refreshing = false;
      refreshButton.disabled = false;
    }
  };

  draw(initial);
  refreshButton.addEventListener("click", () => void refresh());
  const push = pushSettingsPanel(context.client, {
    title: t("liveTournament.notifications"),
    info: t("liveTournament.pushInfo"),
    enabled: t("liveTournament.pushEnabled"),
    unsupported: t("liveTournament.pushUnsupported"),
    noWorker: t("app.notificationsNoWorker"),
    denied: t("liveTournament.pushDenied"),
    enable: t("liveTournament.enableNotifications"),
    disable: t("liveTournament.disableNotifications"),
    failed: t("liveTournament.pushFailed"),
  });
  container.querySelector("[data-push-slot]")!.replaceWith(push.element);
  const timer = window.setInterval(() => void refresh(), REFRESH_MS);
  return () => {
    window.clearInterval(timer);
    push.dispose();
  };
}

function fixtureCard(bout: LiveTournamentBout): string {
  const onDeck = "isOnDeck" in bout && bout.isOnDeck === true;
  const score = bout.score ? `${bout.score.left} : ${bout.score.right}` : "—";
  const state = bout.status === "RUNNING" ? t("liveTournament.inProgress") : bout.status === "DONE" ? t("liveTournament.done") : t("liveTournament.pending");
  const rounds = bout.display?.roundsWon ? ` · ${bout.display.roundsWon.left}–${bout.display.roundsWon.right}` : "";
  return `<article class="live-fixture${onDeck ? " is-on-deck" : ""}" data-state="${bout.status}">
    <div class="live-fixture__meta"><span>${escapeHtml(bout.ringName)}</span><span>${escapeHtml(bout.label)}</span></div>
    ${onDeck ? `<strong class="live-on-deck">${t("liveTournament.onDeck")}</strong>` : ""}
    <div class="live-fixture__fighters">
      <strong>${escapeHtml(bout.fighterLeft)}</strong><span aria-hidden="true">×</span><strong>${escapeHtml(bout.fighterRight)}</strong>
    </div>
    <div class="live-fixture__result"><span>${state}</span><strong>${escapeHtml(score)}${escapeHtml(rounds)}</strong></div>
  </article>`;
}
