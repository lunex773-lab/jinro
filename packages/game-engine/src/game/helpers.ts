import type { DomainError, ErrorCode, Result } from "@werewolf-gm/shared";
import { err } from "@werewolf-gm/shared";
import { findRole } from "../rules/ruleset";
import { WEREWOLF_TAG } from "../rules/preset";
import type { RoleDefinition } from "../rules/types";
import type { DeathCause, GameState, PlayerState } from "./types";

export function fail(code: ErrorCode, message: string): Result<never, DomainError> {
  return err({ code, message });
}

export function findPlayer(state: GameState, playerId: string): PlayerState | undefined {
  return state.players.find((p) => p.id === playerId);
}

export function alivePlayers(state: GameState): PlayerState[] {
  return state.players.filter((p) => p.alive);
}

/** 昼の議論を終えるのに必要な賛成の人数（生存者の過半数。P-45）。 */
export function dayEndThreshold(state: GameState): number {
  return Math.floor(alivePlayers(state).length / 2) + 1;
}

export function roleOf(state: GameState, player: PlayerState): RoleDefinition {
  return findRole(state.ruleset, player.roleId);
}

/** 人狼として数えるか（占い・霊媒の結果と勝敗の人数比較に使う）。 */
export function isWerewolf(state: GameState, player: PlayerState): boolean {
  return roleOf(state, player).tags.includes(WEREWOLF_TAG);
}

/** ID を席順に並べる（公開する一覧の順番から処理の順番が分からないようにする）。 */
export function sortBySeat(state: GameState, ids: Iterable<string>): string[] {
  const seat = new Map(state.players.map((p) => [p.id, p.seat]));
  return [...new Set(ids)].sort((a, b) => (seat.get(a) ?? 0) - (seat.get(b) ?? 0));
}

/**
 * 死亡を反映する。2 人 1 組の相手（恋人）が生きていれば後を追う（D-008）。
 * 返す deaths は今回死亡した全員（後追いを含む。席順）。
 */
export function applyDeaths(
  state: GameState,
  causes: ReadonlyMap<string, DeathCause>,
  when: { nightNumber: number | null; dayNumber: number | null },
): { players: PlayerState[]; deaths: string[] } {
  const dying = new Map<string, DeathCause>();
  for (const [id, cause] of causes) {
    if (findPlayer(state, id)?.alive === true) dying.set(id, cause);
  }
  // 後追いの連鎖（今は 2 人 1 組だけなので 1 回で済むが、念のため変化がなくなるまで繰り返す）。
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...dying.keys()]) {
      const partnerId = findPlayer(state, id)?.linkedTo ?? null;
      if (partnerId === null || dying.has(partnerId)) continue;
      if (findPlayer(state, partnerId)?.alive !== true) continue;
      dying.set(partnerId, "LINKED_DEATH");
      changed = true;
    }
  }
  const players = state.players.map((p) => {
    const cause = dying.get(p.id);
    return cause === undefined ? p : { ...p, alive: false, death: { cause, ...when } };
  });
  return { players, deaths: sortBySeat(state, dying.keys()) };
}

/** JSON にそのまま変換できる値の深い複製（ゲーム状態はすべて JSON で表せる）。 */
export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
