import type { OfflineSession } from "./controller";
import { isOfflineSession, resumeStep } from "./controller";

/**
 * オフラインのゲームを端末（localStorage）に保存する（P-34）。
 * - 操作のたびに保存し、再読み込みやアプリの再起動から再開できるようにする。
 * - ゲームが終わったら消す（履歴は Phase 7）。
 * - 1 台回しでは端末そのものを全員で使うため、保存データに全員の役職が入るのは避けられない。
 *   画面にはその人の番でしか出さない（known-issues.md）。
 */
const SESSION_KEY = "wg.offlineGame.v1";
/** 前回のメンバーの名前（次のゲームの入力を省くため。秘密情報ではない）。 */
const NAMES_KEY = "wg.offlineNames.v1";

export function loadSession(): OfflineSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!isOfflineSession(parsed)) {
      localStorage.removeItem(SESSION_KEY);
      return null;
    }
    // 秘密の画面の途中で閉じた場合は、その人の手渡し画面から再開する。
    return { ...parsed, step: resumeStep(parsed.step) };
  } catch {
    return null;
  }
}

export function saveSession(session: OfflineSession): void {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // 保存できなくても（容量不足・プライベートモードなど）ゲームはそのまま続けられる。
  }
}

export function clearSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // 何もしない
  }
}

export function hasSavedSession(): boolean {
  return loadSession() !== null;
}

export function loadLastNames(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(NAMES_KEY) ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((n): n is string => typeof n === "string") : [];
  } catch {
    return [];
  }
}

export function saveLastNames(names: string[]): void {
  try {
    localStorage.setItem(NAMES_KEY, JSON.stringify(names));
  } catch {
    // 何もしない
  }
}
