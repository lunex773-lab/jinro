import type { PublicGameView } from "@werewolf-gm/game-engine";
import { Button, Card, ErrorText } from "../../components/ui";
import { ja } from "../../i18n/ja";
import type { RunCommand } from "../room/useRoomConnection";
import styles from "../offline/offline.module.css";
import { useSender } from "./useSender";

const t = ja.online.gmMenu;

/**
 * ゲーム中の GM メニュー（P-40 / P-43）。一時停止・再開・次へ進める・中止。
 * 進めてよいかの判定はサーバーが行う（押せないフェーズでは CONFLICT などが返る）。
 */
export function GmMenu(props: { view: PublicGameView; run: RunCommand }) {
  const { view } = props;
  const { busy, error, send } = useSender(props.run);
  const advanceLabel = t.advance[view.phase];
  const gm = (command: Parameters<typeof send>[0] & { type: "GM_COMMAND" }) => void send(command);

  return (
    <Card title={t.title}>
      <div className={styles.row} data-testid="gm-menu">
        {view.paused ? (
          <Button
            disabled={busy}
            onClick={() => gm({ type: "GM_COMMAND", command: { type: "RESUME" } })}
          >
            {t.resume}
          </Button>
        ) : (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => gm({ type: "GM_COMMAND", command: { type: "PAUSE" } })}
          >
            {t.pause}
          </Button>
        )}
        {advanceLabel !== undefined && (
          <Button
            variant="secondary"
            disabled={busy || view.paused}
            onClick={() => {
              if (window.confirm(t.advanceConfirm)) {
                gm({ type: "GM_COMMAND", command: { type: "FORCE_ADVANCE" } });
              }
            }}
          >
            {advanceLabel}
          </Button>
        )}
      </div>
      <Button
        variant="danger"
        disabled={busy}
        onClick={() => {
          if (window.confirm(t.cancelConfirm)) {
            gm({ type: "GM_COMMAND", command: { type: "CANCEL" } });
          }
        }}
      >
        {t.cancel}
      </Button>
      <ErrorText message={error} />
    </Card>
  );
}
