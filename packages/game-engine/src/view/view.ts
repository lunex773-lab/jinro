import type { GamePhase } from "@werewolf-gm/shared";
import { isTerminalPhase } from "@werewolf-gm/shared";
import { findAbility, findRole } from "../rules/ruleset";
import type { RoleCounts } from "../setup/composition";
import { dayEndThreshold, findPlayer } from "../game/helpers";
import type {
  DawnReport,
  GameResult,
  GameSettings,
  GameState,
  NightTask,
  PrivateResult,
  VoteOutcome,
} from "../game/types";
import { remainingUses, selectableTargets } from "../night/tasks";
import { voteOptions } from "../voting/voting";

/**
 * 投影（projection）。ゲーム状態そのものは誰にも渡さず、受け手ごとに見せてよい情報だけを取り出す
 * （UNAS: 他人の役職・能力・提出状況は本人以外に出さない）。
 */

export interface PublicPlayer {
  id: string;
  name: string;
  seat: number;
  alive: boolean;
}

/** 全員に見せてよい情報。1 台回しでは全員で見る画面（夜明け・昼・投票結果）に使う。 */
export interface PublicGameView {
  gameId: string;
  phase: GamePhase;
  phaseVersion: number;
  /** フェーズの開始時刻（epoch ms）。 */
  phaseStartedAt: number;
  deadlineAt: number | null;
  paused: boolean;
  nightNumber: number;
  dayNumber: number;
  players: PublicPlayer[];
  composition: RoleCounts;
  settings: GameSettings;
  /** 夜明けの死亡者（名前だけ。死因は出さない）。 */
  dawn: DawnReport | null;
  voting: { dayNumber: number; round: number; candidates: string[] } | null;
  /** 投票結果（PASS_DEVICE では誰が誰に投票したかも公開する。P-05）。 */
  voteHistory: VoteOutcome[];
  result: GameResult | null;
  /** 終了後だけ、全員の役職を公開する（P-13）。 */
  revealedRoles: Record<string, string> | null;
  /** 配役確認中: 確認を終えた人数（誰が終えたかは出さない）。 */
  rolesConfirmed: { confirmed: number; total: number } | null;
  /** 昼: 議論を終えることに賛成した人数と、必要な人数（誰が賛成したかは出さない。P-45）。 */
  dayEnd: { agreed: number; required: number } | null;
}

export interface AllyView {
  playerId: string;
  relation: "ROLE_MEMBER" | "LINKED_PARTNER";
  roleId: string;
}

export interface AbilityChoiceView {
  abilityId: string;
  selectableTargetIds: string[];
  submittedTargetIds: string[] | null;
  /** 結果を出したので選び直せない。 */
  locked: boolean;
  remainingUses: number | null;
  /** 多数決の能力で、同じ能力を持つ仲間の現在の選択（D-007 / P-31）。 */
  teammateChoices: { playerId: string; targetIds: string[] }[];
}

export interface PlayerNightView {
  nightNumber: number;
  task: NightTask;
  abilities: AbilityChoiceView[];
  completed: boolean;
}

/** 本人に見せる情報。 */
export interface PlayerGameView extends PublicGameView {
  self: {
    id: string;
    name: string;
    seat: number;
    roleId: string;
    alive: boolean;
    roleConfirmed: boolean;
  };
  allies: AllyView[];
  night: PlayerNightView | null;
  privateResults: PrivateResult[];
  /** 投票中: 自分の投票（未投票なら null）。 */
  ownVote: { targetId: string | null } | null;
  voteOptions: string[];
  /** 昼: 自分が議論を終えることに賛成しているか。 */
  ownDayEndRequest: boolean;
}

/**
 * 死亡者（Spectator）に見せる情報（UNAS 第6章）。生存者用とは別の型にする（UNAS 6.3）。
 * 公開情報と、本人が生前から知っていたこと（自分の役職・仲間・自分の結果）だけを含む。
 * 生存者の秘密（人狼の現在の選択・能力の対象など）は含めない（UNAS 6.2）。
 */
export interface SpectatorGameView extends PublicGameView {
  self: { id: string; name: string; seat: number; roleId: string; alive: false };
  allies: AllyView[];
  privateResults: PrivateResult[];
  /** 夜: 観戦用のダミー操作（UNAS 6.2）。 */
  night: { nightNumber: number; task: NightTask; completed: boolean } | null;
}

/** 参加者の画面情報（生存者と死亡者）。 */
export type ParticipantGameView =
  { kind: "PLAYER"; view: PlayerGameView } | { kind: "SPECTATOR"; view: SpectatorGameView };

/** 受信者ごとの画面情報。オンラインではこれだけを送る（P-35）。 */
export type ViewerGameView = ParticipantGameView | { kind: "GM"; view: PublicGameView };

export function publicView(state: GameState): PublicGameView {
  return {
    gameId: state.gameId,
    phase: state.phase.phase,
    phaseVersion: state.phase.phaseVersion,
    phaseStartedAt: state.phase.startedAt,
    deadlineAt: state.phase.deadlineAt,
    paused: state.phase.pausedAt !== null,
    nightNumber: state.nightNumber,
    dayNumber: state.dayNumber,
    players: state.players.map((p) => ({ id: p.id, name: p.name, seat: p.seat, alive: p.alive })),
    composition: { ...state.composition },
    settings: state.settings,
    dawn: state.dawn,
    voting:
      state.voting === null
        ? null
        : {
            dayNumber: state.voting.dayNumber,
            round: state.voting.round,
            candidates: [...state.voting.candidates],
          },
    voteHistory: state.voteHistory,
    result: state.result,
    revealedRoles: isTerminalPhase(state.phase.phase)
      ? Object.fromEntries(state.players.map((p) => [p.id, p.roleId]))
      : null,
    rolesConfirmed:
      state.phase.phase === "ROLE_ASSIGNMENT"
        ? {
            confirmed: state.players.filter((p) => p.roleConfirmed).length,
            total: state.players.length,
          }
        : null,
    dayEnd:
      state.phase.phase === "DAY"
        ? { agreed: (state.dayEndRequests ?? []).length, required: dayEndThreshold(state) }
        : null,
  };
}

/**
 * GM に見せる情報。Phase 4 は AUTO_GM だけなので、GM がプレイヤーとして参加しているかに
 * 関係なく公開情報だけにする（GM の秘密情報の閲覧は Phase 5。D-002 / D-033）。
 */
export function gmView(state: GameState): PublicGameView {
  return publicView(state);
}

/** 参加者に見せる情報。死亡者には Spectator 用の情報を返す。存在しないプレイヤーなら null。 */
export function participantView(state: GameState, playerId: string): ParticipantGameView | null {
  const self = findPlayer(state, playerId);
  if (self === undefined) return null;
  if (self.alive) {
    const view = playerView(state, playerId);
    return view === null ? null : { kind: "PLAYER", view };
  }
  const view = spectatorView(state, playerId);
  return view === null ? null : { kind: "SPECTATOR", view };
}

/** 死亡者用の情報。生きている人や存在しない人には null を返す。 */
export function spectatorView(state: GameState, playerId: string): SpectatorGameView | null {
  const self = findPlayer(state, playerId);
  if (self === undefined || self.alive) return null;
  const night = state.night;
  const task = state.phase.phase === "NIGHT" ? night?.tasks[playerId] : undefined;
  return {
    ...publicView(state),
    self: { id: self.id, name: self.name, seat: self.seat, roleId: self.roleId, alive: false },
    allies: alliesOf(state, playerId),
    privateResults: state.privateResults.filter((r) => r.playerId === self.id),
    night:
      night === null || task === undefined || task.kind === "ABILITY"
        ? null
        : { nightNumber: night.nightNumber, task, completed: night.completed[playerId] === true },
  };
}

/** 本人が知ってよい仲間（同じ役職の仲間・2 人 1 組の相手）。 */
function alliesOf(state: GameState, playerId: string): AllyView[] {
  const self = findPlayer(state, playerId);
  if (self === undefined) return [];
  const role = findRole(state.ruleset, self.roleId);
  const allies: AllyView[] = [];
  for (const rule of role.visibilityRules) {
    if (rule.type === "SEE_ROLE_MEMBERS") {
      for (const p of state.players) {
        if (p.id !== self.id && rule.roleIds.includes(p.roleId)) {
          allies.push({ playerId: p.id, relation: "ROLE_MEMBER", roleId: p.roleId });
        }
      }
    } else if (self.linkedTo !== null) {
      const partner = findPlayer(state, self.linkedTo);
      if (partner !== undefined) {
        allies.push({ playerId: partner.id, relation: "LINKED_PARTNER", roleId: partner.roleId });
      }
    }
  }
  return allies;
}

/** 本人用の情報。存在しないプレイヤーなら null。 */
export function playerView(state: GameState, playerId: string): PlayerGameView | null {
  const self = findPlayer(state, playerId);
  if (self === undefined) return null;
  const allies = alliesOf(state, playerId);

  const round = state.voting;
  const ownVote =
    round !== null && self.alive && Object.hasOwn(round.votes, self.id)
      ? { targetId: round.votes[self.id] ?? null }
      : null;

  return {
    ...publicView(state),
    self: {
      id: self.id,
      name: self.name,
      seat: self.seat,
      roleId: self.roleId,
      alive: self.alive,
      roleConfirmed: self.roleConfirmed,
    },
    allies,
    night: nightView(state, playerId),
    privateResults: state.privateResults.filter((r) => r.playerId === self.id),
    ownVote,
    voteOptions: round !== null && self.alive ? voteOptions(state, self.id) : [],
    ownDayEndRequest: state.phase.phase === "DAY" && (state.dayEndRequests ?? []).includes(self.id),
  };
}

function nightView(state: GameState, playerId: string): PlayerNightView | null {
  const night = state.night;
  if (night === null || state.phase.phase !== "NIGHT") return null;
  const task = night.tasks[playerId];
  if (task === undefined) return null;
  const abilities: AbilityChoiceView[] =
    task.kind !== "ABILITY"
      ? []
      : task.abilityIds.map((abilityId) => {
          const ability = findAbility(state.ruleset, abilityId);
          const teammateChoices =
            ability.decision !== "MAJORITY_OF_ROLE"
              ? []
              : state.players
                  .filter((p) => p.id !== playerId && p.alive)
                  .flatMap((p) => {
                    const other = night.tasks[p.id];
                    const targetIds = night.submissions[p.id]?.[abilityId];
                    return other?.kind === "ABILITY" &&
                      other.abilityIds.includes(abilityId) &&
                      targetIds !== undefined
                      ? [{ playerId: p.id, targetIds: [...targetIds] }]
                      : [];
                  });
          return {
            abilityId,
            selectableTargetIds: selectableTargets(state, playerId, abilityId),
            submittedTargetIds: night.submissions[playerId]?.[abilityId] ?? null,
            locked: night.locked[playerId]?.includes(abilityId) === true,
            remainingUses: remainingUses(state, playerId, ability),
            teammateChoices,
          };
        });
  return {
    nightNumber: night.nightNumber,
    task,
    abilities,
    completed: night.completed[playerId] === true,
  };
}
