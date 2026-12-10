import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { GmMode, GmRoomSummary } from "@werewolf-gm/shared";
import { GM_MODES, isAvailableGmMode } from "@werewolf-gm/shared";
import { Button, Card, ErrorText, Screen, ui } from "../../components/ui";
import { ja } from "../../i18n/ja";
import { ApiError, api } from "../../services/api";

function messageOf(error: unknown): string {
  return error instanceof ApiError ? error.message : ja.errors.INTERNAL_ERROR;
}

export function GmHomePage() {
  const navigate = useNavigate();
  const [rooms, setRooms] = useState<GmRoomSummary[] | null>(null);
  const [mode, setMode] = useState<GmMode>("AUTO_GM");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // GM 識別子がなければ発行し（D-019）、作成済みのルームを読み込む。
    api
      .ensureGmIdentity()
      .then(() => api.listGmRooms())
      .then((r) => {
        if (!cancelled) setRooms(r.rooms);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(messageOf(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const create = async () => {
    setCreating(true);
    setError(null);
    try {
      const room = await api.createRoom(mode);
      void navigate(`/gm/rooms/${room.roomId}`);
    } catch (e) {
      setError(messageOf(e));
      setCreating(false);
    }
  };

  return (
    <Screen title={ja.gm.title} backTo="/">
      <div className={ui.banner}>{ja.gm.storageNotice}</div>
      <Card title={ja.gm.newGame}>
        <fieldset className={ui.stack} style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className={ui.label}>{ja.gm.modeLabel}</legend>
          {GM_MODES.map((m) => {
            // 今のバージョンで遊べるのは自動 GM だけ（D-033 / P-47）。
            const available = isAvailableGmMode(m);
            return (
              <label key={m} className={`${ui.option} ${mode === m ? ui.optionSelected : ""}`}>
                <input
                  type="radio"
                  name="gmMode"
                  value={m}
                  checked={mode === m}
                  disabled={!available}
                  onChange={() => setMode(m)}
                />
                <span>
                  <strong>{ja.gmModes[m].label}</strong>
                  {!available && <span className={ui.tag}>{ja.gm.modeUnavailable}</span>}
                  <br />
                  <span className={ui.muted}>{ja.gmModes[m].description}</span>
                </span>
              </label>
            );
          })}
        </fieldset>
        <Button onClick={() => void create()} disabled={creating}>
          {creating ? ja.gm.creating : ja.gm.create}
        </Button>
        <ErrorText message={error} />
      </Card>
      <Card title={ja.gm.myRooms}>
        {rooms === null ? (
          <p className={ui.muted}>{ja.common.loading}</p>
        ) : rooms.length === 0 ? (
          <p className={ui.muted}>{ja.gm.noRooms}</p>
        ) : (
          <ul className={ui.list}>
            {rooms.map((r) => (
              <li key={r.roomId}>
                <Link to={`/gm/rooms/${r.roomId}`} className={ui.listItem}>
                  <span style={{ letterSpacing: "0.15em" }}>{r.code}</span>
                  <span className={ui.muted}>
                    {ja.roomStatus[r.status] ?? r.status} ・{" "}
                    {new Date(r.createdAt).toLocaleDateString("ja-JP")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Screen>
  );
}
