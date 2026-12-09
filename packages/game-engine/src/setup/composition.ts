import type { RandomSource } from "../random/random";
import { shuffle } from "../random/random";
import { LINKED_PAIR_TAG, ROLE_IDS, WEREWOLF_TAG } from "../rules/preset";
import type { RuleSet } from "../rules/types";

/** 役職 ID → 人数。 */
export type RoleCounts = Record<string, number>;

/**
 * 人数に応じたおすすめ配役（P-27）。表にない 3 人は最小構成、13 人以上は人狼を人数 ÷ 4 にする。
 * 3 人未満は開始できる配役がないので null。
 */
export function recommendedComposition(playerCount: number): RoleCounts | null {
  if (!Number.isInteger(playerCount) || playerCount < 3) return null;
  const r = ROLE_IDS;
  const table: Record<number, Partial<Record<keyof typeof ROLE_IDS, number>>> = {
    3: { werewolf: 1, seer: 1 },
    4: { werewolf: 1, seer: 1 },
    5: { werewolf: 1, seer: 1, knight: 1 },
    6: { werewolf: 1, seer: 1, knight: 1, madman: 1 },
    7: { werewolf: 2, seer: 1, knight: 1 },
    8: { werewolf: 2, seer: 1, knight: 1, medium: 1 },
    9: { werewolf: 2, seer: 1, knight: 1, medium: 1, madman: 1 },
    10: { werewolf: 2, seer: 1, knight: 1, medium: 1, madman: 1, witch: 1 },
    11: { werewolf: 3, seer: 1, knight: 1, medium: 1, madman: 1, witch: 1 },
    12: { werewolf: 3, seer: 1, knight: 1, medium: 1, madman: 1, witch: 1, lover: 2 },
  };
  const base = table[playerCount] ?? {
    werewolf: Math.floor(playerCount / 4),
    seer: 1,
    knight: 1,
    medium: 1,
    madman: 1,
    witch: 1,
    lover: 2,
  };
  const counts: RoleCounts = {};
  let assigned = 0;
  for (const [key, n] of Object.entries(base)) {
    if (n === undefined || n === 0) continue;
    counts[r[key as keyof typeof ROLE_IDS]] = n;
    assigned += n;
  }
  counts[r.villager] = playerCount - assigned;
  return counts;
}

export type CompositionIssue =
  | { code: "TOO_FEW_PLAYERS" }
  | { code: "COUNT_MISMATCH"; expected: number; actual: number }
  | { code: "UNKNOWN_ROLE"; roleId: string }
  | { code: "INVALID_COUNT"; roleId: string }
  | { code: "NO_WEREWOLF" }
  | { code: "WEREWOLVES_NOT_MINORITY" }
  | { code: "LINKED_PAIR_COUNT"; roleId: string };

/**
 * 開始条件（P-26 / P-12）。人数の上限は設けない。
 * - 合計が参加人数と一致する
 * - 人狼が 1 人以上で、人狼の数が人狼以外の数より少ない（開始時点で勝負が決まっていない）
 * - 2 人 1 組の役職（恋人）は 0 人か 2 人
 */
export function validateComposition(
  ruleset: RuleSet,
  playerCount: number,
  counts: RoleCounts,
): CompositionIssue[] {
  const issues: CompositionIssue[] = [];
  if (playerCount < 3) issues.push({ code: "TOO_FEW_PLAYERS" });
  let total = 0;
  let werewolves = 0;
  for (const [roleId, n] of Object.entries(counts)) {
    const role = ruleset.roles.find((r) => r.id === roleId);
    if (role === undefined) {
      issues.push({ code: "UNKNOWN_ROLE", roleId });
      continue;
    }
    if (!Number.isInteger(n) || n < 0) {
      issues.push({ code: "INVALID_COUNT", roleId });
      continue;
    }
    total += n;
    if (role.tags.includes(WEREWOLF_TAG)) werewolves += n;
    if (role.tags.includes(LINKED_PAIR_TAG) && n !== 0 && n !== 2) {
      issues.push({ code: "LINKED_PAIR_COUNT", roleId });
    }
  }
  if (total !== playerCount) {
    issues.push({ code: "COUNT_MISMATCH", expected: playerCount, actual: total });
  }
  if (werewolves === 0) issues.push({ code: "NO_WEREWOLF" });
  else if (werewolves >= total - werewolves) issues.push({ code: "WEREWOLVES_NOT_MINORITY" });
  return issues;
}

export interface RoleAssignment {
  /** プレイヤー ID → 役職 ID。 */
  roles: Record<string, string>;
  /** 2 人 1 組の役職で結び付いたプレイヤーの組（恋人。D-008）。 */
  links: [string, string][];
}

/** 配役をランダムに配る。事前に validateComposition で検証しておくこと。 */
export function assignRoles(
  ruleset: RuleSet,
  playerIds: readonly string[],
  counts: RoleCounts,
  random: RandomSource,
): RoleAssignment {
  const deck: string[] = [];
  for (const [roleId, n] of Object.entries(counts)) {
    for (let i = 0; i < n; i++) deck.push(roleId);
  }
  if (deck.length !== playerIds.length) throw new Error("composition does not match players");
  const shuffled = shuffle(random, deck);
  const roles: Record<string, string> = {};
  playerIds.forEach((id, i) => {
    roles[id] = shuffled[i] as string;
  });
  const links: [string, string][] = [];
  for (const role of ruleset.roles) {
    if (!role.tags.includes(LINKED_PAIR_TAG)) continue;
    const members = playerIds.filter((id) => roles[id] === role.id);
    if (members.length === 2) links.push([members[0] as string, members[1] as string]);
  }
  return { roles, links };
}
