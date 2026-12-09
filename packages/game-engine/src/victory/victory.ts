import { findRole } from "../rules/ruleset";
import type { RuleSet, WinConditionDefinition } from "../rules/types";
import type { GameResult, PlayerState } from "../game/types";

/**
 * 勝敗判定（P-08 / D-008）。決まっていなければ null。
 * 1. 生存者 0 人なら引き分け。
 * 2. winConditionOrder の順に、通常の勝利条件（TAG_ELIMINATED / TAG_PARITY）を調べる。
 * 3. 勝利が決まったら、STEAL_IF_ALIVE（恋人）の役職の生存者がいれば勝利を奪う。
 * 勝者はその陣営の全員（死亡者を含む）。
 */
export function evaluateVictory(
  ruleset: RuleSet,
  players: readonly PlayerState[],
): GameResult | null {
  const alive = players.filter((p) => p.alive);
  if (alive.length === 0) return { winnerFactionId: null, winConditionId: null, winners: [] };

  const conditions = ruleset.winConditionOrder
    .map((id) => ruleset.winConditions.find((c) => c.id === id))
    .filter((c): c is WinConditionDefinition => c !== undefined);

  const hasTag = (p: PlayerState, tag: string) => findRole(ruleset, p.roleId).tags.includes(tag);

  let base: WinConditionDefinition | null = null;
  for (const condition of conditions) {
    if (condition.type === "TAG_ELIMINATED") {
      if (!alive.some((p) => hasTag(p, condition.tag))) {
        base = condition;
        break;
      }
    } else if (condition.type === "TAG_PARITY") {
      const tagged = alive.filter((p) => hasTag(p, condition.tag)).length;
      if (tagged >= alive.length - tagged) {
        base = condition;
        break;
      }
    }
  }
  if (base === null) return null;

  let winning: WinConditionDefinition = base;
  for (const condition of conditions) {
    if (condition.type === "STEAL_IF_ALIVE" && alive.some((p) => p.roleId === condition.roleId)) {
      winning = condition;
      break;
    }
  }

  const faction = ruleset.factions.find((f) => f.winConditionIds.includes(winning.id));
  const winnerFactionId = faction?.id ?? null;
  const winners = players
    .filter((p) => {
      const role = findRole(ruleset, p.roleId);
      return role.factionId === winnerFactionId || role.winConditionIds.includes(winning.id);
    })
    .map((p) => p.id);
  return { winnerFactionId, winConditionId: winning.id, winners };
}
