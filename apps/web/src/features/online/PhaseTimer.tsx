import { useRoomStore } from "../../stores/room-store";
import { ja } from "../../i18n/ja";
import { useNow } from "../offline/components";
import styles from "../offline/offline.module.css";

const t = ja.online;

function format(seconds: number): string {
  if (seconds < 60) return ja.offline.seconds(seconds);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * 残り時間。締切はサーバーが決めて進める（v1.0.0 6.3）。端末は表示するだけで、
 * サーバーとの時計のずれ（接続時に測ったもの）を補正して表示する。
 */
export function PhaseTimer(props: {
  deadlineAt: number | null;
  phaseStartedAt: number;
  paused: boolean;
}) {
  const offset = useRoomStore((s) => s.serverTimeOffset);
  const now = useNow(250) + offset;
  if (props.paused) {
    return (
      <div className={styles.countdown} role="status" data-testid="paused">
        <strong>{t.paused}</strong>
        <span>{t.pausedHint}</span>
      </div>
    );
  }
  if (props.deadlineAt === null) return null;
  const total = Math.max(1, Math.ceil((props.deadlineAt - props.phaseStartedAt) / 1000));
  const left = Math.min(total, Math.max(0, Math.ceil((props.deadlineAt - now) / 1000)));
  return (
    <div className={styles.countdown} role="timer" aria-live="off" data-testid="phase-timer">
      <span>{t.remaining(format(left))}</span>
      <div className={styles.bar}>
        <div className={styles.barFill} style={{ width: `${(left / total) * 100}%` }} />
      </div>
    </div>
  );
}
