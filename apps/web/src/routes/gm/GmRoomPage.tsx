import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { useParams } from "react-router";
import { ConnectionBanner } from "../../components/ConnectionBanner";
import { Button, ButtonLink, Card, Screen, ui } from "../../components/ui";
import { OnlineGame } from "../../features/online/GameScreens";
import {
  JoinAsPlayer,
  LobbyPlayers,
  SettingsEditor,
  StartPanel,
} from "../../features/online/LobbyPanels";
import { gameOf } from "../../features/online/rules";
import { useRoomConnection } from "../../features/room/useRoomConnection";
import { ja } from "../../i18n/ja";
import { useRoomStore } from "../../stores/room-store";

export function GmRoomPage() {
  const { roomId } = useParams();
  const run = useRoomConnection(roomId, "gm");
  const snapshot = useRoomStore((s) => s.snapshot);
  const status = useRoomStore((s) => s.status);
  const [copied, setCopied] = useState(false);

  const joinUrl =
    snapshot === null ? "" : new URL(`/join/${snapshot.room.code}`, window.location.href).href;
  const game = gameOf(snapshot);
  const gmPlayerId = snapshot?.you.kind === "GM" ? snapshot.you.playerId : null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Screen title={game === null ? ja.room.lobby : ja.online.game} backTo="/gm">
      <ConnectionBanner status={status} />
      {snapshot === null ? (
        <p className={ui.muted}>{ja.common.loading}</p>
      ) : game !== null ? (
        <>
          {gmPlayerId !== null && (
            <ButtonLink to={`/play/${snapshot.room.roomId}`} variant="secondary">
              {ja.online.lobby.toPlayerScreen}
            </ButtonLink>
          )}
          <OnlineGame game={game} run={run} isGm />
        </>
      ) : (
        <>
          <Card title={ja.room.code}>
            <p
              data-testid="room-code"
              style={{
                fontSize: "2.4rem",
                letterSpacing: "0.3em",
                textAlign: "center",
                margin: 0,
                color: "var(--color-gold-strong)",
                fontFamily: "var(--font-display)",
              }}
            >
              {snapshot.room.code}
            </p>
            <div
              style={{
                background: "#fff",
                padding: 14,
                borderRadius: 12,
                alignSelf: "center",
                lineHeight: 0,
              }}
            >
              <QRCodeSVG value={joinUrl} size={196} level="M" title={ja.room.joinUrl} />
            </div>
            <p className={ui.muted} style={{ textAlign: "center" }}>
              {ja.room.qrHint}
            </p>
            <Button variant="secondary" onClick={() => void copy()}>
              {copied ? ja.room.copied : `${ja.room.joinUrl}を${ja.room.copy}`}
            </Button>
          </Card>
          <LobbyPlayers players={snapshot.players} selfId={gmPlayerId ?? undefined} run={run} />
          {gmPlayerId === null ? (
            <JoinAsPlayer room={snapshot.room} />
          ) : (
            <ButtonLink to={`/play/${snapshot.room.roomId}`} variant="secondary">
              {ja.online.lobby.toPlayerScreen}
            </ButtonLink>
          )}
          <SettingsEditor room={snapshot.room} playerCount={snapshot.players.length} run={run} />
          <StartPanel room={snapshot.room} playerCount={snapshot.players.length} run={run} />
        </>
      )}
    </Screen>
  );
}
