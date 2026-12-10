import { describe, expect, it } from "vitest";
import type { GameState } from "@werewolf-gm/game-engine";
import type { ServerEvent } from "@werewolf-gm/shared";
import type { Seat } from "../support/game";
import {
  FAST_SETTINGS,
  allIn,
  closeAll,
  expireDeadline,
  playNight,
  setUpTable,
  storedGame,
} from "../support/game";

const SEVEN = ["一郎", "二郎", "三郎", "四郎", "五郎", "六郎", "七郎"];
const SETTINGS = {
  ...FAST_SETTINGS,
  composition: { werewolf: 2, seer: 1, knight: 1, villager: 3 },
};

/** ゲームの状態の内部の項目。どの受信者の画面情報にも出てはならない。 */
const INTERNAL_KEYS = [
  "submissions",
  "tasks",
  "previousTargets",
  "abilityUses",
  "executions",
  "ruleset",
  "linkedTo",
  "death",
  "dayEndRequests",
];

function keysOf(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const v of value) keysOf(v, into);
  } else if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      into.add(k);
      keysOf(v, into);
    }
  }
  return into;
}

function gameEvents(seat: Seat): Extract<ServerEvent, { eventType: "GAME_UPDATED" }>[] {
  return seat.received.flatMap((m) =>
    m.type === "EVENT" && m.event.eventType === "GAME_UPDATED" ? [m.event] : [],
  );
}

/** 受信者が知ってよい「人 → 役職」（本人と、仲間として知らされる人）。 */
function allowedRoles(game: GameState, playerId: string): Map<string, string> {
  const self = game.players.find((p) => p.id === playerId)!;
  const allowed = new Map([[self.id, self.roleId]]);
  if (self.roleId === "werewolf") {
    for (const p of game.players) if (p.roleId === "werewolf") allowed.set(p.id, p.roleId);
  }
  if (self.linkedTo !== null) {
    const partner = game.players.find((p) => p.id === self.linkedTo)!;
    allowed.set(partner.id, partner.roleId);
  }
  return allowed;
}

/** 受け取った全メッセージを調べる（終了前のもの）。 */
function checkNoLeaks(seat: Seat, truth: GameState): void {
  const messages = [
    ...seat.received.flatMap((m) => (m.type === "SNAPSHOT" ? [m.snapshot.game] : [])),
    ...gameEvents(seat).map((e) => e.payload.game),
  ];
  for (const game of messages) {
    if (game === null) continue;
    const view = game.view as Record<string, unknown>;
    if (view.revealedRoles !== null) continue; // 終了後は全員の役職を公開する（P-13）
    const keys = keysOf(view);
    for (const k of INTERNAL_KEYS) expect(keys.has(k), `${seat.name}: ${k}`).toBe(false);

    if (seat.playerId === null) {
      // GM（Phase 4 は公開情報だけ。D-033）。
      expect(keys.has("roleId"), "GM must not see roles").toBe(false);
      expect(keys.has("privateResults")).toBe(false);
      continue;
    }
    const allowed = allowedRoles(truth, seat.playerId);
    const self = view.self as { id: string; roleId: string };
    expect(self.id).toBe(seat.playerId);
    expect(allowed.get(self.id)).toBe(self.roleId);
    for (const ally of view.allies as { playerId: string; roleId: string }[]) {
      expect(allowed.get(ally.playerId), `${seat.name} sees ${ally.playerId}`).toBe(ally.roleId);
    }
    for (const r of (view.privateResults ?? []) as { playerId: string }[]) {
      expect(r.playerId).toBe(seat.playerId);
    }
    const night = view.night as {
      abilities?: { locked: unknown; teammateChoices: unknown[] }[];
    } | null;
    for (const a of night?.abilities ?? []) {
      // 自分の能力の「選び直せない」印だけ（内部の人ごとの記録ではない）。
      expect(typeof a.locked).toBe("boolean");
      if (allowed.get(seat.playerId) !== "werewolf") expect(a.teammateChoices).toEqual([]);
    }
  }
}

function payloadBytes(event: ServerEvent): number {
  return new TextEncoder().encode(JSON.stringify(event.payload)).length;
}

describe("no secrets reach the wrong recipient (UNAS 第10章 / P-35 / P-42)", () => {
  it("checks every message of a 7-player game", async () => {
    const table = await setUpTable(SEVEN, SETTINGS);
    const { roomId, gm, players } = table;
    const all = [gm, ...players];
    await gm.ok({ type: "GM_COMMAND", command: { type: "START" } });
    await allIn(all, "ROLE_ASSIGNMENT");
    for (const p of players) await p.ok({ type: "PLAYER_READY" });
    await expireDeadline(roomId);
    await allIn(all, "NIGHT");

    // 夜の始まりの画面情報は、役職に関係なく全員同じ長さ（P-42）。
    const nightStart = players.map((p) => payloadBytes(gameEvents(p).at(-1)!));
    expect(new Set(nightStart).size).toBe(1);
    expect(nightStart[0]! % 1024).toBe(0);

    await playNight(players);
    await expireDeadline(roomId);
    await allIn(all, "NIGHT_RESOLUTION");
    // 夜明けも同じ長さ（占い師にだけ結果が入っていても）。
    const dawn = players.map((p) => payloadBytes(gameEvents(p).at(-1)!));
    expect(new Set(dawn).size).toBe(1);

    await expireDeadline(roomId);
    await allIn(all, "DAY");
    for (const p of players.slice(0, 4)) await p.ok({ type: "PLAYER_END_DAY", agree: true });
    await allIn(all, "VOTING");

    // 村人の 1 人を処刑する。
    const truth = (await storedGame(roomId))!;
    const roleOf = (seat: Seat) => truth.players.find((p) => p.id === seat.playerId)!.roleId;
    const villagers = players.filter((p) => roleOf(p) === "villager");
    const wolves = players.filter((p) => roleOf(p) === "werewolf");
    const executed = villagers[0]!;
    for (const p of players) {
      if (p !== executed) await p.ok({ type: "PLAYER_VOTE", targetId: executed.playerId });
    }
    await expireDeadline(roomId);
    await allIn(all, "VOTE_RESOLUTION");
    await expireDeadline(roomId);
    await allIn(all, "NIGHT");

    // 死亡者は観戦用ダミー（UNAS 第6章）。
    expect(executed.spectator().night?.task.kind).toBe("SPECTATOR");

    // 人狼が襲撃先を選んでも、人狼以外には何も届かない（P-35）。
    for (const seat of all) seat.drain();
    const before = new Map(all.map((s) => [s, s.received.length]));
    const victim = villagers[1]!;
    await wolves[0]!.ok({
      type: "PLAYER_ACTION",
      action: { type: "ABILITY", abilityId: "werewolf.attack", targetIds: [victim.playerId!] },
    });
    await wolves[1]!.until((s) => s.received.length > before.get(s)!);
    await new Promise((r) => setTimeout(r, 100));
    for (const seat of all) {
      seat.drain();
      const grew = seat.received.length - before.get(seat)!;
      if (seat === wolves[0])
        expect(grew).toBe(2); // 自分の画面情報と ACK
      else if (seat === wolves[1])
        expect(grew).toBe(1); // 仲間の選択（D-007）
      else expect(grew, `${seat.name} must not notice`).toBe(0);
    }
    // 届いた 2 人分の画面情報も、夜の長さにそろっている。
    const wolfSizes = wolves.map((w) => payloadBytes(gameEvents(w).at(-1)!));
    expect(wolfSizes[0]).toBe(wolfSizes[1]);
    expect(wolfSizes[0]! % 1024).toBe(0);

    // 死亡者は能力・投票・議論の終了を使えない（UNAS 6.3）。
    const deadAbility = await executed.command({
      type: "PLAYER_ACTION",
      action: { type: "ABILITY", abilityId: "werewolf.attack", targetIds: [victim.playerId!] },
    });
    expect(deadAbility).toMatchObject({ type: "ERROR", code: "FORBIDDEN" });

    await playNight(
      players.filter((p) => p !== wolves[0]),
      (seat, abilityId, options) =>
        abilityId === "werewolf.attack" ? victim.playerId : (options[0] ?? null),
    );
    await expireDeadline(roomId);
    await allIn(all, "NIGHT_RESOLUTION");
    await expireDeadline(roomId);
    const phase = players[1]!.phase();
    if (phase === "DAY") {
      const vote = await executed.command({ type: "PLAYER_END_DAY", agree: true });
      expect(vote).toMatchObject({ type: "ERROR", code: "FORBIDDEN" });
    }

    const final = (await storedGame(roomId))!;
    for (const seat of all) {
      seat.drain();
      checkNoLeaks(seat, final);
    }
    closeAll(table);
  });

  it("does not let a dead player vote", async () => {
    const table = await setUpTable(SEVEN, SETTINGS);
    const { roomId, gm, players } = table;
    const all = [gm, ...players];
    await gm.ok({ type: "GM_COMMAND", command: { type: "START" } });
    await allIn(all, "ROLE_ASSIGNMENT");
    await gm.ok({ type: "GM_COMMAND", command: { type: "FORCE_ADVANCE" } });
    await allIn(all, "NIGHT");
    await expireDeadline(roomId);
    await allIn(all, "NIGHT_RESOLUTION");
    await expireDeadline(roomId);
    await allIn(all, "DAY");
    await expireDeadline(roomId);
    await allIn(all, "VOTING");
    const truth = (await storedGame(roomId))!;
    const villager = players.find(
      (p) => truth.players.find((q) => q.id === p.playerId)!.roleId === "villager",
    )!;
    for (const p of players) {
      if (p !== villager) await p.ok({ type: "PLAYER_VOTE", targetId: villager.playerId });
    }
    await expireDeadline(roomId);
    await allIn(all, "VOTE_RESOLUTION");
    await expireDeadline(roomId);
    await allIn(all, "NIGHT");
    await expireDeadline(roomId);
    await expireDeadline(roomId);
    await allIn(all, "DAY");
    await expireDeadline(roomId);
    await allIn(all, "VOTING");
    const reply = await villager.command({ type: "PLAYER_VOTE", targetId: null });
    expect(reply).toMatchObject({ type: "ERROR", code: "FORBIDDEN" });
    closeAll(table);
  });
});
