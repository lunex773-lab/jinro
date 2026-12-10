import type { PublicGameView, RuleSet } from "@werewolf-gm/game-engine";
import { PRESET_RULESET, applyRuleSettings, findAbility, findRole } from "@werewolf-gm/game-engine";
import type { ViewerGameView } from "@werewolf-gm/game-engine";
import type { RoomSnapshot } from "@werewolf-gm/shared";

/**
 * オンラインのゲームはプリセットのルールで遊ぶ（サーバーも同じものを使う）。
 * ルールは公開情報なので、名前や説明は端末側で引く。判定はしない。
 */
export function rulesetOf(view: PublicGameView): RuleSet {
  return applyRuleSettings(PRESET_RULESET, view.settings.knight);
}

export function roleLabel(roleId: string): string {
  return PRESET_RULESET.roles.find((r) => r.id === roleId)?.name ?? roleId;
}

export function roleDetail(roleId: string): { name: string; description: string; faction: string } {
  const role = findRole(PRESET_RULESET, roleId);
  return {
    name: role.name,
    description: role.description,
    faction: factionLabel(role.factionId),
  };
}

export function factionLabel(factionId: string | null): string {
  return PRESET_RULESET.factions.find((f) => f.id === factionId)?.name ?? "";
}

export function abilityLabel(
  ruleset: RuleSet,
  abilityId: string,
): { name: string; description: string } {
  const ability = findAbility(ruleset, abilityId);
  return { name: ability.name, description: ability.description };
}

/** 配役の表示（「人狼 1、占い師 1、村人 3」）。 */
export function compositionText(counts: Record<string, number>): string {
  return PRESET_RULESET.roles
    .filter((r) => (counts[r.id] ?? 0) > 0)
    .map((r) => `${r.name} ${counts[r.id]}`)
    .join("、");
}

/** スナップショットの画面情報（中身は game-engine の投影。P-35）。 */
export function gameOf(snapshot: RoomSnapshot | null): ViewerGameView | null {
  return (snapshot?.game ?? null) as ViewerGameView | null;
}
