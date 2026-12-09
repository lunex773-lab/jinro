import { create } from "zustand";
import type { EngineContext } from "@werewolf-gm/game-engine";
import { cryptoRandom } from "@werewolf-gm/game-engine";
import type { NewGameInput, OfflineAction, OfflineSession } from "./controller";
import { reduce, startSession } from "./controller";
import { clearSession, loadSession, saveLastNames, saveSession } from "./storage";

/** 端末内で完結する実行環境（サーバーは使わない。配役などの乱数は暗号論的乱数）。 */
const random = cryptoRandom();
/** ID（randomUUID は安全な接続でしか使えないため、使えない場合は乱数から作る）。 */
function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function engineContext(): EngineContext {
  return { now: Date.now(), random, newId };
}

interface OfflineStore {
  session: OfflineSession | null;
  /** 直前の操作が受け付けられなかった理由（開発者向け。画面には定型文を出す）。 */
  lastError: string | null;
  start: (input: NewGameInput) => boolean;
  dispatch: (action: OfflineAction) => boolean;
  /** 終了画面を閉じる。 */
  leave: () => void;
}

function persist(session: OfflineSession): void {
  // ゲームが終わったら保存データを消す（P-34）。終了画面はメモリ上の内容で表示する。
  if (session.step.kind === "ENDED") clearSession();
  else saveSession(session);
}

export const useOfflineStore = create<OfflineStore>((set, get) => ({
  // 起動時に保存データを読み込む（秘密の画面の途中だった場合は手渡し画面から再開する）。
  session: loadSession(),
  lastError: null,
  start: (input) => {
    const result = startSession(input, engineContext());
    if (!result.ok) {
      set({ lastError: result.error.message });
      return false;
    }
    saveLastNames(input.names);
    persist(result.value);
    set({ session: result.value, lastError: null });
    return true;
  },
  dispatch: (action) => {
    const current = get().session;
    if (current === null) return false;
    const result = reduce(current, action, engineContext());
    if (!result.ok) {
      set({ lastError: `${result.error.code}: ${result.error.message}` });
      return false;
    }
    persist(result.value);
    set({ session: result.value, lastError: null });
    return true;
  },
  leave: () => {
    clearSession();
    set({ session: null, lastError: null });
  },
}));
