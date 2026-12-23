import type { ApiExportBout } from "@hema/event-admin-api";

/** The byte order mark, so spreadsheet programs open the file as UTF-8. */
const BOM = "\uFEFF";

function quote(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

/** Lines as CSV: UTF-8 with BOM, comma separated, every field quoted, CRLF line ends. */
export function csvText(lines: readonly (readonly string[])[]): string {
  return BOM + lines.map((fields) => fields.map(quote).join(",")).join("\r\n") + "\r\n";
}

/** `<event-name>-<what>.csv`, without characters file systems refuse. */
export function csvFileName(eventName: string, what: string): string {
  const printable = [...eventName].map((character) => (character.charCodeAt(0) < 32 ? " " : character)).join("");
  const safe = printable.replace(/[\\/:*?"<>|]+/g, " ").trim().replace(/\s+/g, "-");
  return `${safe || "event"}-${what}.csv`;
}

export function downloadCsv(fileName: string, csv: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.hidden = true;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Give the browser time to start the download before the address is freed.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The export's columns, always in English: another program reads them. */
const BOUT_COLUMNS = [
  "date", "event", "tournament", "stage", "ruleset", "fighterAId", "fighterA", "clubA", "fighterBId", "fighterB", "clubB",
  "scoreA", "scoreB", "result", "decidedBy", "finishedAt",
] as const satisfies readonly (keyof ApiExportBout)[];

export function boutsCsv(bouts: readonly ApiExportBout[]): string {
  return csvText([BOUT_COLUMNS, ...bouts.map((bout) => BOUT_COLUMNS.map((column) => String(bout[column] ?? "")))]);
}
