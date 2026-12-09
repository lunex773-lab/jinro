import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ButtonLink, Card, Screen, ui } from "../components/ui";
import { ja } from "../i18n/ja";
import { hasSavedSession } from "../features/offline/storage";
import { InstallGuide } from "../features/pwa/InstallGuide";
import { loadJoinHistory } from "../stores/history";

/** インターネットへの接続状態（目安。オンラインモードの注意書きに使う）。 */
function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

/** トップ画面。オフラインとオンラインの遊び方を分けて出す（D-023）。 */
export function HomePage() {
  const [history] = useState(loadJoinHistory);
  const [saved] = useState(hasSavedSession);
  const online = useOnline();
  return (
    <Screen>
      <div style={{ textAlign: "center", padding: "36px 0 4px" }}>
        <h1 style={{ fontSize: "2rem", color: "var(--color-gold-strong)" }}>{ja.appName}</h1>
        <p className={ui.muted}>{ja.tagline}</p>
      </div>

      <Card title={ja.home.offlineTitle}>
        <p className={ui.muted}>{ja.home.offlineDescription}</p>
        <div className={ui.stack}>
          {saved && <ButtonLink to="/offline/play">{ja.home.resume}</ButtonLink>}
          <ButtonLink to="/offline/new" variant={saved ? "secondary" : "primary"}>
            {ja.home.passAndPlay}
          </ButtonLink>
        </div>
        <p className={ui.muted}>{ja.home.hostModeSoon}</p>
        <Link to="/offline/connection-test" className={ui.listItem}>
          <span>{ja.home.connectionTest}</span>
          <span aria-hidden="true">›</span>
        </Link>
      </Card>

      <InstallGuide />

      <Card title={ja.home.onlineTitle}>
        <p className={ui.muted}>{ja.home.onlineDescription}</p>
        {!online && (
          <p role="status" className={ui.banner}>
            {ja.home.offlineNow}
          </p>
        )}
        <div className={ui.stack}>
          <ButtonLink to="/join" variant="secondary">
            {ja.home.asPlayer}
          </ButtonLink>
          <ButtonLink to="/gm" variant="secondary">
            {ja.home.asGm}
          </ButtonLink>
        </div>
        <h3 className={ui.label}>{ja.home.history}</h3>
        {history.length === 0 ? (
          <p className={ui.muted}>{ja.home.noHistory}</p>
        ) : (
          <ul className={ui.list}>
            {history.map((h) => (
              <li key={h.roomId}>
                <Link to={`/play/${h.roomId}`} className={ui.listItem}>
                  <span>{h.displayName}</span>
                  <span className={ui.muted}>{h.code}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Screen>
  );
}
