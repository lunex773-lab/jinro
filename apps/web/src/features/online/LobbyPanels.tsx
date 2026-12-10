import { useState } from "react";
import { useNavigate } from "react-router";
import type { PlayerPublicView, RoomPublicView, RoomSettings } from "@werewolf-gm/shared";
import { DISPLAY_NAME_MAX_LENGTH, PHASE_DURATION_LIMITS } from "@werewolf-gm/shared";
import type { RoleCounts } from "@werewolf-gm/game-engine";
import {
  PRESET_RULESET,
  recommendedComposition,
  validateComposition,
} from "@werewolf-gm/game-engine";
import { Button, Card, ErrorText, ui } from "../../components/ui";
import { ja } from "../../i18n/ja";
import { ApiError, api } from "../../services/api";
import { rememberJoin } from "../../stores/history";
import type { RunCommand } from "../room/useRoomConnection";
import styles from "../offline/offline.module.css";
import { compositionText } from "./rules";
import { useSender } from "./useSender";

const t = ja.online.lobby;
const o = ja.offline;

const DAY_MINUTE_OPTIONS = [1, 2, 3, 4, 5, 7, 10, 15, 20, 30];
const NIGHT_SECOND_OPTIONS = [20, 30, 45, 60, 90, 120, 180];
const VOTING_SECOND_OPTIONS = [15, 20, 30, 45, 60, 90, 120];

/** 選択肢（今の値が一覧になければ加える。範囲外は除く）。 */
function optionsWith(values: number[], current: number, limits: { min: number; max: number }) {
  return [...new Set([...values, current])]
    .filter((v) => v >= limits.min && v <= limits.max)
    .sort((a, b) => a - b);
}

/** 実際に使う配役（未指定なら参加人数に合わせたおすすめ。P-27）。 */
export function effectiveComposition(settings: RoomSettings, playerCount: number): RoleCounts {
  return settings.composition ?? recommendedComposition(playerCount) ?? { villager: playerCount };
}

/** 開始できない理由（参加人数・配役）。なければ空。 */
export function startIssues(settings: RoomSettings, playerCount: number): string[] {
  const counts = effectiveComposition(settings, playerCount);
  return validateComposition(PRESET_RULESET, playerCount, counts).map((issue) =>
    issue.code === "TOO_FEW_PLAYERS" ? t.needPlayers : o.issues[issue.code],
  );
}

/**
 * ルームの設定（GM。P-38）。変更はすぐサーバーに送る。続けて押しても数がずれないよう、
 * 返事が来るまでは手元の値を表示する。
 */
export function SettingsEditor(props: {
  room: RoomPublicView;
  playerCount: number;
  run: RunCommand;
}) {
  const { playerCount } = props;
  const { error, send } = useSender(props.run);
  const [draft, setDraft] = useState<{ settings: RoomSettings; seq: number } | null>(null);
  const settings = draft?.settings ?? props.room.settings;
  const counts = effectiveComposition(settings, playerCount);
  const assigned = Object.values(counts).reduce((a, b) => a + b, 0);

  const update = (next: RoomSettings) => {
    const seq = (draft?.seq ?? 0) + 1;
    setDraft({ settings: next, seq });
    void send({ type: "GM_COMMAND", command: { type: "UPDATE_SETTINGS", settings: next } }).then(
      () => setDraft((d) => (d?.seq === seq ? null : d)),
    );
  };
  const setCount = (roleId: string, delta: number) =>
    update({
      ...settings,
      composition: { ...counts, [roleId]: Math.max(0, (counts[roleId] ?? 0) + delta) },
    });
  const timers = settings.timers;
  const limits = PHASE_DURATION_LIMITS;

  return (
    <Card title={t.settings}>
      <p className={ui.muted}>{t.settingsHint}</p>
      <h3 className={styles.abilityName}>{o.composition}</h3>
      <p className={ui.muted} data-testid="composition-mode">
        {settings.composition === null ? t.recommended : t.custom}
      </p>
      <ul className={ui.list}>
        {PRESET_RULESET.roles.map((role) => (
          <li key={role.id} className={styles.countRow}>
            <span>{role.name}</span>
            <span className={styles.counter}>
              <button
                type="button"
                className={styles.iconButton}
                aria-label={`${role.name}を${o.decrease}`}
                onClick={() => setCount(role.id, -1)}
                disabled={(counts[role.id] ?? 0) === 0}
              >
                −
              </button>
              <span className={styles.count} data-testid={`count-${role.id}`}>
                {counts[role.id] ?? 0}
              </span>
              <button
                type="button"
                className={styles.iconButton}
                aria-label={`${role.name}を${o.increase}`}
                onClick={() => setCount(role.id, 1)}
              >
                ＋
              </button>
            </span>
          </li>
        ))}
      </ul>
      <p className={ui.muted}>{o.compositionTotal(assigned, playerCount)}</p>
      {settings.composition !== null && (
        <Button variant="secondary" onClick={() => update({ ...settings, composition: null })}>
          {o.resetComposition}
        </Button>
      )}

      <label className={ui.field}>
        <span className={ui.label}>{o.dayDiscussion}</span>
        <select
          className={ui.input}
          value={timers.dayDiscussionSeconds / 60}
          onChange={(e) =>
            update({
              ...settings,
              timers: { ...timers, dayDiscussionSeconds: Number(e.target.value) * 60 },
            })
          }
        >
          {optionsWith(DAY_MINUTE_OPTIONS, timers.dayDiscussionSeconds / 60, {
            min: limits.dayDiscussionSeconds.min / 60,
            max: limits.dayDiscussionSeconds.max / 60,
          }).map((m) => (
            <option key={m} value={m}>
              {o.minutes(m)}
            </option>
          ))}
        </select>
      </label>
      <label className={ui.field}>
        <span className={ui.label}>{t.nightSeconds}</span>
        <select
          className={ui.input}
          value={timers.nightSeconds}
          onChange={(e) =>
            update({ ...settings, timers: { ...timers, nightSeconds: Number(e.target.value) } })
          }
        >
          {optionsWith(NIGHT_SECOND_OPTIONS, timers.nightSeconds, limits.nightSeconds).map((s) => (
            <option key={s} value={s}>
              {o.seconds(s)}
            </option>
          ))}
        </select>
      </label>
      <label className={ui.field}>
        <span className={ui.label}>{t.votingSeconds}</span>
        <select
          className={ui.input}
          value={timers.votingSeconds}
          onChange={(e) =>
            update({ ...settings, timers: { ...timers, votingSeconds: Number(e.target.value) } })
          }
        >
          {optionsWith(VOTING_SECOND_OPTIONS, timers.votingSeconds, limits.votingSeconds).map(
            (s) => (
              <option key={s} value={s}>
                {o.seconds(s)}
              </option>
            ),
          )}
        </select>
      </label>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={settings.voting.allowSelfVote}
          onChange={(e) =>
            update({ ...settings, voting: { ...settings.voting, allowSelfVote: e.target.checked } })
          }
        />
        {t.allowSelfVote}
      </label>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={settings.voting.runoff}
          onChange={(e) =>
            update({ ...settings, voting: { ...settings.voting, runoff: e.target.checked } })
          }
        />
        {t.runoff}
      </label>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={settings.knight.allowSelfGuard}
          onChange={(e) =>
            update({
              ...settings,
              knight: { ...settings.knight, allowSelfGuard: e.target.checked },
            })
          }
        />
        {o.knightSelfGuard}
      </label>
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={settings.knight.allowConsecutiveGuard}
          onChange={(e) =>
            update({
              ...settings,
              knight: { ...settings.knight, allowConsecutiveGuard: e.target.checked },
            })
          }
        />
        {o.knightConsecutiveGuard}
      </label>
      <ErrorText message={error} />
    </Card>
  );
}

/** 参加者に見せる設定（読むだけ）。 */
export function SettingsSummary(props: { room: RoomPublicView; playerCount: number }) {
  const { settings } = props.room;
  const counts = effectiveComposition(settings, props.playerCount);
  return (
    <Card title={t.settingsSummary}>
      <p data-testid="composition-summary">
        {compositionText(counts)}
        <span className={ui.muted}>
          （{settings.composition === null ? t.recommended : t.custom}）
        </span>
      </p>
      <p className={ui.muted}>
        {o.dayDiscussion}: {o.minutes(settings.timers.dayDiscussionSeconds / 60)} ／{" "}
        {t.nightSeconds}: {o.seconds(settings.timers.nightSeconds)} ／ {t.votingSeconds}:{" "}
        {o.seconds(settings.timers.votingSeconds)}
      </p>
    </Card>
  );
}

/** 参加者の一覧（GM は開始前なら外せる。P-40）。 */
export function LobbyPlayers(props: {
  players: PlayerPublicView[];
  selfId?: string;
  run?: RunCommand;
}) {
  return (
    <Card title={`${ja.room.players}（${props.players.length}）`}>
      {props.players.length === 0 ? (
        <p className={ui.muted}>{ja.room.noPlayers}</p>
      ) : (
        <ul className={ui.list} aria-label={ja.room.players}>
          {props.players.map((p) => (
            <li key={p.playerId} className={ui.listItem} data-testid="lobby-player">
              <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span
                  role="img"
                  className={`${ui.dot} ${p.connected ? ui.online : ui.offline}`}
                  aria-label={p.connected ? ja.room.connected : ja.room.disconnected}
                />
                {p.displayName}
                {!p.connected && (
                  <span className={ui.statusText} aria-hidden="true">
                    {ja.room.disconnected}
                  </span>
                )}
              </span>
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {p.playerId === props.selfId && <span className={ui.tag}>{ja.room.you}</span>}
                {props.run !== undefined && p.playerId !== props.selfId && (
                  <RemoveButton player={p} run={props.run} />
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function RemoveButton(props: { player: PlayerPublicView; run: RunCommand }) {
  const { busy, send } = useSender(props.run);
  return (
    <button
      type="button"
      className={styles.smallButton}
      disabled={busy}
      aria-label={`${props.player.displayName} を${t.remove}`}
      onClick={() => {
        if (!window.confirm(t.removeConfirm(props.player.displayName))) return;
        void send({
          type: "GM_COMMAND",
          command: { type: "REMOVE_PLAYER", playerId: props.player.playerId },
        });
      }}
    >
      {t.remove}
    </button>
  );
}

/** 開始ボタン（開始できない理由も出す。最終的な判定はサーバー）。 */
export function StartPanel(props: { room: RoomPublicView; playerCount: number; run: RunCommand }) {
  const { busy, error, send } = useSender(props.run);
  const issues = startIssues(props.room.settings, props.playerCount);
  const available = props.room.gmMode === "AUTO_GM";
  return (
    <div className={ui.stack}>
      {!available && <p className={ui.banner}>{t.modeUnavailable}</p>}
      {issues.map((issue) => (
        <ErrorText key={issue} message={issue} />
      ))}
      <Button
        disabled={!available || issues.length > 0 || busy}
        onClick={() => {
          if (window.confirm(t.startConfirm)) {
            void send({ type: "GM_COMMAND", command: { type: "START" } });
          }
        }}
      >
        {ja.room.startGame}
      </Button>
      <ErrorText message={error} />
    </div>
  );
}

/** GM がプレイヤーとしても参加する（AUTO_GM。P-39）。 */
export function JoinAsPlayer(props: { room: RoomPublicView }) {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (props.room.gmMode !== "AUTO_GM") return null;

  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      const joined = await api.joinRoom(props.room.roomId, name);
      rememberJoin({
        roomId: props.room.roomId,
        code: props.room.code,
        displayName: joined.displayName,
        joinedAt: Date.now(),
      });
      void navigate(`/play/${props.room.roomId}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : ja.errors.INTERNAL_ERROR);
      setBusy(false);
    }
  };

  return (
    <Card title={t.joinAsPlayer}>
      <p className={ui.muted}>{t.joinAsPlayerHint}</p>
      <label className={ui.field}>
        <span className={ui.label}>{ja.join.nameLabel}</span>
        <input
          className={ui.input}
          value={name}
          maxLength={DISPLAY_NAME_MAX_LENGTH + 10}
          placeholder={ja.join.namePlaceholder}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <Button
        variant="secondary"
        disabled={busy || name.trim().length === 0}
        onClick={() => void join()}
      >
        {t.join}
      </Button>
      <ErrorText message={error} />
    </Card>
  );
}
