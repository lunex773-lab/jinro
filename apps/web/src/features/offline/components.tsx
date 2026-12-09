import { useEffect, useState } from "react";
import { Button, ui } from "../../components/ui";
import { ja } from "../../i18n/ja";
import styles from "./offline.module.css";

const t = ja.offline;

/** 一定間隔で現在時刻を返す（残り時間の表示用）。 */
export function useNow(intervalMs = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function secondsLeft(endsAt: number, now: number): number {
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}

/** 手渡し画面。前の人の情報は出さず、次の人の名前だけを大きく出す。 */
export function Handoff(props: { name: string; note?: string; onReveal: () => void }) {
  return (
    <div className={styles.center} data-testid="handoff">
      <p className={styles.handoffLead}>{t.handoff.passTo(props.name)}</p>
      <p className={ui.muted}>{props.note ?? t.handoff.othersLookAway}</p>
      <Button onClick={props.onReveal}>{t.handoff.iAm(props.name)}</Button>
    </div>
  );
}

/** 残り時間の表示。 */
export function Countdown(props: { endsAt: number; totalSeconds: number; now: number }) {
  // 画面の時刻は最大で更新間隔ぶん遅れるので、設定した時間を超えて表示しないようにする。
  const left = Math.min(props.totalSeconds, secondsLeft(props.endsAt, props.now));
  const ratio = props.totalSeconds > 0 ? Math.min(1, left / props.totalSeconds) : 0;
  return (
    <div className={styles.countdown} role="timer" aria-live="off">
      <span>{t.timer.remaining(left)}</span>
      <div className={styles.bar}>
        <div className={styles.barFill} style={{ width: `${ratio * 100}%` }} />
      </div>
    </div>
  );
}

/** 持ち時間が終わったあとの画面（秘密の内容は隠す）。 */
export function TimeUp(props: { onNext: () => void }) {
  return (
    <div className={styles.center} data-testid="time-up">
      <p className={styles.handoffLead}>{t.timer.timeUp}</p>
      <p className={ui.muted}>{t.timer.hideAndPass}</p>
      <Button onClick={props.onNext}>{t.timer.next}</Button>
    </div>
  );
}

/** 選択肢の一覧（名前のボタン）。 */
export function Choices(props: {
  options: { id: string; label: string }[];
  selected: string | null;
  disabled?: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <div className={styles.choices}>
      {props.options.map((o) => (
        <button
          key={o.id}
          type="button"
          className={[styles.choice, props.selected === o.id ? styles.choiceSelected : ""].join(
            " ",
          )}
          aria-pressed={props.selected === o.id}
          disabled={props.disabled}
          onClick={() => props.onSelect(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
