import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import type {
  GameState,
  PlayerGameView,
  PublicGameView,
  SpectatorGameView,
  ViewerGameView,
} from "@werewolf-gm/game-engine";
import type {
  ClientCommandMessage,
  RoomSettings,
  RoomSnapshot,
  ServerEvent,
  ServerMessage,
} from "@werewolf-gm/shared";
import { DEFAULT_ROOM_SETTINGS } from "@werewolf-gm/shared";
import type { TestSocket } from "./client";
import { TestClient } from "./client";

type CommandBody = ClientCommandMessage extends infer M
  ? M extends ClientCommandMessage
    ? Omit<M, "commandId" | "phaseVersion">
    : never
  : never;

/** 最短の時間設定（統合テスト・E2E 用）。 */
export const FAST_SETTINGS: RoomSettings = {
  ...DEFAULT_ROOM_SETTINGS,
  timers: { dayDiscussionSeconds: 30, nightSeconds: 10, votingSeconds: 10 },
};

/**
 * WebSocket でつながった 1 人分（GM または参加者）。届いたイベントを反映して、
 * 今の画面情報を持つ。受け取ったメッセージはすべて `received` に残す（漏れの検査用）。
 */
export class Seat {
  snapshot: RoomSnapshot | null = null;
  game: ViewerGameView | null = null;
  readonly received: ServerMessage[] = [];
  private lastSequence = 0;

  constructor(
    readonly name: string,
    readonly client: TestClient,
    readonly socket: TestSocket,
    readonly playerId: string | null,
  ) {}

  async hello(): Promise<void> {
    const snap = await this.socket.hello(this.lastSequence);
    this.received.push(snap);
    this.snapshot = snap.snapshot;
    this.game = snap.snapshot.game as ViewerGameView | null;
    this.lastSequence = snap.snapshot.lastSequence;
  }

  /** 届いたイベントを反映する（ACK / ERROR は残す）。 */
  drain(): ServerEvent[] {
    const events: ServerEvent[] = [];
    for (let i = 0; i < this.socket.messages.length;) {
      const m = this.socket.messages[i];
      if (
        m !== undefined &&
        typeof m !== "string" &&
        (m.type === "EVENT" || m.type === "PRESENCE")
      ) {
        this.socket.messages.splice(i, 1);
        this.received.push(m);
        if (m.type === "EVENT") {
          events.push(m.event);
          this.apply(m.event);
        }
      } else {
        i++;
      }
    }
    return events;
  }

  private apply(event: ServerEvent): void {
    if (event.sequence !== this.lastSequence + 1) {
      throw new Error(`${this.name}: sequence gap ${this.lastSequence} -> ${event.sequence}`);
    }
    this.lastSequence = event.sequence;
    if (event.eventType === "GAME_UPDATED") {
      this.game = event.payload.game as ViewerGameView | null;
    } else if (event.eventType === "ROOM_UPDATED" && this.snapshot !== null) {
      this.snapshot = { ...this.snapshot, room: event.payload.room };
    }
  }

  /** 条件を満たすまで待つ。 */
  async until(predicate: (seat: Seat) => boolean, timeoutMs = 3000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      this.drain();
      if (predicate(this)) return;
      if (Date.now() > deadline) {
        throw new Error(`${this.name}: condition not met (phase ${this.phase()})`);
      }
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  phase(): string | null {
    return this.game?.view.phase ?? this.snapshot?.room.phase ?? null;
  }

  phaseVersion(): number {
    return this.game?.view.phaseVersion ?? this.snapshot?.room.phaseVersion ?? 0;
  }

  /** 生存者の画面情報（死亡者・GM なら例外）。 */
  player(): PlayerGameView {
    if (this.game?.kind !== "PLAYER") throw new Error(`${this.name} is not a living player`);
    return this.game.view;
  }

  spectator(): SpectatorGameView {
    if (this.game?.kind !== "SPECTATOR") throw new Error(`${this.name} is not a spectator`);
    return this.game.view;
  }

  publicView(): PublicGameView {
    if (this.game === null) throw new Error(`${this.name} has no game`);
    return this.game.view;
  }

  roleId(): string {
    const game = this.game;
    if (game === null || game.kind === "GM") throw new Error(`${this.name} has no role`);
    return game.view.self.roleId;
  }

  /** 操作を送り、ACK か ERROR を受け取る。phaseVersion は今の画面のもの。 */
  async command(
    body: CommandBody,
    options: { commandId?: string; phaseVersion?: number } = {},
  ): Promise<Extract<ServerMessage, { type: "ACK" | "ERROR" }>> {
    this.drain();
    const commandId = options.commandId ?? crypto.randomUUID();
    this.socket.send({
      ...body,
      commandId,
      phaseVersion: options.phaseVersion ?? this.phaseVersion(),
    });
    const deadline = Date.now() + 3000;
    for (;;) {
      const index = this.socket.messages.findIndex(
        (m) =>
          typeof m !== "string" &&
          (m.type === "ACK" || m.type === "ERROR") &&
          m.commandId === commandId,
      );
      if (index >= 0) {
        const reply = this.socket.messages.splice(index, 1)[0] as Extract<
          ServerMessage,
          { type: "ACK" | "ERROR" }
        >;
        this.received.push(reply);
        this.drain();
        return reply;
      }
      if (Date.now() > deadline) throw new Error(`${this.name}: no reply to ${body.type}`);
      await new Promise((r) => setTimeout(r, 10));
      this.drain();
    }
  }

  async ok(body: CommandBody): Promise<void> {
    const reply = await this.command(body);
    if (reply.type !== "ACK") {
      throw new Error(`${this.name}: ${body.type} rejected: ${reply.code} ${reply.message}`);
    }
  }
}

export interface Table {
  roomId: string;
  code: string;
  gm: Seat;
  players: Seat[];
}

/** GM がルームを作り、names の人数が参加して全員が接続した状態を作る。 */
export async function setUpTable(names: string[], settings = FAST_SETTINGS): Promise<Table> {
  const gmClient = new TestClient();
  await gmClient.becomeGm();
  const { roomId, code } = await gmClient.createRoom();
  const gm = new Seat("GM", gmClient, await gmClient.connect(roomId, "gm"), null);
  await gm.hello();
  const players: Seat[] = [];
  for (const name of names) {
    const client = new TestClient();
    const joined = await client.join(roomId, name);
    if (joined.status !== 201) throw new Error(`join failed: ${joined.status}`);
    const seat = new Seat(name, client, await client.connect(roomId), joined.body.playerId);
    await seat.hello();
    players.push(seat);
  }
  await gm.ok({ type: "GM_COMMAND", command: { type: "UPDATE_SETTINGS", settings } });
  for (const seat of [gm, ...players]) {
    await seat.until((s) => JSON.stringify(s.snapshot?.room.settings) === JSON.stringify(settings));
  }
  return { roomId, code, gm, players };
}

/** ルームの DO に保存されたゲームの状態（テストで正解を知るためだけに使う）。 */
export async function storedGame(roomId: string): Promise<GameState | null> {
  const stub = env.ROOM.getByName(roomId);
  return runInDurableObject(
    stub,
    (_instance, state) => state.storage.kv.get<GameState>("game") ?? null,
  );
}

/**
 * 今のフェーズの締切を過ぎたことにする。保存されたゲームの締切とタイマーを過去にずらし、
 * DO を作り直して（再起動からの復旧も兼ねる）、runAlarm なら Alarm を実行する。
 */
export async function expireDeadline(roomId: string, runAlarm = true): Promise<void> {
  const stub = env.ROOM.getByName(roomId);
  await runInDurableObject(stub, (_instance, state) => {
    const game = state.storage.kv.get<GameState>("game");
    if (game?.phase.deadlineAt === null || game === undefined) {
      throw new Error("no deadline to expire");
    }
    const past = Date.now() - 1;
    state.storage.kv.put("game", { ...game, phase: { ...game.phase, deadlineAt: past } });
    state.storage.sql.exec(`UPDATE timers SET due_at = ? WHERE timer_key = 'game-progress'`, past);
  });
  await evictDurableObject(stub);
  if (runAlarm) await runDurableObjectAlarm(stub);
}

/** 全員の画面が指定のフェーズになるまで待つ。 */
export async function allIn(seats: Seat[], phase: string, timeoutMs = 3000): Promise<void> {
  for (const seat of seats) await seat.until((s) => s.phase() === phase, timeoutMs);
}

/** 夜の操作: ダミーは正解し、能力は chooser が選んだ相手に使う（null なら使わない）。 */
export async function playNight(
  seats: Seat[],
  chooser: (seat: Seat, abilityId: string, options: string[]) => string | null = () => null,
): Promise<void> {
  const { solveDummyChallenge } = await import("@werewolf-gm/game-engine");
  for (const seat of seats) {
    const game = seat.game;
    if (game === null || game.kind === "GM") continue;
    const night = game.view.night;
    if (night === null) continue;
    if (night.task.kind !== "ABILITY") {
      await seat.ok({
        type: "PLAYER_ACTION",
        action: { type: "DUMMY", answer: solveDummyChallenge(night.task.challenge) },
      });
      continue;
    }
    if (game.kind !== "PLAYER") continue;
    for (const ability of game.view.night?.abilities ?? []) {
      const target = chooser(seat, ability.abilityId, ability.selectableTargetIds);
      if (target === null) continue;
      await seat.ok({
        type: "PLAYER_ACTION",
        action: { type: "ABILITY", abilityId: ability.abilityId, targetIds: [target] },
      });
    }
  }
}

export function closeAll(table: Table): void {
  for (const seat of [table.gm, ...table.players]) seat.socket.close();
}
