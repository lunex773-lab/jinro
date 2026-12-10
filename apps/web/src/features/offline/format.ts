import type {
  GameState,
  PlayerGameView,
  PrivateResult,
  PublicGameView,
} from "@werewolf-gm/game-engine";
import { findAbility, findRole } from "@werewolf-gm/game-engine";
import { ja } from "../../i18n/ja";

const r = ja.offline.results;

export function nameMap(view: Pick<PublicGameView, "players">): Map<string, string> {
  return new Map(view.players.map((p) => [p.id, p.name]));
}

export function namesOf(view: Pick<PublicGameView, "players">, ids: readonly string[]): string {
  const names = nameMap(view);
  return ids.map((id) => names.get(id) ?? "?").join("、");
}

/** 占い・霊媒の結果の文章。 */
export function describeResult(result: PrivateResult, names: Map<string, string>): string {
  const name = result.targetId === null ? "" : (names.get(result.targetId) ?? "?");
  if (result.abilityId === "medium.read") {
    if (result.verdict === "NO_TARGET") return r.mediumNone;
    return result.verdict === "WEREWOLF" ? r.mediumWerewolf(name) : r.mediumNotWerewolf(name);
  }
  if (result.verdict === "NO_TARGET") return r.mediumNone;
  const text = result.verdict === "WEREWOLF" ? r.werewolf(name) : r.notWerewolf(name);
  return result.abilityId === "seer.first-night" ? `${text}${r.firstNight}` : text;
}

export function roleName(game: GameState, roleId: string): string {
  return findRole(game.ruleset, roleId).name;
}

export function abilityInfo(
  game: GameState,
  abilityId: string,
): { name: string; description: string } {
  const ability = findAbility(game.ruleset, abilityId);
  return { name: ability.name, description: ability.description };
}

export function factionName(game: GameState, factionId: string | null): string {
  return game.ruleset.factions.find((f) => f.id === factionId)?.name ?? "";
}

/** 本人の画面に出す仲間（人狼は仲間、恋人は相手）。 */
export function alliesText(
  view: Pick<PlayerGameView, "allies" | "players">,
): { label: string; names: string } | null {
  if (view.allies.length === 0) return null;
  const isPartner = view.allies.every((a) => a.relation === "LINKED_PARTNER");
  return {
    label: isPartner ? ja.offline.role.partner : ja.offline.role.allies,
    names: namesOf(
      view,
      view.allies.map((a) => a.playerId),
    ),
  };
}
