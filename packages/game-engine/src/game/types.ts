import type { RandomSource } from "../random/random";
import type { KnightSettings } from "../rules/ruleset";
import type { RuleSet } from "../rules/types";
import type { RoleCounts } from "../setup/composition";
import type { PhaseState } from "../state-machine/phase-state";

/** 投票方法（D-025）。 */
export type VotingMethod = "PASS_DEVICE" | "POINT_AND_INPUT";

export interface GameSettings {
  knight: KnightSettings;
  voting: {
    method: VotingMethod;
    /** 自分への投票（P-05: 不可）。 */
    allowSelfVote: boolean;
    /** 同数のとき決選投票を 1 回行う（P-05）。 */
    runoff: boolean;
  };
  /**
   * 占い・霊媒の結果を出す時期。
   * - ON_SUBMIT: 選んだ直後（霊媒は夜の開始時）。1 台回し（D-025）
   * - AT_DAWN: 夜明け。オンライン・ホスト方式（D-011）
   */
  resultTiming: "ON_SUBMIT" | "AT_DAWN";
  /**
   * フェーズの持ち時間（秒）。null は期限なし（1 台回しでは手番ごとの時間をアプリ側で管理する）。
   * 期限が来ても自動では進まない。進行役（サーバーやアプリ）が締切を見て ADVANCE などを送る。
   */
  timers: {
    dayDiscussionSeconds: number;
    nightSeconds: number | null;
    votingSeconds: number | null;
  };
  /**
   * 自動進行（オンラインの AUTO_GM。P-37）。指定すると、発表の画面と配役確認の完了後にも締切を付ける。
   * エンジン自身は締切が来ても進めない。進行役（サーバー）が `nextAutomaticStep` を見て進める。
   * 1 台回しでは指定しない。
   */
  autoAdvance?: {
    /** 全員が役職を確認してから夜になるまで（秒）。 */
    afterRolesConfirmedSeconds: number;
    /** 夜明けの発表・投票結果の発表を表示しておく時間（秒）。 */
    revealSeconds: number;
  };
}

export type DeathCause = "ATTACK" | "POISON" | "EXECUTION" | "LINKED_DEATH";

export interface PlayerState {
  id: string;
  name: string;
  /** 席順（0 から）。1 台回しの手番の順番に使う。 */
  seat: number;
  roleId: string;
  alive: boolean;
  death: { cause: DeathCause; nightNumber: number | null; dayNumber: number | null } | null;
  /** 2 人 1 組の相手（恋人）。 */
  linkedTo: string | null;
  roleConfirmed: boolean;
}

/** ダミー操作（UNAS 3.2 の 4 種類）。ゲームには一切影響しない。 */
export type DummyChallenge =
  | { type: "SELECT_SHAPE"; target: Shape; options: Shape[] }
  | { type: "PATTERN"; sequence: number[]; buttons: number }
  | { type: "PICK_MATCHING"; rule: "EVEN" | "ODD" | "LARGEST" | "SMALLEST"; options: number[] }
  | { type: "CONFIRM" };

export type Shape = "CIRCLE" | "TRIANGLE" | "SQUARE" | "STAR";

export type DummyAnswer =
  | { type: "SELECT_SHAPE"; shape: Shape }
  | { type: "PATTERN"; sequence: number[] }
  | { type: "PICK_MATCHING"; value: number }
  | { type: "CONFIRM" };

/** 夜にその人が行う操作（UNAS: 全員が何らかの操作をする）。 */
export type NightTask =
  /** 対象を選ぶ能力（この夜に使えるもの）。 */
  | { kind: "ABILITY"; abilityIds: string[] }
  /** 能力がない（または使えない）人のダミー操作。 */
  | { kind: "DUMMY"; challenge: DummyChallenge }
  /** 死亡者の観戦用ダミー操作（UNAS 第6章）。1 台回しでは使わない（P-30）。 */
  | { kind: "SPECTATOR"; challenge: DummyChallenge };

/** 本人にだけ見せる能力の結果。 */
export interface PrivateResult {
  playerId: string;
  abilityId: string;
  nightNumber: number;
  /** 調べた相手。霊媒で処刑者がいなければ null。 */
  targetId: string | null;
  verdict: "WEREWOLF" | "NOT_WEREWOLF" | "NO_TARGET";
}

export interface NightState {
  nightNumber: number;
  tasks: Record<string, NightTask>;
  /** プレイヤー ID → 能力 ID → 選んだ対象。 */
  submissions: Record<string, Record<string, string[]>>;
  /** 結果を出したため変更できなくなった能力（プレイヤー ID → 能力 ID の一覧）。 */
  locked: Record<string, string[]>;
  /** 操作を終えたか（UNAS の進行管理にだけ使う）。 */
  completed: Record<string, boolean>;
}

/** 夜明けの公開情報（死亡者の名前だけ。死因は公開しない。P-07）。 */
export interface DawnReport {
  nightNumber: number;
  deaths: string[];
}

export interface VoteRound {
  dayNumber: number;
  round: number;
  candidates: string[];
  /** 投票者 → 投票先（null は棄権）。 */
  votes: Record<string, string | null>;
}

export type VoteResult =
  | { type: "EXECUTED"; playerId: string; byRandom: boolean }
  | { type: "RUNOFF"; candidates: string[] }
  | { type: "NO_EXECUTION" };

export interface VoteOutcome {
  dayNumber: number;
  round: number;
  method: VotingMethod;
  /** 誰が誰に投票したか（P-05: 結果発表で公開）。一斉指さし方式では記録しない（P-33）。 */
  votes: { voterId: string; targetId: string | null }[];
  tally: Record<string, number>;
  result: VoteResult;
  /** 処刑と後追いで死亡した人。 */
  deaths: string[];
}

export interface GameResult {
  /** 勝った陣営。引き分けなら null。 */
  winnerFactionId: string | null;
  winConditionId: string | null;
  /** 勝者（陣営に属する全員。死亡者を含む）。 */
  winners: string[];
}

export interface GameState {
  schemaVersion: 1;
  gameId: string;
  createdAt: number;
  /** このゲーム用に設定を反映したルール。 */
  ruleset: RuleSet;
  settings: GameSettings;
  /** 配役の内訳（役職ごとの人数。参加者全員に公開する）。 */
  composition: RoleCounts;
  players: PlayerState[];
  phase: PhaseState;
  /** 現在（または直前）の夜の番号。最初の夜が 1。 */
  nightNumber: number;
  /** 現在（または直前）の昼の番号。夜 N の次が昼 N。 */
  dayNumber: number;
  night: NightState | null;
  /** 前の夜に各能力で選んだ対象（騎士の連続護衛の判定）。 */
  previousTargets: Record<string, Record<string, string[]>>;
  abilityUses: Record<string, Record<string, number>>;
  /** 昼の番号 → 処刑された人（処刑なしは null）。 */
  executions: Record<number, string | null>;
  privateResults: PrivateResult[];
  dawn: DawnReport | null;
  voting: VoteRound | null;
  voteHistory: VoteOutcome[];
  result: GameResult | null;
  /**
   * 昼の議論を終えることに賛成した人（D-033 / P-45）。昼の間だけ使う。
   * Phase 2 の保存データにはないので省略可能にしている。
   */
  dayEndRequests?: string[];
}

/** エンジンに外から渡すもの。時刻と乱数を自分で作らないことで、テストと再現ができる。 */
export interface EngineContext {
  now: number;
  random: RandomSource;
  newId: () => string;
}

export type GameCommand =
  | { type: "CONFIRM_ROLE"; playerId: string }
  /**
   * 次のフェーズへ進む（配役確認→夜、夜明け→昼/終了、昼→投票、投票結果→夜/決選投票/終了）。
   * force は配役確認を全員が終えていなくても夜へ進む（GM の「確認を待たずに夜へ進む」。P-40）。
   */
  | { type: "ADVANCE"; force?: boolean }
  | { type: "SUBMIT_ABILITY"; playerId: string; abilityId: string; targetIds: string[] }
  | { type: "CLEAR_ABILITY"; playerId: string; abilityId: string }
  | { type: "COMPLETE_DUMMY"; playerId: string; answer: DummyAnswer }
  | { type: "RESOLVE_NIGHT" }
  | { type: "CAST_VOTE"; voterId: string; targetId: string | null }
  | { type: "RESOLVE_VOTE" }
  /** 一斉指さし方式で処刑者を入力する（P-33）。null は処刑なし。 */
  | { type: "RECORD_EXECUTION"; targetId: string | null }
  | { type: "EXTEND_DAY"; seconds: number }
  /** 昼の議論を終えることへの賛成（agree: true）・取り消し（false）。過半数で投票へ進む（P-45）。 */
  | { type: "REQUEST_END_DAY"; playerId: string; agree: boolean }
  /** 一時停止・再開（P-03）。 */
  | { type: "PAUSE" }
  | { type: "RESUME" }
  | { type: "CANCEL" };
