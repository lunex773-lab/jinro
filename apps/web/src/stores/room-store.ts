import { create } from "zustand";
import type { PublicGameView } from "@werewolf-gm/game-engine";
import type {
  PlayerPublicView,
  RoomSnapshot,
  ServerEvent,
  ServerMessage,
} from "@werewolf-gm/shared";
import type { ConnectionStatus } from "../services/room-socket";

interface RoomState {
  snapshot: RoomSnapshot | null;
  lastSequence: number;
  /** サーバー時刻 - 端末時刻（ms）。締切の表示に使う。確定はサーバーが行う。 */
  serverTimeOffset: number;
  status: ConnectionStatus;
  lastError: string | null;
  reset: () => void;
  setStatus: (status: ConnectionStatus) => void;
  /** メッセージを反映する。番号の飛びを検出したら true（差分の取り直しが必要）。 */
  apply: (message: ServerMessage) => boolean;
}

const initial = {
  snapshot: null,
  lastSequence: 0,
  serverTimeOffset: 0,
  status: "connecting" as ConnectionStatus,
  lastError: null,
};

function applyEvent(snapshot: RoomSnapshot, event: ServerEvent): RoomSnapshot {
  switch (event.eventType) {
    case "PLAYER_JOINED": {
      const exists = snapshot.players.some((p) => p.playerId === event.payload.player.playerId);
      return exists
        ? snapshot
        : { ...snapshot, players: [...snapshot.players, event.payload.player] };
    }
    case "PLAYER_LEFT":
      return {
        ...snapshot,
        players: snapshot.players.filter((p) => p.playerId !== event.payload.playerId),
      };
    case "ROOM_UPDATED":
      return { ...snapshot, room: event.payload.room };
    case "GAME_UPDATED": {
      const { game } = event.payload;
      if (game === null) return { ...snapshot, game };
      // ゲーム中のフェーズは画面情報が正（ルーム情報はルームの状態が変わったときだけ届く）。
      const view = game.view as PublicGameView;
      return {
        ...snapshot,
        game,
        room: {
          ...snapshot.room,
          phase: view.phase,
          phaseVersion: view.phaseVersion,
          deadlineAt: view.deadlineAt,
          paused: view.paused,
        },
      };
    }
  }
}

function setConnected(players: PlayerPublicView[], playerId: string, connected: boolean) {
  return players.map((p) => (p.playerId === playerId ? { ...p, connected } : p));
}

export const useRoomStore = create<RoomState>((set, get) => ({
  ...initial,
  reset: () => set(initial),
  setStatus: (status) => set({ status }),
  apply: (message) => {
    const state = get();
    switch (message.type) {
      case "SNAPSHOT":
        set({
          snapshot: message.snapshot,
          lastSequence: message.snapshot.lastSequence,
          serverTimeOffset: message.snapshot.serverTime - Date.now(),
          lastError: null,
        });
        return false;
      case "EVENT": {
        const { event } = message;
        if (state.snapshot === null || event.sequence <= state.lastSequence) return false;
        if (event.sequence > state.lastSequence + 1) return true;
        set({ snapshot: applyEvent(state.snapshot, event), lastSequence: event.sequence });
        return false;
      }
      case "PRESENCE":
        if (state.snapshot !== null) {
          set({
            snapshot: {
              ...state.snapshot,
              players: setConnected(
                state.snapshot.players,
                message.playerId,
                message.eventType === "PLAYER_RECONNECTED",
              ),
            },
          });
        }
        return false;
      case "ACK":
        return false;
      case "ERROR":
        set({ lastError: message.code });
        return false;
    }
  },
}));
