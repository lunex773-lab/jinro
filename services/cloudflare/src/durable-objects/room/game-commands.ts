import type { GameCommand } from "@werewolf-gm/game-engine";
import type { ClientCommandMessage, Result, RoomSettings } from "@werewolf-gm/shared";
import { err, ok } from "@werewolf-gm/shared";

/**
 * 操作した人。誰の操作かは接続の認証情報だけから決め、メッセージの中の ID は使わない（P-36）。
 * - GM: GM として接続している人
 * - PLAYER: 参加者。isGm は GM のロビー画面から参加した GM 本人（P-39）
 */
export type Actor = { kind: "GM" } | { kind: "PLAYER"; playerId: string; isGm: boolean };

/** DO が行う処理。 */
export type Operation =
  | {
      kind: "ENGINE";
      command: GameCommand;
      /** 監査ログに残す操作名（参加者の通常の操作は残さない）。 */
      audit: string | null;
    }
  | { kind: "UPDATE_SETTINGS"; settings: RoomSettings }
  | { kind: "REMOVE_PLAYER"; playerId: string }
  | { kind: "START" }
  | { kind: "REMATCH" };

function isGmActor(actor: Actor): boolean {
  return actor.kind === "GM" || actor.isGm;
}

/** クライアントのメッセージを DO の処理に変換する。権限がなければ FORBIDDEN。 */
export function toOperation(actor: Actor, message: ClientCommandMessage): Result<Operation> {
  if (message.type === "GM_COMMAND") {
    if (!isGmActor(actor)) return err({ code: "FORBIDDEN", message: "GM only" });
    const command = message.command;
    switch (command.type) {
      case "UPDATE_SETTINGS":
        return ok({ kind: "UPDATE_SETTINGS", settings: command.settings });
      case "REMOVE_PLAYER":
        return ok({ kind: "REMOVE_PLAYER", playerId: command.playerId });
      case "START":
        return ok({ kind: "START" });
      case "REMATCH":
        return ok({ kind: "REMATCH" });
      case "FORCE_ADVANCE":
        return ok({
          kind: "ENGINE",
          command: { type: "ADVANCE", force: true },
          audit: "FORCE_ADVANCED",
        });
      case "PAUSE":
        return ok({ kind: "ENGINE", command: { type: "PAUSE" }, audit: "GAME_PAUSED" });
      case "RESUME":
        return ok({ kind: "ENGINE", command: { type: "RESUME" }, audit: "GAME_RESUMED" });
      case "CANCEL":
        return ok({ kind: "ENGINE", command: { type: "CANCEL" }, audit: "GAME_CANCELLED" });
    }
  }

  if (actor.kind !== "PLAYER") return err({ code: "FORBIDDEN", message: "players only" });
  const playerId = actor.playerId;
  const engine = (command: GameCommand): Result<Operation> =>
    ok({ kind: "ENGINE", command, audit: null });
  switch (message.type) {
    case "PLAYER_READY":
      return engine({ type: "CONFIRM_ROLE", playerId });
    case "PLAYER_ACTION":
      return message.action.type === "ABILITY"
        ? engine({
            type: "SUBMIT_ABILITY",
            playerId,
            abilityId: message.action.abilityId,
            targetIds: message.action.targetIds,
          })
        : engine({ type: "COMPLETE_DUMMY", playerId, answer: message.action.answer });
    case "PLAYER_CANCEL_ACTION":
      return engine({ type: "CLEAR_ABILITY", playerId, abilityId: message.abilityId });
    case "PLAYER_VOTE":
      return engine({ type: "CAST_VOTE", voterId: playerId, targetId: message.targetId });
    case "PLAYER_END_DAY":
      return engine({ type: "REQUEST_END_DAY", playerId, agree: message.agree });
  }
}
