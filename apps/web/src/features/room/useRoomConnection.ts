import { useEffect } from "react";
import { ApiError, api } from "../../services/api";
import { RoomSocket } from "../../services/room-socket";
import { useRoomStore } from "../../stores/room-store";

/** ルームへの WebSocket 接続を画面の表示中だけ維持する。 */
export function useRoomConnection(roomId: string | undefined, as: "gm" | "player"): void {
  useEffect(() => {
    if (roomId === undefined) return;
    const store = useRoomStore.getState();
    store.reset();
    const socket = new RoomSocket({
      roomId,
      as,
      lastSequence: () => useRoomStore.getState().lastSequence,
      onStatus: (status) => useRoomStore.getState().setStatus(status),
      onMessage: (message) => {
        if (useRoomStore.getState().apply(message)) socket.resync();
      },
      checkAccess: async () => {
        try {
          await api.snapshot(roomId, as);
          return true;
        } catch (error) {
          return !(error instanceof ApiError && [401, 403, 404].includes(error.status));
        }
      },
    });
    socket.start();
    return () => socket.stop();
  }, [roomId, as]);
}
