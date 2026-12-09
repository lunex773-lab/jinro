import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { DISPLAY_NAME_MAX_LENGTH } from "@werewolf-gm/shared";
import type { RoleCounts, VotingMethod } from "@werewolf-gm/game-engine";
import {
  PRESET_RULESET,
  recommendedComposition,
  validateComposition,
} from "@werewolf-gm/game-engine";
import { Button, Card, ErrorText, Screen, ui } from "../../components/ui";
import { ja } from "../../i18n/ja";
import { DEFAULT_NEW_GAME_OPTIONS } from "../../features/offline/controller";
import { loadLastNames } from "../../features/offline/storage";
import { useOfflineStore } from "../../features/offline/store";
import styles from "../../features/offline/offline.module.css";

const t = ja.offline;

const REVEAL_OPTIONS = [5, 10, 15, 20, 30];
const NIGHT_TURN_OPTIONS = [10, 15, 20, 30, 45, 60];
const DAY_MINUTE_OPTIONS = [1, 2, 3, 4, 5, 7, 10, 15, 20, 30];
const VOTING_METHODS: VotingMethod[] = ["PASS_DEVICE", "POINT_AND_INPUT"];
const MIN_PLAYERS = 3;

function initialNames(): string[] {
  const last = loadLastNames();
  return last.length >= MIN_PLAYERS ? last : ["", "", "", "", ""];
}

function nameIssue(names: string[]): string | null {
  const trimmed = names.map((n) => n.trim());
  if (trimmed.some((n) => n.length === 0)) return t.nameIssues.empty;
  if (trimmed.some((n) => [...n].length > DISPLAY_NAME_MAX_LENGTH)) return t.nameIssues.tooLong;
  if (new Set(trimmed).size !== trimmed.length) return t.nameIssues.duplicate;
  return null;
}

/** オフライン「1 台回し」の準備（参加者・配役・設定）。 */
export function OfflineSetupPage() {
  const navigate = useNavigate();
  const start = useOfflineStore((s) => s.start);
  const [names, setNames] = useState<string[]>(initialNames);
  const [customCounts, setCustomCounts] = useState<RoleCounts | null>(null);
  const [revealSeconds, setRevealSeconds] = useState<number>(
    DEFAULT_NEW_GAME_OPTIONS.config.revealSeconds,
  );
  const [nightTurnSeconds, setNightTurnSeconds] = useState<number>(
    DEFAULT_NEW_GAME_OPTIONS.config.nightTurnSeconds,
  );
  const [dayMinutes, setDayMinutes] = useState(DEFAULT_NEW_GAME_OPTIONS.dayDiscussionSeconds / 60);
  const [votingMethod, setVotingMethod] = useState<VotingMethod>(
    DEFAULT_NEW_GAME_OPTIONS.votingMethod,
  );
  const [knight, setKnight] = useState(DEFAULT_NEW_GAME_OPTIONS.knight);
  const [error, setError] = useState<string | null>(null);

  const playerCount = names.length;
  // 人数を変えたら、自分で配役を変えていない限りおすすめ配役に合わせる（P-27）。
  const counts = useMemo<RoleCounts>(
    () => customCounts ?? recommendedComposition(playerCount) ?? { villager: playerCount },
    [customCounts, playerCount],
  );
  const issues = validateComposition(PRESET_RULESET, playerCount, counts);
  const assigned = Object.values(counts).reduce((a, b) => a + b, 0);
  const namesProblem = nameIssue(names);

  const setCount = (roleId: string, delta: number) => {
    const next = { ...counts, [roleId]: Math.max(0, (counts[roleId] ?? 0) + delta) };
    setCustomCounts(next);
  };

  const updateName = (i: number, value: string) =>
    setNames(names.map((n, j) => (j === i ? value : n)));
  const move = (i: number, delta: number) => {
    const j = i + delta;
    if (j < 0 || j >= names.length) return;
    const next = [...names];
    [next[i], next[j]] = [next[j] as string, next[i] as string];
    setNames(next);
  };
  const resizeTo = (next: string[]) => {
    setNames(next);
    setCustomCounts(null);
  };

  const onStart = () => {
    if (namesProblem !== null || issues.length > 0) return;
    const ok = start({
      names: names.map((n) => n.trim()),
      counts,
      config: { revealSeconds, nightTurnSeconds },
      dayDiscussionSeconds: dayMinutes * 60,
      votingMethod,
      knight,
    });
    if (ok) void navigate("/offline/play");
    else setError(t.actionFailed);
  };

  return (
    <Screen title={t.setupTitle} backTo="/">
      <Card title={t.players}>
        <p className={ui.muted}>{t.playersHint}</p>
        <ol className={styles.nameList}>
          {names.map((name, i) => (
            <li key={i} className={styles.nameRow}>
              <span className={styles.seat}>{i + 1}</span>
              <input
                className={ui.input}
                value={name}
                maxLength={DISPLAY_NAME_MAX_LENGTH + 10}
                placeholder={t.playerPlaceholder(i + 1)}
                aria-label={t.playerPlaceholder(i + 1)}
                onChange={(e) => updateName(i, e.target.value)}
              />
              <button
                type="button"
                className={styles.iconButton}
                aria-label={t.moveUp}
                onClick={() => move(i, -1)}
                disabled={i === 0}
              >
                ↑
              </button>
              <button
                type="button"
                className={styles.iconButton}
                aria-label={t.moveDown}
                onClick={() => move(i, 1)}
                disabled={i === names.length - 1}
              >
                ↓
              </button>
              <button
                type="button"
                className={styles.iconButton}
                aria-label={t.remove}
                onClick={() => resizeTo(names.filter((_, j) => j !== i))}
                disabled={names.length <= MIN_PLAYERS}
              >
                ✕
              </button>
            </li>
          ))}
        </ol>
        <Button variant="secondary" onClick={() => resizeTo([...names, ""])}>
          {t.addPlayer}
        </Button>
        <ErrorText message={namesProblem} />
      </Card>

      <Card title={t.composition}>
        <ul className={ui.list}>
          {PRESET_RULESET.roles.map((role) => (
            <li key={role.id} className={styles.countRow}>
              <span>{role.name}</span>
              <span className={styles.counter}>
                <button
                  type="button"
                  className={styles.iconButton}
                  aria-label={`${role.name}を${t.decrease}`}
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
                  aria-label={`${role.name}を${t.increase}`}
                  onClick={() => setCount(role.id, 1)}
                >
                  ＋
                </button>
              </span>
            </li>
          ))}
        </ul>
        <p className={ui.muted}>{t.compositionTotal(assigned, playerCount)}</p>
        {customCounts !== null && (
          <Button variant="secondary" onClick={() => setCustomCounts(null)}>
            {t.resetComposition}
          </Button>
        )}
        {issues.map((issue) => (
          <ErrorText key={issue.code} message={t.issues[issue.code]} />
        ))}
      </Card>

      <Card title={t.settings}>
        <label className={ui.field}>
          <span className={ui.label}>{t.revealSeconds}</span>
          <select
            className={ui.input}
            value={revealSeconds}
            onChange={(e) => setRevealSeconds(Number(e.target.value))}
          >
            {REVEAL_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {t.seconds(s)}
              </option>
            ))}
          </select>
        </label>
        <label className={ui.field}>
          <span className={ui.label}>{t.nightTurnSeconds}</span>
          <select
            className={ui.input}
            value={nightTurnSeconds}
            onChange={(e) => setNightTurnSeconds(Number(e.target.value))}
          >
            {NIGHT_TURN_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {t.seconds(s)}
              </option>
            ))}
          </select>
        </label>
        <label className={ui.field}>
          <span className={ui.label}>{t.dayDiscussion}</span>
          <select
            className={ui.input}
            value={dayMinutes}
            onChange={(e) => setDayMinutes(Number(e.target.value))}
          >
            {DAY_MINUTE_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {t.minutes(m)}
              </option>
            ))}
          </select>
        </label>
        <fieldset className={styles.fieldset}>
          <legend className={ui.label}>{t.votingMethod}</legend>
          {VOTING_METHODS.map((method) => (
            <label
              key={method}
              className={[ui.option, votingMethod === method ? ui.optionSelected : ""].join(" ")}
            >
              <input
                type="radio"
                name="voting-method"
                checked={votingMethod === method}
                onChange={() => setVotingMethod(method)}
              />
              <span>
                <strong>{t.votingMethods[method].label}</strong>
                <br />
                <span className={ui.muted}>{t.votingMethods[method].description}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={knight.allowSelfGuard}
            onChange={(e) => setKnight({ ...knight, allowSelfGuard: e.target.checked })}
          />
          {t.knightSelfGuard}
        </label>
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={knight.allowConsecutiveGuard}
            onChange={(e) => setKnight({ ...knight, allowConsecutiveGuard: e.target.checked })}
          />
          {t.knightConsecutiveGuard}
        </label>
      </Card>

      <ErrorText message={error} />
      <Button disabled={namesProblem !== null || issues.length > 0} onClick={onStart}>
        {t.start}
      </Button>
    </Screen>
  );
}
