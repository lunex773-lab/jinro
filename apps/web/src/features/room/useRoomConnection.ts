import { useCallback, useEffect, useState } from "react";
import { ApiError, api } from "../../services/api";
import { RoomSocket } from "../../services/room-socket";
import { useRoomStore } from "../../stores/room-store";
import type { CommandBody, CommandReply } from "../online/commands";
import { CommandClient } from "../online/commands";

/** 操作を送り、返事（受け付けたか・拒否の理由）を待つ。 */
export type RunCommand = (body: CommandBody) => Promise<CommandReply>;

/** ルームへの WebSocket 接続を画面の表示中だけ維持する。操作の送信関数を返す。 */
export function useRoomConnection(roomId: string | undefined, as: "gm" | "player"): RunCommand {
  const [client] = useState(() => new CommandClient());

  useEffect(() => {
    if (roomId === undefined) return;
    const store = useRoomStore.getState();
    store.reset();
    const socket = new RoomSocket({
      roomId,
      as,
      lastSequence: () => useRoomStore.getState().lastSequence,
      onStatus: (status) => {
        useRoomStore.getState().setStatus(status);
        // 接続し直したら、返事のない操作を送り直す（HELLO のあとに送る）。
        if (status === "open") setTimeout(() => client.resendPending(), 0);
      },
      onMessage: (message) => {
        if (client.handle(message)) return;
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
    client.attach((text) => socket.send(text));
    socket.start();
    return () => {
      socket.stop();
      client.attach(null);
      client.dispose();
    };
  }, [roomId, as, client]);

  // 操作には、今見ているフェーズの版を付ける（古い画面からの操作はサーバーが拒否する）。
  return useCallback(
    (body) => client.run(body, useRoomStore.getState().snapshot?.room.phaseVersion ?? 1),
    [client],
  );
}
