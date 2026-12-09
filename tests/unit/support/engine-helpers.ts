import type {
  EngineContext,
  GameCommand,
  GameSettings,
  GameState,
  RoleCounts,
} from "@werewolf-gm/game-engine";
import {
  DEFAULT_GAME_SETTINGS,
  ROLE_IDS,
  applyCommand,
  createGame,
  playerView,
  seededRandom,
  solveDummyChallenge,
} from "@werewolf-gm/game-engine";

let counter = 0;

export function makeContext(seed = 1, now = 1_000_000): EngineContext {
  return { now, random: seededRandom(seed), newId: () => `id-${++counter}` };
}

export function settingsWith(overrides: Partial<GameSettings> = {}): GameSettings {
  return {
    ...DEFAULT_GAME_SETTINGS,
    ...overrides,
    voting: { ...DEFAULT_GAME_SETTINGS.voting, ...overrides.voting },
    knight: { ...DEFAULT_GAME_SETTINGS.knight, ...overrides.knight },
    timers: { ...DEFAULT_GAME_SETTINGS.timers, ...overrides.timers },
  };
}

/** 席順に役職を固定したゲームを作る（配役のランダムを避けてルールを確かめるため）。p0, p1, ... の順。 */
export function gameWithRoles(
  roles: string[],
  settings: GameSettings = settingsWith(),
  ctx: EngineContext = makeContext(),
): GameState {
  const counts: RoleCounts = {};
  for (const r of roles) counts[r] = (counts[r] ?? 0) + 1;
  const created = createGame(
    {
      players: roles.map((_, i) => ({ id: `p${i}`, name: `P${i}` })),
      counts,
      settings,
    },
    ctx,
  );
  if (!created.ok) throw new Error(created.error.message);
  const lovers = roles.flatMap((r, i) => (r === ROLE_IDS.lover ? [`p${i}`] : []));
  return {
    ...created.value,
    players: created.value.players.map((p, i) => ({
      ...p,
      roleId: roles[i] as string,
      linkedTo:
        lovers.length === 2 && lovers.includes(p.id)
          ? (lovers.find((id) => id !== p.id) ?? null)
          : null,
    })),
  };
}

/** コマンドを順に適用する。失敗したら例外。 */
export function run(state: GameState, commands: GameCommand[], ctx = makeContext()): GameState {
  let current = state;
  for (const command of commands) {
    const result = applyCommand(current, command, ctx);
    if (!result.ok) {
      throw new Error(`${command.type} failed: ${result.error.code} ${result.error.message}`);
    }
    current = result.value;
  }
  return current;
}

/** 全員の配役確認を済ませて最初の夜に入る。 */
export function startFirstNight(state: GameState, ctx = makeContext()): GameState {
  return run(
    state,
    [
      ...state.players.map((p) => ({ type: "CONFIRM_ROLE" as const, playerId: p.id })),
      { type: "ADVANCE" },
    ],
    ctx,
  );
}

/** ダミー操作の人は正解して、夜を解決する。 */
export function finishNight(state: GameState, ctx = makeContext()): GameState {
  let current = state;
  for (const player of current.players) {
    const task = current.night?.tasks[player.id];
    if (task !== undefined && task.kind !== "ABILITY") {
      current = run(
        current,
        [
          {
            type: "COMPLETE_DUMMY",
            playerId: player.id,
            answer: solveDummyChallenge(task.challenge),
          },
        ],
        ctx,
      );
    }
  }
  return run(current, [{ type: "RESOLVE_NIGHT" }], ctx);
}

/** 夜明け → 昼 → 投票まで進める。 */
export function toVoting(state: GameState, ctx = makeContext()): GameState {
  return run(state, [{ type: "ADVANCE" }, { type: "ADVANCE" }], ctx);
}

/** 投票 → 夜まで（指定の人を処刑。null は全員棄権）。 */
export function executeAndNight(
  state: GameState,
  targetId: string | null,
  ctx = makeContext(),
): GameState {
  // 処刑される本人以外の全員がその人に投票する（本人は自分に投票できないので棄権）。
  const commands: GameCommand[] = state.players
    .filter((p) => p.alive && p.id !== targetId)
    .map((v) => ({ type: "CAST_VOTE", voterId: v.id, targetId }));
  return run(state, [...commands, { type: "RESOLVE_VOTE" }, { type: "ADVANCE" }], ctx);
}

export function viewOf(state: GameState, playerId: string) {
  const view = playerView(state, playerId);
  if (view === null) throw new Error(`no view for ${playerId}`);
  return view;
}
