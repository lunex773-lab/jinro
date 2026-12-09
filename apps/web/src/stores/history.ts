/**
 * 参加履歴（v1.0.0 11.3）。秘密情報は含めない（トークンは HttpOnly Cookie 側。D-020）。
 */
export interface JoinHistoryEntry {
  roomId: string;
  code: string;
  displayName: string;
  joinedAt: number;
}

const KEY = "wg.joinHistory.v1";
const MAX_ENTRIES = 20;

export function loadJoinHistory(): JoinHistoryEntry[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as JoinHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

export function rememberJoin(entry: JoinHistoryEntry): void {
  const rest = loadJoinHistory().filter((e) => e.roomId !== entry.roomId);
  localStorage.setItem(KEY, JSON.stringify([entry, ...rest].slice(0, MAX_ENTRIES)));
}

export function forgetJoin(roomId: string): void {
  localStorage.setItem(KEY, JSON.stringify(loadJoinHistory().filter((e) => e.roomId !== roomId)));
}
