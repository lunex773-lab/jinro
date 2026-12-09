import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { useParams } from "react-router";
import { ConnectionBanner } from "../../components/ConnectionBanner";
import { PlayerList } from "../../components/PlayerList";
import { Button, Card, Screen, ui } from "../../components/ui";
import { useRoomConnection } from "../../features/room/useRoomConnection";
import { ja } from "../../i18n/ja";
import { useRoomStore } from "../../stores/room-store";

export function GmRoomPage() {
  const { roomId } = useParams();
  useRoomConnection(roomId, "gm");
  const snapshot = useRoomStore((s) => s.snapshot);
  const status = useRoomStore((s) => s.status);
  const [copied, setCopied] = useState(false);

  const joinUrl =
    snapshot === null ? "" : new URL(`/join/${snapshot.room.code}`, window.location.href).href;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Screen title={ja.room.lobby} backTo="/gm">
      <ConnectionBanner status={status} />
      {snapshot === null ? (
        <p className={ui.muted}>{ja.common.loading}</p>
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
          <Card title={`${ja.room.players}（${snapshot.players.length}）`}>
            <PlayerList players={snapshot.players} />
          </Card>
          <Button disabled>{ja.room.startGame}</Button>
        </>
      )}
    </Screen>
  );
}
