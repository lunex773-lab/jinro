import type { AbilityDefinition, RuleSet } from "./types";

/** 役職 ID（初期プリセット）。 */
export const ROLE_IDS = {
  villager: "villager",
  werewolf: "werewolf",
  seer: "seer",
  knight: "knight",
  medium: "medium",
  madman: "madman",
  witch: "witch",
  lover: "lover",
} as const;

export const WEREWOLF_TAG = "werewolf";
export const LINKED_PAIR_TAG = "linked-pair";

/** 解決の優先順位（P-07: 保護 → 襲撃 → 毒 → 結果）。 */
const PRIORITY = { protect: 10, attack: 20, poison: 30, investigate: 40 } as const;

const FROM_SECOND_NIGHT = [{ type: "NIGHT_NUMBER_AT_LEAST", value: 2 } as const];

function ability(
  def: Omit<AbilityDefinition, "activationPhase" | "visibility"> &
    Partial<Pick<AbilityDefinition, "visibility">>,
): AbilityDefinition {
  return { activationPhase: ["NIGHT"], visibility: "private", ...def };
}

const noTarget = {
  minTargets: 0,
  maxTargets: 0,
  allowSelf: false,
  allowDead: false,
  allowSameTargetAsPreviousNight: true,
};

/**
 * 初期プリセット（v1.0.0 7.1 の 8 役職）。
 * ルールの出典: D-006〜D-010・D-013・D-015・D-028、P-07〜P-12。
 */
export const PRESET_RULESET: RuleSet = {
  id: "preset-standard",
  name: "標準ルール",
  version: 1,
  factions: [
    {
      id: "village",
      name: "村人陣営",
      description: "人狼をすべて処刑すれば勝利。",
      winConditionIds: ["village"],
      memberVisibility: "none",
    },
    {
      id: "werewolf",
      name: "人狼陣営",
      description: "生存している人狼の数が、人狼以外の生存者の数以上になれば勝利。",
      winConditionIds: ["werewolf"],
      memberVisibility: "custom",
    },
    {
      id: "lovers",
      name: "恋人陣営",
      description: "どちらかの陣営が勝ったとき、恋人が生き残っていれば勝利を奪う。",
      winConditionIds: ["lovers"],
      memberVisibility: "custom",
    },
  ],
  roles: [
    {
      id: ROLE_IDS.villager,
      name: "村人",
      description: "特別な能力はありません。話し合いで人狼を見つけましょう。",
      factionId: "village",
      abilities: [],
      winConditionIds: [],
      visibilityRules: [],
      tags: [],
      version: 1,
    },
    {
      id: ROLE_IDS.werewolf,
      name: "人狼",
      description:
        "夜に仲間と相談して 1 人を襲撃します（多数決。同数ならランダム）。仲間が誰かを知っています。",
      factionId: "werewolf",
      abilities: [
        ability({
          id: "werewolf.attack",
          name: "襲撃",
          description: "襲撃する人を選びます。仲間の選択が見えます。",
          activationCondition: FROM_SECOND_NIGHT, // 初日の襲撃なし（D-009）
          trigger: "CHOOSE_TARGET",
          targetConfig: {
            minTargets: 1,
            maxTargets: 1,
            allowSelf: false,
            allowDead: false,
            excludeTargetTags: [WEREWOLF_TAG], // D-028
            allowSameTargetAsPreviousNight: true,
          },
          effects: [{ type: "KILL", target: "TARGET", cause: "ATTACK" }],
          priority: PRIORITY.attack,
          usageLimit: { type: "unlimited" },
          decision: "MAJORITY_OF_ROLE", // D-007
          resultTiming: "AT_RESOLUTION",
        }),
      ],
      winConditionIds: [],
      visibilityRules: [{ type: "SEE_ROLE_MEMBERS", roleIds: [ROLE_IDS.werewolf] }],
      tags: [WEREWOLF_TAG],
      version: 1,
    },
    {
      id: ROLE_IDS.seer,
      name: "占い師",
      description:
        "夜に 1 人を占い、人狼かどうかを知ります。初日の夜は人狼ではない人を 1 人知ります。",
      factionId: "village",
      abilities: [
        ability({
          id: "seer.first-night",
          name: "初日の占い",
          description: "人狼ではない人を 1 人知ります。",
          activationCondition: [{ type: "NIGHT_NUMBER_IS", value: 1 }], // D-009
          trigger: "AUTOMATIC",
          targetConfig: noTarget,
          effects: [{ type: "INVESTIGATE", target: "RANDOM_NOT_WEREWOLF" }],
          priority: PRIORITY.investigate,
          usageLimit: { type: "unlimited" },
          decision: "INDIVIDUAL",
          resultTiming: "IMMEDIATE_IF_ALLOWED",
        }),
        ability({
          id: "seer.divine",
          name: "占い",
          description: "占う人を選びます。",
          activationCondition: FROM_SECOND_NIGHT,
          trigger: "CHOOSE_TARGET",
          targetConfig: {
            minTargets: 1,
            maxTargets: 1,
            allowSelf: false,
            allowDead: false,
            allowSameTargetAsPreviousNight: true,
          },
          effects: [{ type: "INVESTIGATE", target: "TARGET" }],
          priority: PRIORITY.investigate,
          usageLimit: { type: "unlimited" },
          decision: "INDIVIDUAL",
          resultTiming: "IMMEDIATE_IF_ALLOWED",
        }),
      ],
      winConditionIds: [],
      visibilityRules: [],
      tags: [],
      version: 1,
    },
    {
      id: ROLE_IDS.knight,
      name: "騎士",
      description: "夜に 1 人を人狼の襲撃から守ります。",
      factionId: "village",
      abilities: [
        ability({
          id: "knight.guard",
          name: "護衛",
          description: "守る人を選びます。",
          activationCondition: FROM_SECOND_NIGHT, // D-013
          trigger: "CHOOSE_TARGET",
          targetConfig: {
            minTargets: 1,
            maxTargets: 1,
            allowSelf: false, // P-10（ゲーム設定で変更可。D-010）
            allowDead: false,
            allowSameTargetAsPreviousNight: true, // P-10（ゲーム設定で変更可。D-010）
          },
          effects: [{ type: "PROTECT", target: "TARGET" }],
          priority: PRIORITY.protect,
          usageLimit: { type: "unlimited" },
          decision: "INDIVIDUAL",
          resultTiming: "AT_RESOLUTION",
        }),
      ],
      winConditionIds: [],
      visibilityRules: [],
      tags: [],
      version: 1,
    },
    {
      id: ROLE_IDS.medium,
      name: "霊媒師",
      description: "前日に処刑された人が人狼だったかどうかを知ります（操作は不要です）。",
      factionId: "village",
      abilities: [
        ability({
          id: "medium.read",
          name: "霊媒",
          description: "前日に処刑された人が人狼だったかを知ります。",
          activationCondition: FROM_SECOND_NIGHT, // D-015
          trigger: "AUTOMATIC",
          targetConfig: noTarget,
          effects: [{ type: "INVESTIGATE", target: "LAST_EXECUTED" }],
          priority: PRIORITY.investigate,
          usageLimit: { type: "unlimited" },
          decision: "INDIVIDUAL",
          resultTiming: "IMMEDIATE_IF_ALLOWED",
        }),
      ],
      winConditionIds: [],
      visibilityRules: [],
      tags: [],
      version: 1,
    },
    {
      id: ROLE_IDS.madman,
      name: "狂人",
      description:
        "人狼陣営の人間です。能力はなく、人狼が誰かも知りません。占い・霊媒では「人狼ではない」と出ます。",
      factionId: "werewolf",
      abilities: [],
      winConditionIds: [],
      visibilityRules: [],
      tags: [],
      version: 1,
    },
    {
      id: ROLE_IDS.witch,
      name: "魔女",
      description:
        "回復薬（指名した人をその夜の襲撃から守る）と毒薬（指名した人を殺す）を 1 回ずつ使えます。",
      factionId: "village",
      abilities: [
        ability({
          id: "witch.heal",
          name: "回復薬",
          description: "その夜の人狼の襲撃から守る人を選びます（1 ゲームに 1 回）。",
          activationCondition: FROM_SECOND_NIGHT, // D-013
          trigger: "CHOOSE_TARGET",
          targetConfig: {
            minTargets: 1,
            maxTargets: 1,
            allowSelf: true, // P-11
            allowDead: false,
            allowSameTargetAsPreviousNight: true,
          },
          effects: [{ type: "PROTECT", target: "TARGET" }],
          priority: PRIORITY.protect,
          usageLimit: { type: "once" }, // D-006
          decision: "INDIVIDUAL",
          resultTiming: "AT_RESOLUTION",
        }),
        ability({
          id: "witch.poison",
          name: "毒薬",
          description: "毒を盛る人を選びます（1 ゲームに 1 回。護衛や回復薬では防げません）。",
          activationCondition: FROM_SECOND_NIGHT, // D-013
          trigger: "CHOOSE_TARGET",
          targetConfig: {
            minTargets: 1,
            maxTargets: 1,
            allowSelf: false,
            allowDead: false,
            allowSameTargetAsPreviousNight: true,
          },
          effects: [{ type: "KILL", target: "TARGET", cause: "POISON" }],
          priority: PRIORITY.poison,
          usageLimit: { type: "once" }, // D-006
          decision: "INDIVIDUAL",
          resultTiming: "AT_RESOLUTION",
        }),
      ],
      winConditionIds: [],
      visibilityRules: [],
      tags: [],
      version: 1,
    },
    {
      id: ROLE_IDS.lover,
      name: "恋人",
      description:
        "2 人 1 組で、互いに相手を知っています。片方が死ぬともう片方も後を追います。どちらかの陣営が勝ったときに生き残っていれば、勝利を奪います。",
      factionId: "lovers",
      abilities: [],
      winConditionIds: ["lovers"],
      visibilityRules: [{ type: "SEE_LINKED_PARTNER" }],
      tags: [LINKED_PAIR_TAG],
      version: 1,
    },
  ],
  winConditions: [
    { id: "village", name: "人狼の全滅", type: "TAG_ELIMINATED", tag: WEREWOLF_TAG },
    { id: "werewolf", name: "人狼の人数優位", type: "TAG_PARITY", tag: WEREWOLF_TAG },
    { id: "lovers", name: "恋人の生存", type: "STEAL_IF_ALIVE", roleId: ROLE_IDS.lover },
  ],
  winConditionOrder: ["village", "werewolf", "lovers"],
};
