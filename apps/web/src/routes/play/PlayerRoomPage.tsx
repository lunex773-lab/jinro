import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { ConnectionBanner } from "../../components/ConnectionBanner";
import { PlayerList } from "../../components/PlayerList";
import { PrivacyShield } from "../../components/PrivacyShield";
import { Button, ButtonLink, Card, ErrorText, Screen, ui } from "../../components/ui";
import { useRoomConnection } from "../../features/room/useRoomConnection";
import { ja } from "../../i18n/ja";
import { ApiError, api } from "../../services/api";
import { forgetJoin } from "../../stores/history";
import { useRoomStore } from "../../stores/room-store";

type Membership = "checking" | "member" | "not-member";

export function PlayerRoomPage() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const [membership, setMembership] = useState<Membership>("checking");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (roomId === undefined) return;
    let cancelled = false;
    api
      .me(roomId)
      .then(() => !cancelled && setMembership("member"))
      .catch((e: unknown) => {
        if (cancelled) return;
        if (e instanceof ApiError && [401, 404].includes(e.status)) {
          forgetJoin(roomId);
          setMembership("not-member");
        } else {
          setError(e instanceof ApiError ? e.message : ja.errors.INTERNAL_ERROR);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [roomId]);

  if (membership === "not-member") {
    return (
      <Screen title={ja.room.lobby} backTo="/">
        <p className={ui.muted}>{ja.room.notJoined}</p>
        <ButtonLink to="/join">{ja.home.asPlayer}</ButtonLink>
      </Screen>
    );
  }
  if (membership === "checking" || roomId === undefined) {
    return (
      <Screen title={ja.room.lobby} backTo="/">
        <p className={ui.muted}>{ja.common.loading}</p>
        <ErrorText message={error} />
      </Screen>
    );
  }
  return <PlayerRoom roomId={roomId} onLeft={() => void navigate("/", { replace: true })} />;
}

function PlayerRoom(props: { roomId: string; onLeft: () => void }) {
  useRoomConnection(props.roomId, "player");
  const snapshot = useRoomStore((s) => s.snapshot);
  const status = useRoomStore((s) => s.status);
  const [error, setError] = useState<string | null>(null);

  const leave = async () => {
    if (!window.confirm(ja.room.leaveConfirm)) return;
    try {
      await api.leaveRoom(props.roomId);
      forgetJoin(props.roomId);
      props.onLeft();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : ja.errors.INTERNAL_ERROR);
    }
  };

  const selfId = snapshot?.you.kind === "PLAYER" ? snapshot.you.playerId : undefined;
  const inLobby = snapshot?.room.phase === "LOBBY";

  return (
    <Screen title={ja.room.lobby} backTo="/">
      {/* ゲーム開始後は役職などの秘密情報を表示するので、バックグラウンド時に隠す。 */}
      <PrivacyShield enabled={snapshot !== null && !inLobby} />
      <ConnectionBanner status={status} />
      {snapshot === null ? (
        <p className={ui.muted}>{ja.common.loading}</p>
      ) : (
        <>
          <Card>
            <p className={ui.muted} style={{ margin: 0 }}>
              {ja.room.code}：
              <strong style={{ letterSpacing: "0.2em" }}>{snapshot.room.code}</strong>
            </p>
            {snapshot.you.kind === "PLAYER" && (
              <p style={{ margin: 0, fontSize: "1.2rem" }} data-testid="self-name">
                {snapshot.you.displayName}
              </p>
            )}
            {inLobby && <p className={ui.muted}>{ja.room.waiting}</p>}
          </Card>
          <Card title={`${ja.room.players}（${snapshot.players.length}）`}>
            <PlayerList players={snapshot.players} selfId={selfId} />
          </Card>
          {inLobby && (
            <Button variant="danger" onClick={() => void leave()}>
              {ja.room.leave}
            </Button>
          )}
          <ErrorText message={error} />
        </>
      )}
    </Screen>
  );
}
