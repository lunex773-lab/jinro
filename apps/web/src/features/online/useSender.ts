import { useCallback, useState } from "react";
import type { ErrorCode } from "@werewolf-gm/shared";
import { ja } from "../../i18n/ja";
import type { RunCommand } from "../room/useRoomConnection";
import type { CommandBody } from "./commands";

function messageFor(code: string): string {
  return code in ja.errors
    ? ja.errors[code as ErrorCode | "NETWORK_ERROR"]
    : ja.offline.actionFailed;
}

/** 操作を送り、送信中の状態と拒否されたときのメッセージを持つ。 */
export function useSender(run: RunCommand) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = useCallback(
    async (body: CommandBody): Promise<boolean> => {
      setBusy(true);
      setError(null);
      const reply = await run(body);
      setBusy(false);
      if (!reply.ok) setError(messageFor(reply.code));
      return reply.ok;
    },
    [run],
  );
  return { busy, error, send };
}
