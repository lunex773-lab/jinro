import { useState } from "react";
import { Link } from "react-router";
import { ButtonLink, Card, Screen, ui } from "../components/ui";
import { ja } from "../i18n/ja";
import { loadJoinHistory } from "../stores/history";

export function HomePage() {
  const [history] = useState(loadJoinHistory);
  return (
    <Screen>
      <div style={{ textAlign: "center", padding: "48px 0 12px" }}>
        <h1 style={{ fontSize: "2rem", color: "var(--color-gold-strong)" }}>{ja.appName}</h1>
        <p className={ui.muted}>{ja.tagline}</p>
      </div>
      <div className={ui.stack}>
        <ButtonLink to="/join">{ja.home.asPlayer}</ButtonLink>
        <ButtonLink to="/gm" variant="secondary">
          {ja.home.asGm}
        </ButtonLink>
      </div>
      <Card title={ja.home.history}>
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
