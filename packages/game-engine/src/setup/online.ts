import type { RoomSettings } from "@werewolf-gm/shared";
import { AUTO_ADVANCE_SECONDS } from "@werewolf-gm/shared";
import type { GameSettings } from "../game/types";
import type { RoleCounts } from "./composition";
import { recommendedComposition } from "./composition";

/**
 * オンライン（AUTO_GM）のゲーム設定をルームの設定から作る（P-38）。
 * 投票は各自のスマホ（PASS_DEVICE）、占い・霊媒の結果は夜明け（D-011）、自動進行あり（P-37）。
 */
export function onlineGameSettings(room: RoomSettings): GameSettings {
  return {
    knight: { ...room.knight },
    voting: { method: "PASS_DEVICE", ...room.voting },
    resultTiming: "AT_DAWN",
    timers: { ...room.timers },
    autoAdvance: { ...AUTO_ADVANCE_SECONDS },
  };
}

/** 実際に使う配役。設定が null なら参加人数に合わせたおすすめ配役（P-27）。 */
export function resolveComposition(room: RoomSettings, playerCount: number): RoleCounts | null {
  return room.composition ?? recommendedComposition(playerCount);
}
