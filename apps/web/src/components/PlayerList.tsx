import type { PlayerPublicView } from "@werewolf-gm/shared";
import { ja } from "../i18n/ja";
import { ui } from "./ui";

export function PlayerList(props: { players: PlayerPublicView[]; selfId?: string }) {
  if (props.players.length === 0) return <p className={ui.muted}>{ja.room.noPlayers}</p>;
  return (
    <ul className={ui.list} aria-label={ja.room.players}>
      {props.players.map((p) => (
        <li key={p.playerId} className={ui.listItem}>
          <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span
              role="img"
              className={`${ui.dot} ${p.connected ? ui.online : ui.offline}`}
              aria-label={p.connected ? ja.room.connected : ja.room.disconnected}
            />
            {p.displayName}
            {/* 色だけに頼らず、未接続は文字でも示す（読み上げは丸印の aria-label が担う）。 */}
            {!p.connected && (
              <span className={ui.statusText} aria-hidden="true">
                {ja.room.disconnected}
              </span>
            )}
          </span>
          {p.playerId === props.selfId && <span className={ui.tag}>{ja.room.you}</span>}
        </li>
      ))}
    </ul>
  );
}
