import { describe, expect, it, vi } from "vitest";
import { escapeHtml } from "../../../../packages/ui/src/utils/escape-html";
import type { InboxMessage, SentMessageDetail } from "../api-types";
import { messageToShow } from "../inbox";
import { official, phase } from "../mappers/day-fixtures";

vi.mock("@hema/ui", () => ({
  escapeHtml,
  currentLocale: () => "en-GB",
  qrSvg: () => "",
  t: (key: string, params?: Record<string, string | number>) => (params ? `${key} ${JSON.stringify(params)}` : key),
}));

const { answerHtml, composeHtml, inboxHtml, sentHtml } = await import("./messages");
const { candidateOptionsHtml, officialHtml, volunteersHtml } = await import("./volunteers");
const plain = (html: string) => html.replaceAll("&quot;", '"');

function message(overrides: Partial<InboxMessage> = {}): InboxMessage {
  return {
    id: "m1", eventId: "e1", eventName: "Day", kind: "MESSAGE", title: "Message from <Olaf>", body: "Lunch & more", at: "2026-12-21T10:00:00.000Z", time: "11:00",
    seen: true, answer: null, canAnswer: false, recordedBy: null, arenaId: null, ...overrides,
  };
}

describe("a new message", () => {
  it("is the newest one not seen anywhere and not shown before", () => {
    const messages = [message({ id: "a", seen: false }), message({ id: "b", seen: false }), message({ id: "c" })];
    expect(messageToShow(messages, new Set())).toEqual({ message: messages[0], more: 1 });
    expect(messageToShow(messages, new Set(["a"]))).toEqual({ message: messages[1], more: 0 });
    expect(messageToShow(messages, new Set(["a", "b"]))).toBeNull();
  });
});

describe("the inbox", () => {
  it("shows each message, escaped, marks new ones and links the arena", () => {
    const html = inboxHtml({ active: true, unseen: 1, messages: [message({ seen: false, arenaId: "a1" }), message({ id: "m2" })] });
    expect(html).toContain("Message from &lt;Olaf&gt;");
    expect(html).toContain("Lunch &amp; more");
    expect(html.match(/data-new/g)).toHaveLength(1);
    expect(html).toContain("events/e1/arenas/a1");
    // One Event: no need to name it.
    expect(html).not.toContain(">Day<");
    expect(inboxHtml({ active: true, unseen: 0, messages: [] })).toContain("app.messages.empty");
  });

  it("asks yes or no, and lets the answer be changed while it still counts", () => {
    expect(answerHtml(message())).toBe("");
    const open = answerHtml(message({ canAnswer: true }));
    expect(open).toContain('data-answer="YES" data-message="m1"');
    expect(open).toContain('data-answer="NO" data-message="m1"');
    const no = answerHtml(message({ canAnswer: true, answer: "NO" }));
    expect(no).toContain("app.messages.said.NO");
    expect(no).toContain('data-answer="YES"');
    expect(no).not.toContain('data-answer="NO"');
    expect(answerHtml(message({ answer: "YES", recordedBy: "Vera" }))).toContain("app.messages.recorded.YES");
    expect(answerHtml(message({ answer: "YES" }))).not.toContain("<button");
  });
});

describe("writing messages", () => {
  it("offers the audiences in groups with how many people they reach", () => {
    const html = composeHtml([
      { type: "EVERYONE", id: null, name: null, count: 12 },
      { type: "ROLE", id: "JUDGE", name: null, count: 3 },
      { type: "PERSON", id: "u1", name: "<Anna>", count: 1 },
    ]);
    expect(html).toContain('<option value="0">app.sent.audience.EVERYONE (12)</option>');
    expect(html).toContain('<option value="1">app.eventDay.duty.JUDGE (3)</option>');
    expect(html).toContain('<option value="2">&lt;Anna&gt;</option>');
    expect(html).not.toContain("app.sent.group.arena");
  });

  it("shows who saw and answered; an open answer to a question can be recorded", () => {
    const sent: SentMessageDetail = {
      id: "s1", question: true, body: "Lunch?", audience: { type: "TOURNAMENT", id: "t1", name: "Longsword" }, byName: "Vera", at: "2026-12-21T10:00:00.000Z", time: "11:00",
      total: 3, seen: 1, yes: 1, no: 0,
      recipients: [
        { id: "r1", name: "Anna", hasAccount: true, seen: true, answer: "YES", recordedBy: null },
        { id: "r2", name: "Bob", hasAccount: false, seen: false, answer: null, recordedBy: null },
      ],
    };
    const closed = plain(sentHtml({ messages: [sent], open: null }));
    expect(closed).toContain('app.sent.count.answers {"yes":1,"no":0,"open":2}');
    expect(closed).not.toContain("Anna");
    const open = sentHtml({ messages: [sent], open: sent });
    expect(open).toContain("app.sent.noAccount");
    expect(open.match(/data-record="YES"/g)).toHaveLength(1);
    expect(open).toContain('data-record="YES" data-recipient="r2"');
  });
});

describe("volunteers", () => {
  it("counts confirmations and problems, and asks everybody of a phase only when somebody was not asked", () => {
    const html = plain(volunteersHtml({
      now: "2026-12-21T10:00:00.000Z",
      phases: [
        { ...phase(), officials: [official({ confirmation: { state: "YES" } }), official({ id: "d2", problem: "DECLINED", confirmation: { state: "NO" } })] },
        { ...phase({ id: "ph2" }), officials: [official({ id: "d3" })] },
        { ...phase({ id: "ph3" }), officials: [] },
      ],
    }));
    expect(html).toContain('app.volunteers.confirmed {"confirmed":1,"total":3}');
    expect(html).toContain('app.volunteers.problems {"count":1}');
    expect(html.match(/data-ask-phase/g)).toHaveLength(1);
    expect(html).toContain('data-ask-phase="ph2"');
    expect(html.match(/data-add-official/g)).toHaveLength(3);
    expect(html).toContain("app.control.officials.none");
  });

  it("offers what fits the confirmation, and the proposed person first", () => {
    const yes = officialHtml(official({ confirmation: { state: "YES", recordedBy: "Vera" } }), false);
    expect(yes).toContain('data-said="NO" data-duty="d1"');
    expect(yes).not.toContain('data-said="YES"');
    expect(yes).not.toContain("data-ask");
    const asked = plain(officialHtml(official({ confirmation: { state: "ASKED", openMinutes: 7, seen: true } }), false));
    expect(asked).toContain('app.volunteers.state.seen {"minutes":7}');
    expect(asked).toContain("app.volunteers.askAgain");
    const missing = plain(officialHtml(official({ problem: "NOT_HERE", proposal: { userId: "u9", name: "Petra" } }), false));
    expect(missing).toContain('app.volunteers.replaceBy {"name":"Petra"}');
    expect(missing).toContain("app.volunteers.notHere");
    // Nobody free, and no account to ask in the app.
    const alone = officialHtml(official({ problem: "DECLINED", hasAccount: false, confirmation: { state: "NO" } }), false);
    expect(alone).toContain("app.control.official.nobody");
    expect(alone).not.toContain("data-ask");
    expect(officialHtml(official({ hasAccount: false, confirmation: { state: "ASKED", openMinutes: 3 } }), false)).toContain("app.volunteers.state.inPerson");
    expect(officialHtml(official(), true)).not.toContain("<button");
    expect(candidateOptionsHtml([
      { userId: "u8", name: "Bo", checkedIn: true, prefers: false, duties: 0 }, { userId: "u9", name: "Petra", checkedIn: true, prefers: true, duties: 1 },
    ], "u9")).toContain('<option value="u9" selected>');
  });
});
