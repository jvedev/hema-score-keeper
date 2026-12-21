import { currentLocale, escapeHtml, t } from "@hema/ui";
import type { AppContext } from "../app-context";
import { eventWhen } from "../mappers/event-day";
import { linkedMessage, linkFailure, linkState, type LinkState } from "../mappers/link";
import type { Translate } from "../mappers/translate";
import type { ParticipantClient, Session } from "../participant-client";
import { href } from "../router";
import { renderAuthPanel } from "./auth";

const translate = t as Translate;

export async function loadLink(client: ParticipantClient, code: string): Promise<LinkState> {
  return linkState(await client.participantLink(code).catch((caught: unknown) => caught));
}

/**
 * The `/link/:code` landing (plan phase 3, decision 4) as HTML: the Event and the person, then what can be
 * done with the link. `signedInAs` is the signed-in account's name, or null when signed out. Exported for tests.
 */
export function linkLandingHtml(state: LinkState, signedInAs: string | null): string {
  if (state.kind === "invalid") {
    return `<section class="invite-card"><p class="eyebrow">${escapeHtml(t("app.link.eyebrow"))}</p>
      <p class="error">${escapeHtml(t("app.link.invalid"))}</p>
      <a class="button" href="${href({ name: "home" })}">${escapeHtml(t("app.goHome"))}</a></section>`;
  }
  const { link } = state;
  const when = eventWhen({ date: link.eventDate, startTime: "" }, currentLocale());
  const card = `<section class="invite-card">
      <p class="eyebrow">${escapeHtml(t("app.link.eyebrow"))}</p>
      <h1>${escapeHtml(link.eventName)}</h1>
      ${when ? `<p class="muted">${escapeHtml(when)}</p>` : ""}
      <p class="link-person">${escapeHtml(t("app.link.person", { name: link.name }))}</p>
    </section>`;
  if (state.kind === "used") {
    const action = signedInAs === null
      ? `<button type="button" class="primary sign-in">${escapeHtml(t("app.link.signIn"))}</button>`
      : `<a class="button" href="${href({ name: "home" })}">${escapeHtml(t("app.goHome"))}</a>`;
    return `${card}<p class="muted">${escapeHtml(t("app.link.used"))}</p><div class="row">${action}</div>`;
  }
  if (signedInAs !== null) {
    return `${card}<div class="link-actions">
        <button type="button" class="primary link-account">${escapeHtml(t("app.link.linkTo", { name: signedInAs }))}</button>
        <button type="button" class="link not-you">${escapeHtml(t("app.link.notYou", { name: signedInAs }))}</button>
      </div>`;
  }
  if (state.kind === "has-account") {
    return `${card}<p class="muted">${escapeHtml(t("app.link.hasAccountInfo", { name: link.name }))}</p><div class="auth"></div>`;
  }
  return `${card}
    <form class="auth-form claim">
      <h2>${escapeHtml(t("app.link.choosePassword"))}</h2>
      <p class="muted">${escapeHtml(t("app.link.choosePasswordInfo"))}</p>
      <label class="field"><span>${escapeHtml(t("app.username"))}</span>
        <input name="username" autocomplete="username" required value="${escapeHtml(link.username)}" /></label>
      <label class="field"><span>${escapeHtml(t("app.password"))}</span>
        <input name="password" type="password" autocomplete="new-password" required /></label>
      <label class="field"><span>${escapeHtml(t("app.link.repeatPassword"))}</span>
        <input name="repeat" type="password" autocomplete="new-password" required /></label>
      <p class="error" role="alert" hidden></p>
      <button type="submit" class="primary">${escapeHtml(t("app.link.claim"))}</button>
    </form>
    <button type="button" class="link have-account">${escapeHtml(t("app.link.haveAccount"))}</button>
    <div class="auth" hidden></div>`;
}

export interface LinkLandingHandlers {
  /** A password was chosen: signed in as the person; show their Event. */
  claimed(session: Session, eventId: string, eventName: string): void;
  /** Signed in with an existing account to link it: link and show the Event. */
  signedInToLink(session: Session): Promise<void>;
  /** Signed in from a used link: just open the app. */
  signedIn(session: Session): void;
}

/** `/link/:code` for someone who isn't signed in. */
export async function renderLinkLanding(
  root: HTMLElement,
  client: ParticipantClient,
  code: string,
  handlers: LinkLandingHandlers,
): Promise<void> {
  root.innerHTML = `<main class="login"><div class="login-card"><p class="loading">${escapeHtml(t("app.loading"))}</p></div></main>`;
  const card = root.querySelector<HTMLElement>(".login-card")!;
  let state: LinkState;
  try {
    state = await loadLink(client, code);
  } catch (caught) {
    card.innerHTML = `<p class="error"></p>`;
    card.querySelector(".error")!.textContent = caught instanceof Error ? caught.message : String(caught);
    return;
  }
  card.innerHTML = linkLandingHtml(state, null);
  if (state.kind === "invalid") {
    return;
  }
  const { link } = state;
  const auth = card.querySelector<HTMLElement>(".auth");
  const showSignIn = (onSignedIn: (session: Session) => void | Promise<void>) => {
    if (!auth) return;
    auth.hidden = false;
    renderAuthPanel(auth, client, onSignedIn, "sign-in");
    const username = auth.querySelector<HTMLInputElement>('form[data-mode="sign-in"] input[name="username"]');
    if (username && state.kind === "has-account") {
      username.value = link.username;
      auth.querySelector<HTMLInputElement>('form[data-mode="sign-in"] input[name="password"]')?.focus();
    }
  };

  if (state.kind === "used") {
    card.querySelector<HTMLButtonElement>("button.sign-in")!.addEventListener("click", () => {
      card.innerHTML = `<div class="auth"></div>`;
      renderAuthPanel(card.querySelector<HTMLElement>(".auth")!, client, handlers.signedIn, "sign-in");
    });
    return;
  }
  if (state.kind === "has-account") {
    showSignIn(handlers.signedInToLink);
    return;
  }

  const haveAccount = card.querySelector<HTMLButtonElement>("button.have-account")!;
  haveAccount.addEventListener("click", () => {
    haveAccount.hidden = true;
    showSignIn(handlers.signedInToLink);
  });
  const form = card.querySelector<HTMLFormElement>("form.claim")!;
  const error = form.querySelector<HTMLElement>(".error")!;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const password = String(data.get("password") ?? "");
    error.hidden = true;
    if (password !== String(data.get("repeat") ?? "")) {
      error.textContent = t("app.link.passwordsDiffer");
      error.hidden = false;
      return;
    }
    const button = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    button.disabled = true;
    const username = String(data.get("username") ?? "").trim();
    void client
      .claimParticipantLink(code, username ? { username, password } : { password })
      .then((result) => handlers.claimed(result.session, result.eventId, link.eventName))
      .catch((caught: unknown) => {
        const failure = linkFailure(caught, translate);
        error.textContent = failure.kind === "refused" ? failure.message : t("app.signInFailed");
        error.hidden = false;
        button.disabled = false;
      });
  });
}

/**
 * Links the signed-in account to the person of the code and lands on the Event.
 * Returns false when it didn't: refused (the reason is toasted) or the login expired (sign-in is shown).
 */
export async function linkAccount(context: AppContext, code: string): Promise<boolean> {
  try {
    const result = await context.client.linkParticipant(code);
    context.toast(linkedMessage(result, translate));
    context.navigate({ name: "event-day", eventId: result.eventId }, true);
    return true;
  } catch (caught) {
    const failure = linkFailure(caught, translate);
    if (failure.kind === "session-expired") {
      // Back to sign-in; the address bar still holds /link/<code>, so the landing comes back.
      context.sessionExpired();
      return false;
    }
    context.toast(failure.message);
    return false;
  }
}

/** `/link/:code` for a signed-in person: the Event, the person, and "Link to my account". */
export async function renderLinkScreen(container: HTMLElement, context: AppContext, code: string): Promise<void> {
  const state = await loadLink(context.client, code);
  const name = context.client.currentSession()?.user.name ?? "";
  container.innerHTML = `<div class="panel">${linkLandingHtml(state, name)}</div>`;
  const button = container.querySelector<HTMLButtonElement>("button.link-account");
  button?.addEventListener("click", async () => {
    button.disabled = true;
    if (!(await linkAccount(context, code))) {
      button.disabled = false;
    }
  });
  container.querySelector<HTMLButtonElement>("button.not-you")?.addEventListener("click", () => {
    // Sign out but stay on the link: the signed-out landing offers a password or another account.
    void context.client.logout().then(() => context.sessionExpired());
  });
}
