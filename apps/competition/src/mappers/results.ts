import type { PublicEvent, RankingRow } from "../api-types";

/** Rankings longer than this fold the rest away. */
export const TOP_PLACES = 8;

/** The first places and the rest; never splits fighters who share a place. */
export function splitRanking(rows: readonly RankingRow[]): { top: RankingRow[]; rest: RankingRow[] } {
  let cut = Math.min(TOP_PLACES, rows.length);
  while (cut < rows.length && rows[cut]!.place === rows[cut - 1]!.place) cut += 1;
  return { top: rows.slice(0, cut), rest: rows.slice(cut) };
}

/** A search for the venue in Google Maps (a phone opens its maps app); null without an address. */
export function mapUrl(event: Pick<PublicEvent, "venueName" | "address">): string | null {
  if (!event.address) return null;
  const query = [event.venueName, event.address].filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
