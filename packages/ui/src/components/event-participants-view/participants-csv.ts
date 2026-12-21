import type { ApiEventParticipant } from "@hema/event-admin-api";

/** The column headings of the export, in order (Decision 6 of the event-day app phase 3 plan). */
export interface ParticipantsCsvLabels {
  name: string;
  username: string;
  club: string;
  status: string;
  link: string;
  /** The status in words, e.g. "Confirmed". */
  statusLabel(status: ApiEventParticipant["status"]): string;
}

/** The byte order mark, so spreadsheet programs open the file as UTF-8. */
const BOM = "\uFEFF";

function quote(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

/** The participant's single-use linking link, or "" when there is no code (not an Event admin). */
export function participantLinkUrl(base: string, code: string | null | undefined): string {
  if (!code) return "";
  return `${base.replace(/\/+$/, "")}/link/${encodeURIComponent(code)}`;
}

/**
 * The participants as CSV: columns name, username, club, status, link; UTF-8 with BOM, comma separated, every field
 * quoted, CRLF line ends. Withdrawn participants are included with their status.
 */
export function participantsCsv(
  participants: readonly ApiEventParticipant[],
  options: { linkBase: string; clubs: ReadonlyMap<string, string>; labels: ParticipantsCsvLabels },
): string {
  const { labels, clubs, linkBase } = options;
  const lines = [[labels.name, labels.username, labels.club, labels.status, labels.link]];
  for (const participant of participants) {
    lines.push([
      participant.user.name || participant.user.username,
      participant.user.username,
      participant.user.clubId ? clubs.get(participant.user.clubId) ?? "" : "",
      labels.statusLabel(participant.status),
      participantLinkUrl(linkBase, participant.linkCode),
    ]);
  }
  return BOM + lines.map((fields) => fields.map(quote).join(",")).join("\r\n") + "\r\n";
}

/** A file name from the Event's name: `<event-name>-participants.csv`, without characters file systems refuse. */
export function participantsCsvFileName(eventName: string): string {
  const printable = [...eventName].map((character) => (character.charCodeAt(0) < 32 ? " " : character)).join("");
  const safe = printable.replace(/[\\/:*?"<>|]+/g, " ").trim().replace(/\s+/g, "-");
  return `${safe || "event"}-participants.csv`;
}
