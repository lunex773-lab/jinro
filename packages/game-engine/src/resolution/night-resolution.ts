import type { RandomSource } from "../random/random";
import { pickOne } from "../random/random";
import { findAbility } from "../rules/ruleset";
import type { AbilityDefinition, RuleEffect } from "../rules/types";
import { applyDeaths, cloneJson, findPlayer, sortBySeat } from "../game/helpers";
import type { DeathCause, GameState, PrivateResult } from "../game/types";
import { automaticAbilities, investigations, isImmediate } from "../night/tasks";

interface PendingAbility {
  ability: AbilityDefinition;
  /** 使った人（多数決の能力では投票した全員）。 */
  userIds: string[];
  targetIds: string[];
}

/**
 * 夜の解決（P-07）: 保護 → 襲撃 → 毒 → 占い・霊媒の結果 → 恋人の後追い。勝敗は呼び出し側で判定する。
 *
 * - 夜の行動は同時に行われたものとして扱う（その夜に死亡した人の行動も有効）。
 * - 提出されなかった能力は実行しない（UNAS）。
 * - 多数決の能力（人狼の襲撃）は、提出した人の中で最多の相手に決める。同数ならランダム（D-007）。
 */
export function resolveNight(state: GameState, random: RandomSource): GameState {
  const night = state.night;
  if (night === null) return state;
  const nightNumber = night.nightNumber;

  const pending = collectAbilities(state, random);

  // 使用回数は解決時に消費する（D-006 / P-11）。
  const abilityUses = cloneJson(state.abilityUses);
  for (const { ability, userIds } of pending) {
    for (const userId of userIds) {
      const uses = (abilityUses[userId] ??= {});
      uses[ability.id] = (uses[ability.id] ?? 0) + 1;
    }
  }

  const effects = pending
    .flatMap((p) => p.ability.effects.map((effect) => ({ ...p, effect })))
    .sort((a, b) => a.ability.priority - b.ability.priority);

  const protectedIds = new Set<string>();
  const causes = new Map<string, DeathCause>();
  const results: PrivateResult[] = [];
  for (const { ability, userIds, targetIds, effect } of effects) {
    applyEffect(effect, targetIds, protectedIds, causes);
    if (effect.type === "INVESTIGATE" && !isImmediate(state, ability)) {
      for (const userId of userIds) {
        const user = findPlayer(state, userId);
        if (user === undefined) continue;
        // 1 つの能力に INVESTIGATE が複数あっても結果は効果ごとに 1 回だけ作る。
        results.push(
          ...investigations(
            state,
            user,
            { ...ability, effects: [effect] },
            nightNumber,
            targetIds,
            random,
          ),
        );
      }
    }
  }

  // 操作なしで結果が出る能力（霊媒・初日の占い）を、夜明けに結果を出す設定のときにここで作る。
  for (const player of state.players) {
    if (night.tasks[player.id]?.kind === "SPECTATOR") continue;
    for (const ability of automaticAbilities(state, player, nightNumber)) {
      if (isImmediate(state, ability)) continue;
      results.push(...investigations(state, player, ability, nightNumber, [], random));
    }
  }

  const { players, deaths } = applyDeaths(state, causes, { nightNumber, dayNumber: null });

  return {
    ...state,
    players,
    abilityUses,
    previousTargets: cloneJson(night.submissions),
    privateResults: [...state.privateResults, ...results],
    dawn: { nightNumber, deaths },
  };
}

function collectAbilities(state: GameState, random: RandomSource): PendingAbility[] {
  const night = state.night;
  if (night === null) return [];
  const individual: PendingAbility[] = [];
  const majority = new Map<string, { ability: AbilityDefinition; picks: Map<string, string[]> }>();

  // 席順に処理する（同じ優先順位の効果の順番を決めておくため）。
  for (const playerId of sortBySeat(state, Object.keys(night.submissions))) {
    const player = findPlayer(state, playerId);
    const task = night.tasks[playerId];
    if (player === undefined || task?.kind !== "ABILITY") continue;
    for (const [abilityId, targetIds] of Object.entries(night.submissions[playerId] ?? {})) {
      if (!task.abilityIds.includes(abilityId) || targetIds.length === 0) continue;
      const ability = findAbility(state.ruleset, abilityId);
      if (ability.decision === "MAJORITY_OF_ROLE") {
        const group = majority.get(abilityId) ?? { ability, picks: new Map<string, string[]>() };
        group.picks.set(playerId, targetIds);
        majority.set(abilityId, group);
      } else {
        individual.push({ ability, userIds: [playerId], targetIds });
      }
    }
  }

  const decided: PendingAbility[] = [];
  for (const { ability, picks } of majority.values()) {
    const tally = new Map<string, number>();
    for (const targetIds of picks.values()) {
      for (const id of targetIds) tally.set(id, (tally.get(id) ?? 0) + 1);
    }
    const max = Math.max(...tally.values());
    const top = sortBySeat(
      state,
      [...tally.entries()].filter(([, n]) => n === max).map(([id]) => id),
    );
    decided.push({ ability, userIds: [...picks.keys()], targetIds: [pickOne(random, top)] });
  }
  return [...individual, ...decided];
}

function applyEffect(
  effect: RuleEffect,
  targetIds: readonly string[],
  protectedIds: Set<string>,
  causes: Map<string, DeathCause>,
): void {
  for (const id of targetIds) {
    switch (effect.type) {
      case "PROTECT":
        protectedIds.add(id);
        break;
      case "KILL":
        if (causes.has(id)) break;
        if (effect.cause === "ATTACK" && protectedIds.has(id)) break;
        causes.set(id, effect.cause);
        break;
      case "INVESTIGATE":
        break;
    }
  }
}
