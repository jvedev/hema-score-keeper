/**
 * The final ranking of a tournament, computed from its results (event lifecycle spec 3.9): places 1–2 from the
 * final, 3–4 from the bronze final (without one both semi-final losers share 3rd), the losers of an earlier round
 * share the first place of that round, and whoever did not reach the bracket follows in seeding order.
 *
 * A place is given as soon as it is certain: a round's losers when that round is decided, the pool fighters when the
 * bracket has been filled.
 */

export interface FinalRankingMatch {
  /** 0 = first round; the last round holds the final (and the bronze match). */
  round: number;
  kind: "MAIN" | "BRONZE";
  entryAId: string | null;
  entryBId: string | null;
  winnerEntryId: string | null;
}

export interface FinalRankingInput {
  /** The tournament has a bracket, filled or not; without one the pools decide. */
  hasBracket: boolean;
  bracket: readonly FinalRankingMatch[];
  /** Per pool stage, the last one first: its fighters best first, and whether all its matches are finished. */
  pools: ReadonlyArray<{ finished: boolean; order: readonly string[] }>;
  /** Fighters who left the tournament: a match between two of them is decided without a winner. */
  gone: ReadonlySet<string>;
  /** Fighters who get no place; the places below them close up. */
  unplaced: ReadonlySet<string>;
}

export interface FinalRankingRow {
  entryId: string;
  /** Shared by fighters who lost in the same round. */
  place: number;
}

export interface FinalRanking {
  /** Everybody who gets a place has one. */
  complete: boolean;
  rows: FinalRankingRow[];
}

/** Fighters who end at the same place; `certain` once nothing can change it any more. */
interface Group {
  entryIds: string[];
  certain: boolean;
}

const fightersOf = (match: FinalRankingMatch) => [match.entryAId, match.entryBId].filter((id): id is string => id !== null);

function bracketGroups(matches: readonly FinalRankingMatch[], gone: ReadonlySet<string>): Group[] {
  const main = matches.filter((match) => match.kind === "MAIN");
  const lastRound = Math.max(...main.map((match) => match.round));
  const placed = new Set<string>();
  const groups: Group[] = [];
  const add = (entryIds: readonly (string | null)[], certain: boolean) => {
    const fresh = [...new Set(entryIds)].filter((id): id is string => id !== null && !placed.has(id));
    for (const id of fresh) placed.add(id);
    if (fresh.length > 0) groups.push({ entryIds: fresh, certain });
  };
  const decided = (match: FinalRankingMatch) =>
    match.winnerEntryId !== null || (match.entryAId !== null && match.entryBId !== null && gone.has(match.entryAId) && gone.has(match.entryBId));
  /** The winner before the loser; one group while the match is open, or when both left. */
  const addMatch = (match: FinalRankingMatch) => {
    if (match.winnerEntryId === null) {
      add(fightersOf(match), decided(match));
      return;
    }
    add([match.winnerEntryId], true);
    add(fightersOf(match), true);
  };

  for (let round = lastRound; round >= 0; round -= 1) {
    const inRound = main.filter((match) => match.round === round);
    if (round === lastRound) {
      inRound.forEach(addMatch);
      const semiFinalsDecided = main.filter((match) => match.round === lastRound - 1).every(decided);
      for (const match of matches.filter((candidate) => candidate.kind === "BRONZE")) {
        // After a bye there is one semi-final loser: 3rd without a bronze final, which can never be fought.
        if (semiFinalsDecided && fightersOf(match).length === 1) add(fightersOf(match), true);
        else addMatch(match);
      }
      continue;
    }
    // Whoever is not placed yet lost here (or won and left before the next match).
    add(inRound.flatMap(fightersOf), inRound.every(decided));
  }
  return groups;
}

export function finalRanking(input: FinalRankingInput): FinalRanking {
  const filled = input.bracket.some((match) => fightersOf(match).length > 0);
  const groups = filled ? bracketGroups(input.bracket, input.gone) : [];
  const known = new Set(groups.flatMap((group) => group.entryIds));
  for (const pool of input.pools) {
    for (const entryId of pool.order) {
      if (known.has(entryId)) continue;
      known.add(entryId);
      groups.push({ entryIds: [entryId], certain: pool.finished && (filled || !input.hasBracket) });
    }
  }

  // A final still without fighters: the places above are open, whatever is known below them.
  let complete = !input.hasBracket || (filled && input.bracket.filter((match) => match.kind === "MAIN").every((match) => fightersOf(match).length > 0));
  const rows: FinalRankingRow[] = [];
  let place = 1;
  for (const group of groups) {
    const entryIds = group.entryIds.filter((id) => !input.unplaced.has(id));
    if (entryIds.length === 0) continue;
    if (group.certain) rows.push(...entryIds.map((entryId) => ({ entryId, place })));
    else complete = false;
    place += entryIds.length;
  }
  return { complete: complete && rows.length > 0, rows };
}
