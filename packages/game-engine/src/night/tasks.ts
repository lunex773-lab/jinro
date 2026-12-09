import type { RandomSource } from "../random/random";
import { pickOne } from "../random/random";
import { findAbility, isAbilityActive, usageCap } from "../rules/ruleset";
import type { AbilityDefinition, EffectTarget } from "../rules/types";
import { findPlayer, isWerewolf, roleOf } from "../game/helpers";
import type { GameState, NightState, NightTask, PlayerState, PrivateResult } from "../game/types";
import { generateDummyChallenge } from "./dummy";

/** 残りの使用回数。上限がなければ null。 */
export function remainingUses(
  state: GameState,
  playerId: string,
  ability: AbilityDefinition,
): number | null {
  const cap = usageCap(ability);
  if (cap === null) return null;
  return Math.max(0, cap - (state.abilityUses[playerId]?.[ability.id] ?? 0));
}

function isUsableTonight(
  state: GameState,
  player: PlayerState,
  ability: AbilityDefinition,
  nightNumber: number,
): boolean {
  return (
    isAbilityActive(ability, { nightNumber }) && remainingUses(state, player.id, ability) !== 0
  );
}

/** この夜に本人が対象を選んで使う能力。 */
export function choosableAbilities(
  state: GameState,
  player: PlayerState,
  nightNumber: number,
): AbilityDefinition[] {
  if (!player.alive) return [];
  return roleOf(state, player).abilities.filter(
    (a) => a.trigger === "CHOOSE_TARGET" && isUsableTonight(state, player, a, nightNumber),
  );
}

/** この夜に操作なしで結果が出る能力（霊媒・初日の占い）。 */
export function automaticAbilities(
  state: GameState,
  player: PlayerState,
  nightNumber: number,
): AbilityDefinition[] {
  if (!player.alive) return [];
  return roleOf(state, player).abilities.filter(
    (a) => a.trigger === "AUTOMATIC" && isUsableTonight(state, player, a, nightNumber),
  );
}

/** 結果をこの場で出す能力か（1 台回しの占い・霊媒。D-025）。 */
export function isImmediate(state: GameState, ability: AbilityDefinition): boolean {
  return (
    state.settings.resultTiming === "ON_SUBMIT" && ability.resultTiming === "IMMEDIATE_IF_ALLOWED"
  );
}

/**
 * 能力で選べる相手（席順）。サーバーやアプリはこの一覧から選ばせ、提出時にも同じ条件で検証する。
 */
export function selectableTargets(state: GameState, playerId: string, abilityId: string): string[] {
  const chooser = findPlayer(state, playerId);
  if (chooser === undefined) return [];
  const ability = findAbility(state.ruleset, abilityId);
  const config = ability.targetConfig;
  const previous = state.previousTargets[playerId]?.[abilityId] ?? [];
  return state.players
    .filter((p) => {
      if (!config.allowSelf && p.id === playerId) return false;
      if (!config.allowDead && !p.alive) return false;
      if (!config.allowSameTargetAsPreviousNight && previous.includes(p.id)) return false;
      const excluded = config.excludeTargetTags ?? [];
      if (excluded.some((tag) => roleOf(state, p).tags.includes(tag))) return false;
      return true;
    })
    .map((p) => p.id);
}

/**
 * 夜を始める。全員に操作を割り当てる（UNAS: 能力のある人は能力、ない人はダミー、死亡者は観戦用ダミー）。
 * 結果をこの場で出す設定なら、霊媒・初日の占いの結果もここで作る。
 */
export function startNight(state: GameState, nightNumber: number, random: RandomSource): GameState {
  const tasks: Record<string, NightTask> = {};
  for (const player of state.players) {
    if (!player.alive) {
      tasks[player.id] = { kind: "SPECTATOR", challenge: generateDummyChallenge(random) };
      continue;
    }
    const abilities = choosableAbilities(state, player, nightNumber);
    tasks[player.id] =
      abilities.length > 0
        ? { kind: "ABILITY", abilityIds: abilities.map((a) => a.id) }
        : { kind: "DUMMY", challenge: generateDummyChallenge(random) };
  }
  const night: NightState = { nightNumber, tasks, submissions: {}, locked: {}, completed: {} };
  const next: GameState = { ...state, nightNumber, night, dawn: null, voting: null };

  const results: PrivateResult[] = [];
  for (const player of next.players) {
    for (const ability of automaticAbilities(next, player, nightNumber)) {
      if (!isImmediate(next, ability)) continue;
      results.push(...investigations(next, player, ability, nightNumber, [], random));
    }
  }
  return { ...next, privateResults: [...next.privateResults, ...results] };
}

/** 能力の INVESTIGATE 効果から、本人だけに見せる結果を作る。 */
export function investigations(
  state: GameState,
  player: PlayerState,
  ability: AbilityDefinition,
  nightNumber: number,
  chosenTargetIds: readonly string[],
  random: RandomSource,
): PrivateResult[] {
  const results: PrivateResult[] = [];
  for (const effect of ability.effects) {
    if (effect.type !== "INVESTIGATE") continue;
    for (const targetId of resolveTargets(
      state,
      player,
      effect.target,
      nightNumber,
      chosenTargetIds,
      random,
    )) {
      const target = targetId === null ? undefined : findPlayer(state, targetId);
      results.push({
        playerId: player.id,
        abilityId: ability.id,
        nightNumber,
        targetId: target?.id ?? null,
        verdict:
          target === undefined
            ? "NO_TARGET"
            : isWerewolf(state, target)
              ? "WEREWOLF"
              : "NOT_WEREWOLF",
      });
    }
  }
  return results;
}

/** 効果の対象を決める。対象がいないときは [null]（「処刑者なし」など）。 */
function resolveTargets(
  state: GameState,
  player: PlayerState,
  target: EffectTarget,
  nightNumber: number,
  chosenTargetIds: readonly string[],
  random: RandomSource,
): (string | null)[] {
  switch (target) {
    case "TARGET":
      return [...chosenTargetIds];
    case "LAST_EXECUTED":
      // 夜 N の前の昼は N - 1。
      return [state.executions[nightNumber - 1] ?? null];
    case "RANDOM_NOT_WEREWOLF": {
      const candidates = state.players.filter(
        (p) => p.alive && p.id !== player.id && !isWerewolf(state, p),
      );
      return [candidates.length === 0 ? null : pickOne(random, candidates).id];
    }
  }
}
