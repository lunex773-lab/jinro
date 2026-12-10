import type { DomainError, GamePhase, Result } from "@werewolf-gm/shared";
import {
  DEFAULT_PHASE_DURATIONS,
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
  PHASE_DURATION_LIMITS,
  isTerminalPhase,
  ok,
} from "@werewolf-gm/shared";
import { PRESET_RULESET } from "../rules/preset";
import { DEFAULT_KNIGHT_SETTINGS, applyRuleSettings, findAbility } from "../rules/ruleset";
import type { RuleSet } from "../rules/types";
import type { RoleCounts } from "../setup/composition";
import { assignRoles, validateComposition } from "../setup/composition";
import {
  initialPhaseState,
  pausePhase,
  resumePhase,
  transitionPhase,
} from "../state-machine/phase-state";
import { isDummyAnswerCorrect } from "../night/dummy";
import { investigations, isImmediate, selectableTargets, startNight } from "../night/tasks";
import { resolveNight } from "../resolution/night-resolution";
import { evaluateVictory } from "../victory/victory";
import { startVoteRound, tallyVotes, voteOptions } from "../voting/voting";
import {
  alivePlayers,
  applyDeaths,
  dayEndThreshold,
  fail,
  findPlayer,
  sortBySeat,
} from "./helpers";
import type {
  EngineContext,
  GameCommand,
  GameSettings,
  GameState,
  PlayerState,
  VoteOutcome,
} from "./types";

export const DEFAULT_GAME_SETTINGS: GameSettings = {
  knight: DEFAULT_KNIGHT_SETTINGS,
  voting: { method: "PASS_DEVICE", allowSelfVote: false, runoff: true },
  resultTiming: "AT_DAWN",
  timers: {
    dayDiscussionSeconds: DEFAULT_PHASE_DURATIONS.dayDiscussionSeconds,
    nightSeconds: DEFAULT_PHASE_DURATIONS.nightSeconds,
    votingSeconds: DEFAULT_PHASE_DURATIONS.votingSeconds,
  },
};

/** 1 回の延長で延ばせる上限（秒）。 */
export const MAX_DAY_EXTENSION_SECONDS = 600;

/** 自動進行の表示時間（秒）の範囲（P-37）。 */
export const AUTO_ADVANCE_LIMITS = { min: 1, max: 60 } as const;

export interface CreateGameInput {
  /** 席順に並べた参加者。 */
  players: { id: string; name: string }[];
  counts: RoleCounts;
  settings: GameSettings;
  /** 省略時は初期プリセット。 */
  ruleset?: RuleSet;
  /**
   * 開始前（ロビー）の phaseVersion。オンラインで同じルームの 2 回目以降のゲームを始めるとき、
   * 版の番号が前のゲームより戻らないようにする（古い操作を確実に拒否するため）。省略時は 1。
   */
  lobbyPhaseVersion?: number;
}

type EngineResult = Result<GameState, DomainError>;

/** ゲームを作り、役職を配って配役確認（ROLE_ASSIGNMENT）に入る。 */
export function createGame(input: CreateGameInput, ctx: EngineContext): EngineResult {
  const ids = input.players.map((p) => p.id);
  if (new Set(ids).size !== ids.length || ids.some((id) => id.length === 0)) {
    return fail("VALIDATION_FAILED", "player ids must be unique and non-empty");
  }
  const names = input.players.map((p) => p.name.trim());
  if (
    names.some(
      (n) => n.length < DISPLAY_NAME_MIN_LENGTH || [...n].length > DISPLAY_NAME_MAX_LENGTH,
    ) ||
    new Set(names).size !== names.length
  ) {
    return fail("VALIDATION_FAILED", "player names must be unique and 1-20 characters");
  }
  const settingsError = validateSettings(input.settings);
  if (settingsError !== null) return fail("VALIDATION_FAILED", settingsError);

  const ruleset = applyRuleSettings(input.ruleset ?? PRESET_RULESET, input.settings.knight);
  const issues = validateComposition(ruleset, ids.length, input.counts);
  if (issues.length > 0) {
    return fail(
      "VALIDATION_FAILED",
      `invalid composition: ${issues.map((i) => i.code).join(", ")}`,
    );
  }

  const { roles, links } = assignRoles(ruleset, ids, input.counts, ctx.random);
  const partner = new Map<string, string>();
  for (const [a, b] of links) {
    partner.set(a, b);
    partner.set(b, a);
  }
  const players: PlayerState[] = input.players.map((p, seat) => ({
    id: p.id,
    name: p.name.trim(),
    seat,
    roleId: roles[p.id] as string,
    alive: true,
    death: null,
    linkedTo: partner.get(p.id) ?? null,
    roleConfirmed: false,
  }));

  const lobby = {
    ...initialPhaseState({ now: ctx.now, eventId: ctx.newId() }),
    phaseVersion: input.lobbyPhaseVersion ?? 1,
  };
  const phase = transitionPhase(lobby, {
    to: "ROLE_ASSIGNMENT",
    now: ctx.now,
    reason: "GAME_STARTED",
    eventId: ctx.newId(),
    durationMs: null,
  });
  if (!phase.ok) return phase;

  return ok({
    schemaVersion: 1,
    gameId: ctx.newId(),
    createdAt: ctx.now,
    ruleset,
    settings: input.settings,
    composition: { ...input.counts },
    players,
    phase: phase.value,
    nightNumber: 0,
    dayNumber: 0,
    night: null,
    previousTargets: {},
    abilityUses: {},
    executions: {},
    privateResults: [],
    dawn: null,
    voting: null,
    voteHistory: [],
    result: null,
  });
}

function validateSettings(settings: GameSettings): string | null {
  const within = (value: number, limits: { min: number; max: number }) =>
    Number.isInteger(value) && value >= limits.min && value <= limits.max;
  const { timers } = settings;
  if (!within(timers.dayDiscussionSeconds, PHASE_DURATION_LIMITS.dayDiscussionSeconds)) {
    return "dayDiscussionSeconds is out of range";
  }
  if (
    timers.nightSeconds !== null &&
    !within(timers.nightSeconds, PHASE_DURATION_LIMITS.nightSeconds)
  ) {
    return "nightSeconds is out of range";
  }
  if (
    timers.votingSeconds !== null &&
    !within(timers.votingSeconds, PHASE_DURATION_LIMITS.votingSeconds)
  ) {
    return "votingSeconds is out of range";
  }
  const auto = settings.autoAdvance;
  if (
    auto !== undefined &&
    (!within(auto.afterRolesConfirmedSeconds, AUTO_ADVANCE_LIMITS) ||
      !within(auto.revealSeconds, AUTO_ADVANCE_LIMITS))
  ) {
    return "autoAdvance is out of range";
  }
  return null;
}

function durationMs(settings: GameSettings, phase: GamePhase): number | null {
  switch (phase) {
    case "NIGHT":
      return settings.timers.nightSeconds === null ? null : settings.timers.nightSeconds * 1000;
    case "DAY":
      return settings.timers.dayDiscussionSeconds * 1000;
    case "VOTING":
      return settings.timers.votingSeconds === null ? null : settings.timers.votingSeconds * 1000;
    case "NIGHT_RESOLUTION":
    case "VOTE_RESOLUTION":
      return settings.autoAdvance === undefined ? null : settings.autoAdvance.revealSeconds * 1000;
    default:
      return null;
  }
}

function moveTo(state: GameState, to: GamePhase, reason: string, ctx: EngineContext): EngineResult {
  const phase = transitionPhase(state.phase, {
    to,
    now: ctx.now,
    reason,
    eventId: ctx.newId(),
    durationMs: durationMs(state.settings, to),
  });
  if (!phase.ok) return phase;
  return ok({ ...state, phase: phase.value });
}

function requirePhase(state: GameState, phase: GamePhase): Result<never, DomainError> | null {
  return state.phase.phase === phase
    ? null
    : fail("INVALID_PHASE_TRANSITION", `this command requires ${phase}`);
}

/**
 * コマンドを 1 つ適用して次の状態を返す。元の状態は変更しない。
 *
 * コマンドの playerId / voterId が本当にその人の操作かどうか（認証）は呼び出し側で確かめること
 * （オンラインはサーバーがトークンで、1 台回しは手番の管理で保証する）。
 */
export function applyCommand(
  state: GameState,
  command: GameCommand,
  ctx: EngineContext,
): EngineResult {
  if (isTerminalPhase(state.phase.phase)) {
    return fail("INVALID_PHASE_TRANSITION", "the game is over");
  }
  if (state.phase.pausedAt !== null && command.type !== "CANCEL" && command.type !== "RESUME") {
    return fail("GAME_PAUSED", "game is paused");
  }
  switch (command.type) {
    case "CONFIRM_ROLE":
      return confirmRole(state, command.playerId, ctx);
    case "ADVANCE":
      return advance(state, command.force === true, ctx);
    case "SUBMIT_ABILITY":
      return submitAbility(state, command.playerId, command.abilityId, command.targetIds, ctx);
    case "CLEAR_ABILITY":
      return clearAbility(state, command.playerId, command.abilityId);
    case "COMPLETE_DUMMY": {
      const wrong = requirePhase(state, "NIGHT");
      if (wrong) return wrong;
      const task = state.night?.tasks[command.playerId];
      if (task === undefined || task.kind === "ABILITY") {
        return fail("FORBIDDEN", "no dummy task for this player");
      }
      if (!isDummyAnswerCorrect(task.challenge, command.answer)) {
        return fail("VALIDATION_FAILED", "incorrect answer");
      }
      return ok(markCompleted(state, command.playerId));
    }
    case "RESOLVE_NIGHT": {
      const wrong = requirePhase(state, "NIGHT");
      if (wrong) return wrong;
      const resolved = resolveNight(state, ctx.random);
      return moveTo({ ...resolved, night: null }, "NIGHT_RESOLUTION", "NIGHT_ENDED", ctx);
    }
    case "CAST_VOTE":
      return castVote(state, command.voterId, command.targetId);
    case "RESOLVE_VOTE": {
      const wrong = requirePhase(state, "VOTING");
      if (wrong) return wrong;
      if (state.settings.voting.method !== "PASS_DEVICE") {
        return fail("CONFLICT", "votes are not collected in this voting method");
      }
      const outcome = tallyVotes(state, ctx.random);
      return finishVote(state, { ...outcome, method: "PASS_DEVICE", deaths: [] }, ctx);
    }
    case "RECORD_EXECUTION":
      return recordExecution(state, command.targetId, ctx);
    case "EXTEND_DAY": {
      const wrong = requirePhase(state, "DAY");
      if (wrong) return wrong;
      if (
        !Number.isInteger(command.seconds) ||
        command.seconds <= 0 ||
        command.seconds > MAX_DAY_EXTENSION_SECONDS
      ) {
        return fail("VALIDATION_FAILED", "invalid extension");
      }
      const deadline = state.phase.deadlineAt;
      if (deadline === null) return fail("CONFLICT", "this phase has no deadline");
      return ok({
        ...state,
        phase: { ...state.phase, deadlineAt: Math.max(deadline, ctx.now) + command.seconds * 1000 },
      });
    }
    case "REQUEST_END_DAY":
      return requestEndDay(state, command.playerId, command.agree, ctx);
    case "PAUSE": {
      const phase = pausePhase(state.phase, ctx.now);
      return phase.ok ? ok({ ...state, phase: phase.value }) : phase;
    }
    case "RESUME": {
      const phase = resumePhase(state.phase, ctx.now);
      return phase.ok ? ok({ ...state, phase: phase.value }) : phase;
    }
    case "CANCEL": {
      const moved = moveTo(state, "CANCELLED", "CANCELLED", ctx);
      return moved.ok
        ? ok({ ...moved.value, night: null, voting: null, dayEndRequests: [] })
        : moved;
    }
  }
}

function confirmRole(state: GameState, playerId: string, ctx: EngineContext): EngineResult {
  const wrong = requirePhase(state, "ROLE_ASSIGNMENT");
  if (wrong) return wrong;
  if (findPlayer(state, playerId) === undefined) return fail("NOT_FOUND", "unknown player");
  const players = state.players.map((p) => (p.id === playerId ? { ...p, roleConfirmed: true } : p));
  const auto = state.settings.autoAdvance;
  // 自動進行: 全員がそろったら、少し間をおいて夜になる締切を付ける（P-37）。
  const deadlineAt =
    auto !== undefined && state.phase.deadlineAt === null && players.every((p) => p.roleConfirmed)
      ? ctx.now + auto.afterRolesConfirmedSeconds * 1000
      : state.phase.deadlineAt;
  return ok({ ...state, players, phase: { ...state.phase, deadlineAt } });
}

function advance(state: GameState, force: boolean, ctx: EngineContext): EngineResult {
  switch (state.phase.phase) {
    case "ROLE_ASSIGNMENT": {
      if (!force && state.players.some((p) => !p.roleConfirmed)) {
        return fail("CONFLICT", "not every player has confirmed the role");
      }
      return enterNight(state, 1, force ? "ROLES_FORCED" : "ROLES_CONFIRMED", ctx);
    }
    case "NIGHT_RESOLUTION": {
      const finished = finishIfDecided(state, ctx);
      if (finished !== null) return finished;
      return moveTo(
        { ...state, dayNumber: state.nightNumber, dayEndRequests: [] },
        "DAY",
        "DAWN",
        ctx,
      );
    }
    case "DAY":
      return startVoting(state, "DISCUSSION_ENDED", ctx);
    case "VOTE_RESOLUTION": {
      const last = state.voteHistory[state.voteHistory.length - 1];
      if (last?.result.type === "RUNOFF") {
        const voting = startVoteRound(state, last.round + 1, last.result.candidates);
        return moveTo({ ...state, voting }, "VOTING", "RUNOFF", ctx);
      }
      const finished = finishIfDecided(state, ctx);
      if (finished !== null) return finished;
      return enterNight(state, state.nightNumber + 1, "NIGHTFALL", ctx);
    }
    default:
      return fail("INVALID_PHASE_TRANSITION", `cannot advance from ${state.phase.phase}`);
  }
}

function startVoting(state: GameState, reason: string, ctx: EngineContext): EngineResult {
  const voting = startVoteRound(
    state,
    1,
    alivePlayers(state).map((p) => p.id),
  );
  return moveTo({ ...state, voting, dayEndRequests: [] }, "VOTING", reason, ctx);
}

function requestEndDay(
  state: GameState,
  playerId: string,
  agree: boolean,
  ctx: EngineContext,
): EngineResult {
  const wrong = requirePhase(state, "DAY");
  if (wrong) return wrong;
  if (findPlayer(state, playerId)?.alive !== true) {
    return fail("FORBIDDEN", "only living players can end the discussion");
  }
  const current = new Set(state.dayEndRequests ?? []);
  if (agree) current.add(playerId);
  else current.delete(playerId);
  // 席順に並べて保存する（押した順番を残さない）。
  const next: GameState = { ...state, dayEndRequests: sortBySeat(state, current) };
  const agreed = next.dayEndRequests?.length ?? 0;
  return agreed >= dayEndThreshold(next) ? startVoting(next, "DISCUSSION_AGREED", ctx) : ok(next);
}

function enterNight(
  state: GameState,
  nightNumber: number,
  reason: string,
  ctx: EngineContext,
): EngineResult {
  const moved = moveTo(state, "NIGHT", reason, ctx);
  if (!moved.ok) return moved;
  return ok(startNight(moved.value, nightNumber, ctx.random));
}

function finishIfDecided(state: GameState, ctx: EngineContext): EngineResult | null {
  const result = evaluateVictory(state.ruleset, state.players);
  if (result === null) return null;
  const moved = moveTo({ ...state, result, night: null, voting: null }, "FINISHED", "VICTORY", ctx);
  return moved;
}

function submitAbility(
  state: GameState,
  playerId: string,
  abilityId: string,
  targetIds: string[],
  ctx: EngineContext,
): EngineResult {
  const wrong = requirePhase(state, "NIGHT");
  if (wrong) return wrong;
  const night = state.night;
  const player = findPlayer(state, playerId);
  if (night === null || player === undefined || !player.alive) {
    return fail("FORBIDDEN", "this player cannot act tonight");
  }
  const task = night.tasks[playerId];
  if (task?.kind !== "ABILITY" || !task.abilityIds.includes(abilityId)) {
    return fail("FORBIDDEN", "this ability is not available tonight");
  }
  if (night.locked[playerId]?.includes(abilityId) === true) {
    return fail("CONFLICT", "this ability has already been used");
  }
  const ability = findAbility(state.ruleset, abilityId);
  const unique = new Set(targetIds);
  const allowed = new Set(selectableTargets(state, playerId, abilityId));
  if (
    unique.size !== targetIds.length ||
    targetIds.length < Math.max(1, ability.targetConfig.minTargets) ||
    targetIds.length > ability.targetConfig.maxTargets ||
    targetIds.some((id) => !allowed.has(id))
  ) {
    return fail("VALIDATION_FAILED", "invalid target");
  }

  let next: GameState = {
    ...state,
    night: {
      ...night,
      submissions: {
        ...night.submissions,
        [playerId]: { ...night.submissions[playerId], [abilityId]: [...targetIds] },
      },
    },
  };
  next = markCompleted(next, playerId);

  if (isImmediate(state, ability)) {
    // 1 台回し: 結果をこの場で出し、選び直せないようにする（D-025）。
    const results = investigations(next, player, ability, night.nightNumber, targetIds, ctx.random);
    const current = next.night as NonNullable<GameState["night"]>;
    next = {
      ...next,
      privateResults: [...next.privateResults, ...results],
      night: {
        ...current,
        locked: { ...current.locked, [playerId]: [...(current.locked[playerId] ?? []), abilityId] },
      },
    };
  }
  return ok(next);
}

function clearAbility(state: GameState, playerId: string, abilityId: string): EngineResult {
  const wrong = requirePhase(state, "NIGHT");
  if (wrong) return wrong;
  const night = state.night;
  if (night === null) return fail("FORBIDDEN", "no night in progress");
  if (night.locked[playerId]?.includes(abilityId) === true) {
    return fail("CONFLICT", "this ability has already been used");
  }
  const own = { ...night.submissions[playerId] };
  delete own[abilityId];
  return ok({
    ...state,
    night: { ...night, submissions: { ...night.submissions, [playerId]: own } },
  });
}

function markCompleted(state: GameState, playerId: string): GameState {
  const night = state.night;
  if (night === null) return state;
  return { ...state, night: { ...night, completed: { ...night.completed, [playerId]: true } } };
}

function castVote(state: GameState, voterId: string, targetId: string | null): EngineResult {
  const wrong = requirePhase(state, "VOTING");
  if (wrong) return wrong;
  const round = state.voting;
  if (round === null || state.settings.voting.method !== "PASS_DEVICE") {
    return fail("CONFLICT", "votes are not collected in this voting method");
  }
  if (findPlayer(state, voterId)?.alive !== true) {
    return fail("FORBIDDEN", "only living players can vote");
  }
  if (targetId !== null && !voteOptions(state, voterId).includes(targetId)) {
    return fail("VALIDATION_FAILED", "invalid vote target");
  }
  return ok({ ...state, voting: { ...round, votes: { ...round.votes, [voterId]: targetId } } });
}

function recordExecution(
  state: GameState,
  targetId: string | null,
  ctx: EngineContext,
): EngineResult {
  const wrong = requirePhase(state, "VOTING");
  if (wrong) return wrong;
  const round = state.voting;
  if (round === null || state.settings.voting.method !== "POINT_AND_INPUT") {
    return fail("CONFLICT", "execution is recorded only in the point-and-input method");
  }
  if (targetId !== null && findPlayer(state, targetId)?.alive !== true) {
    return fail("VALIDATION_FAILED", "invalid execution target");
  }
  // 一斉指さし方式では、誰が誰に投票したかは記録しない（P-33）。
  return finishVote(
    state,
    {
      dayNumber: round.dayNumber,
      round: round.round,
      method: "POINT_AND_INPUT",
      votes: [],
      tally: {},
      result:
        targetId === null
          ? { type: "NO_EXECUTION" }
          : { type: "EXECUTED", playerId: targetId, byRandom: false },
      deaths: [],
    },
    ctx,
  );
}

function finishVote(state: GameState, outcome: VoteOutcome, ctx: EngineContext): EngineResult {
  let next: GameState = { ...state, voting: null };
  const { result } = outcome;
  if (result.type === "EXECUTED") {
    const { players, deaths } = applyDeaths(state, new Map([[result.playerId, "EXECUTION"]]), {
      nightNumber: null,
      dayNumber: outcome.dayNumber,
    });
    next = {
      ...next,
      players,
      executions: { ...state.executions, [outcome.dayNumber]: result.playerId },
    };
    outcome = { ...outcome, deaths };
  } else if (result.type === "NO_EXECUTION") {
    next = { ...next, executions: { ...state.executions, [outcome.dayNumber]: null } };
  }
  next = { ...next, voteHistory: [...state.voteHistory, outcome] };
  return moveTo(next, "VOTE_RESOLUTION", "VOTE_CLOSED", ctx);
}
