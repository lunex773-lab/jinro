import { useLocation } from "react-router";
import { useRegisterSW } from "virtual:pwa-register/react";
import { Button, ui } from "../../components/ui";
import { ja } from "../../i18n/ja";

/** 新しい版の確認間隔（オンラインのときだけ確認する）。 */
const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

/** ゲームの途中の画面と接続テスト。更新で再読み込みすると進行・接続を妨げるので、通知を出さない（phase2-plan 2.5）。 */
function isInGame(pathname: string): boolean {
  return (
    pathname.startsWith("/offline/play") ||
    pathname.startsWith("/offline/connection-test") ||
    pathname.startsWith("/play/") ||
    pathname.startsWith("/gm/rooms/")
  );
}

/** Service Worker を登録し、新しい版があれば知らせる。 */
export function UpdatePrompt() {
  const { pathname } = useLocation();
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (registration === undefined) return;
      window.setInterval(() => {
        if (navigator.onLine) void registration.update();
      }, UPDATE_CHECK_INTERVAL_MS);
    },
  });

  if (!needRefresh || isInGame(pathname)) return null;
  return (
    <div className={ui.updateBar} role="status">
      <span>{ja.pwa.updateAvailable}</span>
      <div className={ui.stack}>
        <Button onClick={() => void updateServiceWorker(true)}>{ja.pwa.update}</Button>
        <Button variant="secondary" onClick={() => setNeedRefresh(false)}>
          {ja.pwa.later}
        </Button>
      </div>
    </div>
  );
}
