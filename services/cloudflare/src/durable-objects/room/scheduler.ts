/**
 * 複数のタイマーを 1 つの Alarm にまとめる（DO の Alarm は 1 つしか設定できない。R3）。
 * タイマーは SQLite に保存するので、DO が再起動しても失われない（UNAS 5.3）。
 * ハンドラーは冪等に作り、成功したら自分で cancelTimer する。
 */
export const TIMER_KEYS = {
  outboxRetry: "outbox-retry",
} as const;

export function putTimer(storage: DurableObjectStorage, key: string, dueAt: number): void {
  storage.sql.exec(
    `INSERT INTO timers (timer_key, due_at) VALUES (?, ?)
     ON CONFLICT(timer_key) DO UPDATE SET due_at = excluded.due_at`,
    key,
    dueAt,
  );
}

export function deleteTimer(storage: DurableObjectStorage, key: string): void {
  storage.sql.exec(`DELETE FROM timers WHERE timer_key = ?`, key);
}

export function dueTimers(storage: DurableObjectStorage, now: number): string[] {
  return storage.sql
    .exec<{ timer_key: string }>(
      `SELECT timer_key FROM timers WHERE due_at <= ? ORDER BY due_at`,
      now,
    )
    .toArray()
    .map((r) => r.timer_key);
}

/** 最も早いタイマーに Alarm を合わせる。タイマーがなければ Alarm を消す。 */
export async function syncAlarm(storage: DurableObjectStorage): Promise<void> {
  const next = storage.sql
    .exec<{ due: number | null }>(`SELECT MIN(due_at) AS due FROM timers`)
    .one().due;
  if (next === null) {
    await storage.deleteAlarm();
    return;
  }
  const current = await storage.getAlarm();
  if (current !== next) await storage.setAlarm(next);
}
