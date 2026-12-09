import type { RandomSource } from "../random/random";
import { pickOne } from "../random/random";
import { alivePlayers, findPlayer, sortBySeat } from "../game/helpers";
import type { GameState, VoteOutcome, VoteResult, VoteRound } from "../game/types";

/** 投票を始める（1 回目は生存者全員が候補。決選投票は同数の人だけ）。 */
export function startVoteRound(state: GameState, round: number, candidates: string[]): VoteRound {
  return {
    dayNumber: state.dayNumber,
    round,
    candidates: sortBySeat(state, candidates),
    votes: {},
  };
}

/** 投票者が選べる相手（席順）。 */
export function voteOptions(state: GameState, voterId: string): string[] {
  const round = state.voting;
  if (round === null) return [];
  return round.candidates.filter(
    (id) =>
      findPlayer(state, id)?.alive === true &&
      (state.settings.voting.allowSelfVote || id !== voterId),
  );
}

/**
 * 集計する（P-05 / D-027）。
 * - 投票しなかった生存者は棄権として扱う。全員が棄権なら処刑なし。
 * - 最多票が 1 人ならその人を処刑。
 * - 同数なら、1 回目かつ決選投票ありの設定なら決選投票へ。それ以外はランダムで処刑。
 */
export function tallyVotes(
  state: GameState,
  random: RandomSource,
): Omit<VoteOutcome, "deaths" | "method"> {
  const round = state.voting;
  if (round === null) throw new Error("no voting round");
  const votes = alivePlayers(state)
    .map((p) => ({ voterId: p.id, targetId: round.votes[p.id] ?? null }))
    .sort(
      (a, b) =>
        (findPlayer(state, a.voterId)?.seat ?? 0) - (findPlayer(state, b.voterId)?.seat ?? 0),
    );

  const tally: Record<string, number> = {};
  for (const { targetId } of votes) {
    if (targetId === null || !round.candidates.includes(targetId)) continue;
    tally[targetId] = (tally[targetId] ?? 0) + 1;
  }

  const counts = Object.values(tally);
  let result: VoteResult;
  if (counts.length === 0) {
    result = { type: "NO_EXECUTION" };
  } else {
    const max = Math.max(...counts);
    const top = sortBySeat(
      state,
      Object.entries(tally)
        .filter(([, n]) => n === max)
        .map(([id]) => id),
    );
    if (top.length === 1) {
      result = { type: "EXECUTED", playerId: top[0] as string, byRandom: false };
    } else if (round.round === 1 && state.settings.voting.runoff) {
      result = { type: "RUNOFF", candidates: top };
    } else {
      result = { type: "EXECUTED", playerId: pickOne(random, top), byRandom: true };
    }
  }
  return { dayNumber: round.dayNumber, round: round.round, votes, tally, result };
}
