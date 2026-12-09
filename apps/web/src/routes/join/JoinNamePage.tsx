import type { FormEvent } from "react";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { RoomLookupResponse } from "@werewolf-gm/shared";
import { DISPLAY_NAME_MAX_LENGTH, displayNameSchema } from "@werewolf-gm/shared";
import { Button, ErrorText, Screen, ui } from "../../components/ui";
import { ja } from "../../i18n/ja";
import { ApiError, api } from "../../services/api";
import { rememberJoin } from "../../stores/history";

function messageOf(error: unknown): string {
  return error instanceof ApiError ? error.message : ja.errors.INTERNAL_ERROR;
}

/** QR コード（/join/<コード>）から開く参加画面（D-018）。 */
export function JoinNamePage() {
  const { code = "" } = useParams();
  const navigate = useNavigate();
  const [room, setRoom] = useState<RoomLookupResponse | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const found = await api.lookupRoom(code);
        // このブラウザですでに参加済みなら、そのままルームへ。
        try {
          await api.me(found.roomId);
          if (!cancelled) void navigate(`/play/${found.roomId}`, { replace: true });
          return;
        } catch {
          // 未参加。
        }
        if (!cancelled) setRoom(found);
      } catch (e) {
        if (!cancelled) setError(messageOf(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, navigate]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (room === null) return;
    const parsed = displayNameSchema.safeParse(name);
    if (!parsed.success) {
      setError(ja.errors.VALIDATION_FAILED);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const joined = await api.joinRoom(room.roomId, parsed.data);
      rememberJoin({
        roomId: joined.roomId,
        code: room.code,
        displayName: joined.displayName,
        joinedAt: Date.now(),
      });
      void navigate(`/play/${joined.roomId}`, { replace: true });
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };

  return (
    <Screen title={ja.join.title} backTo="/join">
      <p className={ui.muted}>
        {ja.room.code}：<strong style={{ letterSpacing: "0.2em" }}>{code}</strong>
      </p>
      {room !== null && !room.joinable && <p className={ui.error}>{ja.join.notJoinable}</p>}
      {room !== null && room.joinable && (
        <form onSubmit={(e) => void submit(e)} className={ui.stack}>
          <label className={ui.field}>
            <span className={ui.label}>{ja.join.nameLabel}</span>
            <input
              className={ui.input}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={ja.join.namePlaceholder}
              maxLength={DISPLAY_NAME_MAX_LENGTH * 2}
              autoComplete="nickname"
              required
            />
          </label>
          <Button type="submit" disabled={busy || name.trim().length === 0}>
            {ja.join.submit}
          </Button>
        </form>
      )}
      <ErrorText message={error} />
    </Screen>
  );
}
