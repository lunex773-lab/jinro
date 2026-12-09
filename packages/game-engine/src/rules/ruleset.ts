import type { AbilityDefinition, RoleDefinition, RuleExpression, RuleSet } from "./types";
import { ROLE_IDS } from "./preset";

export function findRole(ruleset: RuleSet, roleId: string): RoleDefinition {
  const role = ruleset.roles.find((r) => r.id === roleId);
  if (role === undefined) throw new Error(`unknown role: ${roleId}`);
  return role;
}

export function findAbility(ruleset: RuleSet, abilityId: string): AbilityDefinition {
  for (const role of ruleset.roles) {
    const found = role.abilities.find((a) => a.id === abilityId);
    if (found !== undefined) return found;
  }
  throw new Error(`unknown ability: ${abilityId}`);
}

export function roleHasTag(ruleset: RuleSet, roleId: string, tag: string): boolean {
  return findRole(ruleset, roleId).tags.includes(tag);
}

/** 騎士の設定（D-010）。初期値は P-10。 */
export interface KnightSettings {
  allowSelfGuard: boolean;
  allowConsecutiveGuard: boolean;
}

export const DEFAULT_KNIGHT_SETTINGS: KnightSettings = {
  allowSelfGuard: false,
  allowConsecutiveGuard: true,
};

/**
 * ゲーム設定をルールセットに反映した「このゲーム用のルール」を作る。
 * ゲーム中にプリセットが更新されても影響を受けないよう、ゲーム状態にはこの結果を保存する。
 */
export function applyRuleSettings(ruleset: RuleSet, knight: KnightSettings): RuleSet {
  return {
    ...ruleset,
    roles: ruleset.roles.map((role) =>
      role.id !== ROLE_IDS.knight
        ? role
        : {
            ...role,
            abilities: role.abilities.map((a) =>
              a.id !== "knight.guard"
                ? a
                : {
                    ...a,
                    targetConfig: {
                      ...a.targetConfig,
                      allowSelf: knight.allowSelfGuard,
                      allowSameTargetAsPreviousNight: knight.allowConsecutiveGuard,
                    },
                  },
            ),
          },
    ),
  };
}

export interface ConditionContext {
  nightNumber: number;
}

export function evaluateCondition(expr: RuleExpression, ctx: ConditionContext): boolean {
  switch (expr.type) {
    case "AND":
      return expr.conditions.every((c) => evaluateCondition(c, ctx));
    case "OR":
      return expr.conditions.some((c) => evaluateCondition(c, ctx));
    case "NOT":
      return !evaluateCondition(expr.condition, ctx);
    case "NIGHT_NUMBER_AT_LEAST":
      return ctx.nightNumber >= expr.value;
    case "NIGHT_NUMBER_IS":
      return ctx.nightNumber === expr.value;
  }
}

/** 能力がこの夜に使えるか（使用条件のみ。使用回数は別に調べる）。 */
export function isAbilityActive(ability: AbilityDefinition, ctx: ConditionContext): boolean {
  return ability.activationCondition.every((c) => evaluateCondition(c, ctx));
}

/** 使用回数の上限。上限がなければ null。 */
export function usageCap(ability: AbilityDefinition): number | null {
  switch (ability.usageLimit.type) {
    case "unlimited":
    case "per_phase":
      return null;
    case "once":
      return 1;
    case "limited":
      return ability.usageLimit.count ?? 1;
  }
}
