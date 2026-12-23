import type { BoutChatMessageView, BoutChatView, CompetitionBoardView } from "@hema/ui";
import { ApiSession, type AuthResponse, type Session as ApiSessionState } from "@hema/api-session";
import type {
  Account,
  BoutView,
  Club,
  CompetitionDetail,
  CompetitionParticipant,
  DayArena,
  DayArenas,
  DayBracket,
  EventResults,
  PublicEvent,
  DayEvent,
  DayMatchDetail,
  DayMe,
  DayRing,
  DayTimeline,
  Desk,
  DeskParticipant,
  CheckResult,
  CheckTileKey,
  DoorParticipantInput,
  DoorParticipantResult,
  PersonSearchResult,
  DutyCandidate,
  DayDutyRole,
  DayOfficial,
  DayVolunteers,
  AudienceType,
  Inbox,
  MessageAnswer,
  MessageAudience,
  SentMessage,
  SentMessageDetail,
  ScreenChoice,
  ScreenControl,
  ScreenShowResult,
  EventAction,
  EventDayEvent,
  GoLiveChecklist,
  HistoryBout,
  InvitePreview,
  JoinableCompetition,
  Language,
  LiveTournamentFighterView,
  LiveTournamentSummary,
  LeaveResult,
  MeHome,
  ParticipantLink,
  ParticipantLinkResult,
  ParticipantUser,
  SignUpInput,
  SignupResult,
  StandingRow,
} from "./api-types";
import type { CorrectionExchange, MatchAction } from "./mappers/match-control";

export { ApiError, SessionExpiredError } from "@hema/api-session";

export type Session = ApiSessionState<ParticipantUser>;

const SESSION_KEY = "hema-competition.session";

const e = encodeURIComponent;

/** The participant app's API. Tokens and the shared refresh live in `@hema/api-session`, as in the admin app. */
export class ParticipantClient {
  readonly #api: ApiSession<ParticipantUser>;

  constructor(baseUrl: string, storage: Storage = localStorage) {
    this.#api = new ApiSession<ParticipantUser>({
      baseUrl,
      storage,
      storageKey: SESSION_KEY,
      toUser: (user) => ({ id: user.id, name: user.name, language: user.language === "nl" ? "nl" : "en", clubId: user.clubId ?? null }),
    });
  }

  /** The session itself, for a hosted screen of another app (ring mode) to share. */
  get apiSession(): ApiSession<ParticipantUser> {
    return this.#api;
  }

  currentSession(): Session | null {
    return this.#api.current();
  }

  async login(username: string, password: string): Promise<Session> {
    return this.#api.store(await this.#send<AuthResponse>("POST", "/auth/login", { username, password, rememberMe: true }, false));
  }

  /** Creates the account (signed in straight away), then saves the chosen language on it. */
  async signUp(input: SignUpInput): Promise<Session> {
    const { language, ...account } = input;
    this.#api.store(await this.#send<AuthResponse>("POST", "/auth/register", account, false));
    // The account exists now; a failed language save shouldn't undo the sign-up. The app still uses the choice.
    await this.setLanguage(language).catch(() => undefined);
    this.#api.update({ language });
    return this.#api.current()!;
  }

  /** Claims a linking code by choosing a password (signed out; 409 HAS_ACCOUNT when the person has one): signs in. */
  async claimParticipantLink(
    code: string,
    input: { username?: string; password: string },
  ): Promise<{ session: Session; eventId: string; eventParticipantId: string }> {
    const response = await this.#send<AuthResponse & { eventId: string; eventParticipantId: string }>(
      "POST", `/participant-links/${e(code)}/claim`, input, false,
    );
    const { eventId, eventParticipantId, ...auth } = response;
    return { session: this.#api.store(auth), eventId, eventParticipantId };
  }

  logout(): Promise<void> {
    return this.#api.logout();
  }

  async setLanguage(language: Language): Promise<void> {
    await this.#send<Account>("PATCH", "/auth/me", { language });
    this.#api.update({ language });
  }

  me = () => this.#send<Account>("GET", "/auth/me");
  home = () => this.#send<MeHome>("GET", "/me/home");
  /** Signs the fighter up; an invite code lets them past the competition's scope. */
  signup = (competitionId: string, inviteCode?: string) =>
    this.#send<SignupResult>("POST", `/competitions/${e(competitionId)}/signup`, inviteCode ? { inviteCode } : {});
  /** Leaves a competition, or withdraws a sign-up that is still waiting for the organiser. */
  leave = (competitionId: string) => this.#send<LeaveResult>("DELETE", `/competitions/${e(competitionId)}/signup`);
  joinable = () => this.#send<JoinableCompetition[]>("GET", "/me/joinable");
  liveTournaments = async () => (await this.#send<{ tournaments: LiveTournamentSummary[] }>("GET", "/me/live-tournaments")).tournaments;
  liveTournamentFighterView = (id: string) => this.#send<LiveTournamentFighterView>("GET", `/live-tournaments/${e(id)}/fighter-view`);
  pushPublicKey = async () => (await this.#send<{ publicKey: string }>("GET", "/push/vapid-public-key", undefined, false)).publicKey;
  savePushSubscription = (subscription: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
    this.#send<{ ok: boolean }>("POST", "/me/push-subscriptions", { subscription });
  removePushSubscription = (endpoint: string) => this.#send<{ ok: boolean }>("DELETE", "/me/push-subscriptions", { endpoint });
  competition = (id: string) => this.#send<CompetitionDetail>("GET", `/competitions/${e(id)}`);
  participants = (id: string) => this.#send<CompetitionParticipant[]>("GET", `/competitions/${e(id)}/participants`);
  standings = (id: string) => this.#send<StandingRow[]>("GET", `/competitions/${e(id)}/standings`);
  boutHistory = (id: string) => this.#send<HistoryBout[]>("GET", `/competitions/${e(id)}/bout-history`);
  /** The bout as this fighter may see it (the server leaves out other people's warnings and objection reasons). */
  boutView = (competitionId: string, boutId: string) =>
    this.#send<BoutView>("GET", `/competitions/${e(competitionId)}/bouts/${e(boutId)}/view`);
  approveBout = (boutId: string) => this.#send<unknown>("POST", `/bouts/${e(boutId)}/approval`, {});
  objectToBout = (boutId: string, reason: string) => this.#send<unknown>("POST", `/bouts/${e(boutId)}/objection`, { reason });
  withdrawObjection = (boutId: string) => this.#send<unknown>("POST", `/bouts/${e(boutId)}/objection/withdrawal`, {});
  /** Approval later, in the app: the fighters aren't there to approve on the spot. */
  approveAsReferee = (boutId: string) =>
    this.#send<unknown>("POST", `/bouts/${e(boutId)}/referee-approval`, { fightersApprovedOnSpot: { A: false, B: false } });
  /** The competition's board: public posts, plus participant posts for its participants. */
  board = (competitionId: string) => this.#send<CompetitionBoardView>("GET", `/competitions/${e(competitionId)}/board`);
  /** The bout's private chat; 404 for anyone who isn't in the bout. */
  boutChat = (boutId: string) => this.#send<BoutChatView>("GET", `/bouts/${e(boutId)}/chat`);
  postChatMessage = (boutId: string, body: string) => this.#send<BoutChatMessageView>("POST", `/bouts/${e(boutId)}/chat`, { body });
  invite = (code: string) => this.#send<InvitePreview>("GET", `/invites/${e(code)}`, undefined, false);
  clubs = () => this.#send<Club[]>("GET", "/clubs", undefined, false);
  /** The person and Event behind a linking code (public; 404 LINK_NOT_FOUND for an unknown or replaced code). */
  participantLink = (code: string) => this.#send<ParticipantLink>("GET", `/participant-links/${e(code)}`, undefined, false);
  /** Links the signed-in account to the code's participant (410 LINK_USED, 409 ALREADY_PARTICIPANT / LINKED_TO_OTHER_ACCOUNT). */
  linkParticipant = (code: string) => this.#send<ParticipantLinkResult>("POST", `/participant-links/${e(code)}/link`);
  /** The Events (planned, checking in or live) the signed-in person takes part in, with their roles there. */
  eventDay = async () => (await this.#send<{ events: EventDayEvent[] }>("GET", "/me/event-day")).events;
  /** The rings this person may keep score on; empty while the Event is not live. */
  dayRings = async (eventId: string) => (await this.#send<{ rings: DayRing[] }>("GET", `/events/${e(eventId)}/rings`)).rings;
  /** Event-day overviews (403 NOT_IN_EVENT without a place in the Event). */
  dayArenas = (eventId: string) => this.#send<DayArenas>("GET", `/events/${e(eventId)}/day/arenas`);
  dayTimeline = (eventId: string) => this.#send<DayTimeline>("GET", `/events/${e(eventId)}/day/timeline`);
  dayArena = (eventId: string, arenaId: string) => this.#send<DayArena>("GET", `/events/${e(eventId)}/day/arenas/${e(arenaId)}`);
  dayResults = (eventId: string) => this.#send<EventResults>("GET", `/events/${e(eventId)}/day/results`);
  /** For everyone, also signed out; 404 when the Event has no public page. */
  publicEvent = (eventId: string) => this.#send<PublicEvent>("GET", `/public/events/${e(eventId)}`, undefined, false);
  dayBracket = (eventId: string, tournamentId: string) =>
    this.#send<DayBracket>("GET", `/events/${e(eventId)}/day/tournaments/${e(tournamentId)}/bracket`);
  dayMe = (eventId: string) => this.#send<DayMe>("GET", `/events/${e(eventId)}/day/me`);
  /** The result for everyone; full detail (exchanges, warnings, corrections) for own matches and officials. */
  dayMatch = (eventId: string, matchId: string) => this.#send<DayMatchDetail>("GET", `/events/${e(eventId)}/day/matches/${e(matchId)}`);
  /** Changes to a match by head referees and admins; each answers with the match as it is now. */
  correctDayMatch = (eventId: string, matchId: string, input: { exchanges: CorrectionExchange[]; warningsLeft: number; warningsRight: number; reason: string }) =>
    this.#send<DayMatchDetail>("POST", `/events/${e(eventId)}/day/matches/${e(matchId)}/correction`, input);
  changeDayMatch = (eventId: string, matchId: string, action: Exclude<MatchAction, "correct">, input: Record<string, string>) =>
    this.#send<DayMatchDetail>("POST", `/events/${e(eventId)}/day/matches/${e(matchId)}/${action}`, input);
  dutyCandidates = async (eventId: string, dutyId: string) =>
    (await this.#send<{ candidates: DutyCandidate[] }>("GET", `/events/${e(eventId)}/day/duties/${e(dutyId)}/candidates`)).candidates;
  /** `agreed`: said yes in person; otherwise they are asked. */
  replaceDuty = (eventId: string, dutyId: string, userId: string, agreed: boolean) =>
    this.#send<DayOfficial>("POST", `/events/${e(eventId)}/day/duties/${e(dutyId)}/replace`, { userId, agreed });
  dayVolunteers = (eventId: string) => this.#send<DayVolunteers>("GET", `/events/${e(eventId)}/day/volunteers`);
  phaseCandidates = async (eventId: string, phaseId: string, role: DayDutyRole) =>
    (await this.#send<{ candidates: DutyCandidate[] }>("GET", `/events/${e(eventId)}/day/phases/${e(phaseId)}/candidates?role=${role}`)).candidates;
  addDuty = (eventId: string, phaseId: string, input: { userId: string; role: DayDutyRole; agreed: boolean }) =>
    this.#send<DayOfficial>("POST", `/events/${e(eventId)}/day/phases/${e(phaseId)}/duties`, input);
  askPhase = (eventId: string, phaseId: string) => this.#send<{ asked: number }>("POST", `/events/${e(eventId)}/day/phases/${e(phaseId)}/ask`, {});
  askDuty = (eventId: string, dutyId: string) => this.#send<DayOfficial>("POST", `/events/${e(eventId)}/day/duties/${e(dutyId)}/ask`, {});
  recordDutyAnswer = (eventId: string, dutyId: string, answer: MessageAnswer) =>
    this.#send<DayOfficial>("POST", `/events/${e(eventId)}/day/duties/${e(dutyId)}/answer`, { answer });
  /** The person's own messages. */
  inbox = () => this.#send<Inbox>("GET", "/me/event-messages");
  markMessagesSeen = (ids: string[]) => this.#send<unknown>("POST", "/me/event-messages/seen", { ids });
  answerMessage = (id: string, answer: MessageAnswer) => this.#send<Inbox>("POST", `/me/event-messages/${e(id)}/answer`, { answer });
  /** Writing messages: Event admins and the volunteer coordinator. */
  messageAudiences = async (eventId: string) => (await this.#send<{ audiences: MessageAudience[] }>("GET", `/events/${e(eventId)}/day/audiences`)).audiences;
  sentMessages = async (eventId: string) => (await this.#send<{ messages: SentMessage[] }>("GET", `/events/${e(eventId)}/day/messages`)).messages;
  sentMessage = (eventId: string, messageId: string) => this.#send<SentMessageDetail>("GET", `/events/${e(eventId)}/day/messages/${e(messageId)}`);
  sendMessage = (eventId: string, input: { audience: { type: AudienceType; id: string | null }; body: string; question: boolean }) =>
    this.#send<SentMessageDetail>("POST", `/events/${e(eventId)}/day/messages`, input);
  recordMessageAnswer = (eventId: string, messageId: string, recipientId: string, answer: MessageAnswer) =>
    this.#send<SentMessageDetail>("POST", `/events/${e(eventId)}/day/messages/${e(messageId)}/recipients/${e(recipientId)}/answer`, { answer });
  /** The director and Event admins: what the display screens show. */
  screens = (eventId: string) => this.#send<ScreenControl>("GET", `/events/${e(eventId)}/screens`);
  showOnScreens = (eventId: string, screenIds: string[], choice: ScreenChoice) =>
    this.#send<ScreenShowResult>("POST", `/events/${e(eventId)}/screens/show`, { screenIds, ...choice });
  /** Event admins: the Event's status and the time slots. */
  event = (eventId: string) => this.#send<DayEvent>("GET", `/events/${e(eventId)}`);
  goLiveChecklist = (eventId: string) => this.#send<GoLiveChecklist>("GET", `/events/${e(eventId)}/go-live-checklist`);
  transitionEvent = (eventId: string, action: EventAction, reason?: string) =>
    this.#send<unknown>("POST", `/events/${e(eventId)}/transitions`, { action, ...(reason ? { reason } : {}) });
  setCurrentSlot = (eventId: string, slotId: string, reason: string) =>
    this.#send<unknown>("POST", `/events/${e(eventId)}/day/slots/${e(slotId)}/current`, { reason });
  /** The slot starts this many minutes from now, later ones follow; null = back to its planned time. */
  shiftSlot = (eventId: string, slotId: string, startInMinutes: number | null, reason: string) =>
    this.#send<unknown>("POST", `/events/${e(eventId)}/day/slots/${e(slotId)}/shift`, { startInMinutes, reason });
  withdrawParticipant = (eventId: string, participantId: string, undo = false) =>
    this.#send<unknown>("POST", `/events/${e(eventId)}/day/participants/${e(participantId)}/${undo ? "undo-withdrawal" : "withdraw"}`);
  /** The check-in desk and gear check data (403 NO_DESK_ACCESS without a desk role). */
  desk = (eventId: string) => this.#send<Desk>("GET", `/events/${e(eventId)}/desk`);
  /** 409 CHECK_IN_CLOSED outside CHECK_IN/LIVE, PARTICIPANT_WITHDRAWN for a withdrawn person. */
  checkIn = (participantId: string) => this.#send<DeskParticipant>("POST", `/event-participants/${e(participantId)}/check-in`);
  undoCheckIn = (participantId: string) => this.#send<DeskParticipant>("DELETE", `/event-participants/${e(participantId)}/check-in`);
  /** Records a tile green or red (409 CHECK_NOT_APPLICABLE when the tile no longer applies). */
  setCheck = (participantId: string, key: CheckTileKey, result: CheckResult, note?: string | null) =>
    this.#send<DeskParticipant>("PUT", `/event-participants/${e(participantId)}/checks`, { ...key, result, note: note ?? null });
  /** Back to grey (not checked). */
  clearCheck = (participantId: string, key: CheckTileKey) =>
    this.#send<DeskParticipant>("DELETE", `/event-participants/${e(participantId)}/checks`, key);
  /** Adds and checks in a person at the door (409 DOOR_ADDS_CLOSED, TOURNAMENT_CLOSED_FOR_DOOR, PARTICIPANT_EXISTS). */
  addAtDoor = (eventId: string, input: DoorParticipantInput) =>
    this.#send<DoorParticipantResult>("POST", `/events/${e(eventId)}/door-participants`, input);
  /** People by name or username (at least two characters), e.g. to add an existing person at the door. */
  peopleSearch = (query: string) => this.#send<PersonSearchResult[]>("GET", `/people?q=${e(query)}`);

  #send<T>(method: string, path: string, body?: unknown, authenticated = true): Promise<T> {
    return this.#api.send<T>(method, path, body, authenticated);
  }
}
