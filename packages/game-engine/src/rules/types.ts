/**
 * ルールの定義（v1.0.0 第7〜9章）。役職・能力・勝利条件はすべてデータで表し、任意コードは実行しない（8.3）。
 * Phase 2 では初期 8 役職に必要な効果・条件だけを持つ。Phase 6 のエディターで種類を増やす。
 */

/** 陣営（v1.0.0 7.3）。 */
export interface FactionDefinition {
  id: string;
  name: string;
  description: string;
  winConditionIds: string[];
  memberVisibility: "none" | "members" | "custom";
}

/** 役職（v1.0.0 7.2）。 */
export interface RoleDefinition {
  id: string;
  name: string;
  description: string;
  factionId: string;
  abilities: AbilityDefinition[];
  winConditionIds: string[];
  visibilityRules: VisibilityRule[];
  /**
   * 役職の性質を表すタグ。
   * - `werewolf`: 人狼として数える（勝敗の人数比較・占い/霊媒の結果）
   * - `linked-pair`: 配役時に 2 人 1 組で配り、互いに結び付ける（恋人。D-008）
   */
  tags: string[];
  version: number;
}

/** 役職を知る相手（配役確認と夜の画面に使う）。 */
export type VisibilityRule =
  /** 指定した役職の人が誰かを知る（人狼同士）。 */
  | { type: "SEE_ROLE_MEMBERS"; roleIds: string[] }
  /** 2 人 1 組の相手を知る（恋人同士）。 */
  | { type: "SEE_LINKED_PARTNER" };

/** 条件式（v1.0.0 8.4 の一部と、夜の番号による条件）。 */
export type RuleExpression =
  | { type: "AND"; conditions: RuleExpression[] }
  | { type: "OR"; conditions: RuleExpression[] }
  | { type: "NOT"; condition: RuleExpression }
  | { type: "NIGHT_NUMBER_AT_LEAST"; value: number }
  | { type: "NIGHT_NUMBER_IS"; value: number };

/** 能力の効果（v1.0.0 8.3 の初期効果セットのうち、初期 8 役職に必要なもの）。 */
export type RuleEffect =
  /** 対象を殺す。ATTACK は保護で防げる。POISON は防げない（P-07）。 */
  | { type: "KILL"; target: EffectTarget; cause: "ATTACK" | "POISON" }
  /** 対象をその夜の ATTACK から守る。 */
  | { type: "PROTECT"; target: EffectTarget }
  /** 対象が人狼かどうかを調べる（占い・霊媒。P-09）。 */
  | { type: "INVESTIGATE"; target: EffectTarget };

/**
 * 効果の対象。
 * - TARGET: 能力の使用者が選んだ人
 * - LAST_EXECUTED: 前日に処刑された人（霊媒。いなければ「処刑者なし」）
 * - RANDOM_NOT_WEREWOLF: 人狼ではない人からランダム（初日の占い。D-009）
 */
export type EffectTarget = "TARGET" | "LAST_EXECUTED" | "RANDOM_NOT_WEREWOLF";

export interface AbilityDefinition {
  id: string;
  name: string;
  description: string;
  activationPhase: "NIGHT"[];
  /** すべて満たすときだけ使える。 */
  activationCondition: RuleExpression[];
  /**
   * CHOOSE_TARGET: 本人が対象を選ぶ（選ばなければ使わない。UNAS「未提出能力を自動実行しない」）。
   * AUTOMATIC: 操作なしで結果が出る（霊媒・初日の占い）。本人はダミー操作を行う。
   */
  trigger: "CHOOSE_TARGET" | "AUTOMATIC";
  targetConfig: {
    minTargets: number;
    maxTargets: number;
    allowSelf: boolean;
    allowDead: boolean;
    /** このタグを持つ役職の人は選べない（人狼は人狼を襲撃できない。D-028）。 */
    excludeTargetTags?: string[];
    /** 前の夜と同じ人を選べるか（騎士の連続護衛。D-010）。 */
    allowSameTargetAsPreviousNight: boolean;
  };
  effects: RuleEffect[];
  /** 小さいほど先に解決する（P-07）。 */
  priority: number;
  usageLimit: { type: "unlimited" | "once" | "limited" | "per_phase"; count?: number };
  visibility: "private" | "public" | "gm_only";
  /**
   * INDIVIDUAL: 各自の選択がそのまま効果になる。
   * MAJORITY_OF_ROLE: 同じ能力を持つ生存者の多数決で 1 人に決める。同数はランダム（人狼。D-007）。
   * 仲間の現在の選択はその仲間にだけ見える。
   */
  decision: "INDIVIDUAL" | "MAJORITY_OF_ROLE";
  /**
   * 結果の確定時期。
   * - IMMEDIATE_IF_ALLOWED: ゲーム設定が「選んだ直後に結果を出す」（1 台回し。D-025）なら、選択を確定して即座に結果を出す。
   * - AT_RESOLUTION: 夜の解決時に効果を出す。
   */
  resultTiming: "IMMEDIATE_IF_ALLOWED" | "AT_RESOLUTION";
}

/** 勝利条件（v1.0.0 第9章。勝利条件は役職や陣営に埋め込まず独立して定義する）。 */
export type WinConditionDefinition =
  /** 指定タグを持つ生存者が 0 人になったら勝ち（村人陣営）。 */
  | { id: string; name: string; type: "TAG_ELIMINATED"; tag: string }
  /** 指定タグを持つ生存者が、持たない生存者以上になったら勝ち（人狼陣営）。 */
  | { id: string; name: string; type: "TAG_PARITY"; tag: string }
  /** 他の勝利が確定した時点でこの役職の人が生存していれば、勝利を奪う（恋人。D-008）。 */
  | { id: string; name: string; type: "STEAL_IF_ALIVE"; roleId: string };

/** ルールセット（バージョン管理する。v1.0.0 7.1）。 */
export interface RuleSet {
  id: string;
  name: string;
  version: number;
  factions: FactionDefinition[];
  roles: RoleDefinition[];
  winConditions: WinConditionDefinition[];
  /**
   * 勝利条件を調べる順番。STEAL_IF_ALIVE は通常の勝利が決まった後に調べる。
   * 生存者 0 人は引き分け（P-08）。
   */
  winConditionOrder: string[];
}
