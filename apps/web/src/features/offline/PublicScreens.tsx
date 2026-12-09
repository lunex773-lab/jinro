import { useEffect, useState } from "react";
import { publicView } from "@werewolf-gm/game-engine";
import { Button, Card, ui } from "../../components/ui";
import { ja } from "../../i18n/ja";
import type { OfflineAction, OfflineSession } from "./controller";
import { turnOrder } from "./controller";
import { Choices, secondsLeft } from "./components";
import { factionName, nameMap, namesOf, roleName } from "./format";
import styles from "./offline.module.css";

const t = ja.offline;

type Dispatch = (action: OfflineAction) => boolean;

export function NightIntro(props: { session: OfflineSession; dispatch: Dispatch }) {
  const game = props.session.game;
  const view = publicView(game);
  const first = turnOrder(game)[0];
  return (
    <div className={styles.center} data-testid="night-intro">
      <h2 className={styles.phaseTitle}>{t.night.title(game.nightNumber)}</h2>
      <p>{t.night.intro(first === undefined ? "" : (nameMap(view).get(first) ?? ""))}</p>
      <Button onClick={() => props.dispatch({ type: "START_NIGHT_TURNS" })}>{t.night.begin}</Button>
    </div>
  );
}

export function NightDone(props: { dispatch: Dispatch }) {
  return (
    <div className={styles.center} data-testid="night-done">
      <h2 className={styles.phaseTitle}>{t.night.allDone}</h2>
      <p className={ui.muted}>{t.night.allDoneHint}</p>
      <Button onClick={() => props.dispatch({ type: "DAWN" })}>{t.night.dawnButton}</Button>
    </div>
  );
}

/** 夜明け（P-07: 犠牲者の名前だけを出す。死因は出さない）。 */
export function Dawn(props: { session: OfflineSession; dispatch: Dispatch }) {
  const view = publicView(props.session.game);
  const deaths = view.dawn?.deaths ?? [];
  return (
    <div className={styles.center} data-testid="dawn">
      <h2 className={styles.phaseTitle}>
        {t.dawn.title(view.dawn?.nightNumber ?? view.nightNumber)}
      </h2>
      {deaths.length === 0 ? (
        <p>{t.dawn.noVictims}</p>
      ) : (
        <>
          <p className={ui.muted}>{t.dawn.victims}</p>
          <p className={styles.bigNames} data-testid="victims">
            {namesOf(view, deaths)}
          </p>
        </>
      )}
      <Button onClick={() => props.dispatch({ type: "ADVANCE" })}>{t.timer.next}</Button>
    </div>
  );
}

/** 昼の議論（P-32: 時間切れで投票へ。延長と早めに終えるボタン）。 */
export function Day(props: { session: OfflineSession; now: number; dispatch: Dispatch }) {
  const game = props.session.game;
  const view = publicView(game);
  const deadline = view.deadlineAt;
  // 画面の時刻は少し遅れることがあるので、このフェーズの持ち時間（延長を含む）を超えて表示しない。
  const total = deadline === null ? 0 : Math.ceil((deadline - view.phaseStartedAt) / 1000);
  const left = deadline === null ? 0 : Math.min(total, secondsLeft(deadline, props.now));
  const { dispatch } = props;

  useEffect(() => {
    if (deadline !== null && props.now >= deadline) dispatch({ type: "ADVANCE" });
  }, [deadline, props.now, dispatch]);

  const alive = view.players.filter((p) => p.alive);
  const dead = view.players.filter((p) => !p.alive);
  const minutes = Math.floor(left / 60);
  const seconds = String(left % 60).padStart(2, "0");

  return (
    <div className={ui.stack} data-testid="day">
      <h2 className={styles.phaseTitle}>{t.day.title(view.dayNumber)}</h2>
      <p className={styles.clock} role="timer">
        {minutes}:{seconds}
      </p>
      <p className={ui.muted}>{t.day.discussion}</p>
      <div className={styles.row}>
        <Button variant="secondary" onClick={() => dispatch({ type: "EXTEND_DAY", seconds: 60 })}>
          {t.day.extend}
        </Button>
        <Button
          onClick={() => {
            if (window.confirm(t.day.endConfirm)) dispatch({ type: "ADVANCE" });
          }}
        >
          {t.day.end}
        </Button>
      </div>
      <Card title={t.day.alive}>
        <p>{alive.map((p) => p.name).join("、")}</p>
        {dead.length > 0 && (
          <p className={ui.muted}>
            {t.day.dead}: {dead.map((p) => p.name).join("、")}
          </p>
        )}
      </Card>
      <Card title={t.day.composition}>
        <p className={ui.muted}>
          {Object.entries(view.composition)
            .filter(([, n]) => n > 0)
            .map(([roleId, n]) => `${roleName(game, roleId)} ${n}`)
            .join("、")}
        </p>
      </Card>
    </div>
  );
}

export function VoteIntro(props: { session: OfflineSession; dispatch: Dispatch }) {
  const view = publicView(props.session.game);
  const round = view.voting;
  const isRunoff = (round?.round ?? 1) > 1;
  return (
    <div className={styles.center} data-testid="vote-intro">
      <h2 className={styles.phaseTitle}>{isRunoff ? t.vote.runoffTitle : t.vote.title}</h2>
      <p>{t.vote.intro}</p>
      {isRunoff && round !== null && <p>{t.vote.runoffIntro(namesOf(view, round.candidates))}</p>}
      <Button onClick={() => props.dispatch({ type: "START_VOTE_TURNS" })}>{t.vote.begin}</Button>
    </div>
  );
}

/** 一斉指さし方式の入力（P-33）。 */
export function VotePoint(props: { session: OfflineSession; dispatch: Dispatch }) {
  const view = publicView(props.session.game);
  const [selected, setSelected] = useState<string | null>(null);
  const NONE = "__none__";
  const names = nameMap(view);
  return (
    <div className={ui.stack} data-testid="vote-point">
      <h2 className={styles.phaseTitle}>{t.vote.pointTitle}</h2>
      <p>{t.vote.pointIntro}</p>
      <p className={ui.muted}>{t.vote.pointInput}</p>
      <Choices
        options={[
          ...view.players.filter((p) => p.alive).map((p) => ({ id: p.id, label: p.name })),
          { id: NONE, label: t.vote.noExecution },
        ]}
        selected={selected}
        onSelect={setSelected}
      />
      <Button
        disabled={selected === null}
        onClick={() => {
          if (selected === null) return;
          const label = selected === NONE ? t.vote.noExecution : (names.get(selected) ?? "?");
          if (!window.confirm(t.vote.pointConfirm(label))) return;
          props.dispatch({
            type: "RECORD_EXECUTION",
            targetId: selected === NONE ? null : selected,
          });
        }}
      >
        {t.vote.decide}
      </Button>
    </div>
  );
}

export function VoteResult(props: { session: OfflineSession; dispatch: Dispatch }) {
  const view = publicView(props.session.game);
  const outcome = view.voteHistory.at(-1);
  if (outcome === undefined) return null;
  const names = nameMap(view);
  const { result } = outcome;
  const others =
    result.type === "EXECUTED" ? outcome.deaths.filter((id) => id !== result.playerId) : [];
  return (
    <div className={ui.stack} data-testid="vote-result">
      <h2 className={styles.phaseTitle}>{t.voteResult.title}</h2>
      {result.type === "EXECUTED" && (
        <>
          <p className={styles.bigNames} data-testid="executed">
            {t.voteResult.executed(names.get(result.playerId) ?? "?")}
          </p>
          {result.byRandom && <p className={ui.muted}>{t.voteResult.byRandom}</p>}
          {others.length > 0 && <p>{t.voteResult.alsoDied(namesOf(view, others))}</p>}
        </>
      )}
      {result.type === "NO_EXECUTION" && <p>{t.voteResult.noExecution}</p>}
      {result.type === "RUNOFF" && <p>{t.voteResult.runoff(namesOf(view, result.candidates))}</p>}
      {outcome.votes.length > 0 && (
        <Card title={t.voteResult.votes}>
          <ul className={ui.list}>
            {outcome.votes.map((v) => (
              <li key={v.voterId}>
                {t.voteResult.votedFor(
                  names.get(v.voterId) ?? "?",
                  v.targetId === null ? t.vote.abstain : (names.get(v.targetId) ?? "?"),
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Button onClick={() => props.dispatch({ type: "ADVANCE" })}>{t.timer.next}</Button>
    </div>
  );
}

/** 終了（P-13: 全員の役職を公開する）。 */
export function Ended(props: { session: OfflineSession; onAgain: () => void; onHome: () => void }) {
  const game = props.session.game;
  const view = publicView(game);
  const result = view.result;
  const winners = new Set(result?.winners ?? []);
  let headline: string;
  if (view.phase === "CANCELLED") headline = t.end.cancelled;
  else if (result === null || result.winnerFactionId === null) headline = t.end.draw;
  else headline = t.end.winner(factionName(game, result.winnerFactionId));

  return (
    <div className={ui.stack} data-testid="ended">
      <h2 className={styles.phaseTitle}>{t.end.title}</h2>
      <p className={styles.bigNames} data-testid="winner">
        {headline}
      </p>
      <Card title={t.end.roles}>
        <ul className={ui.list}>
          {view.players.map((p) => (
            <li key={p.id} className={ui.listItem}>
              <span>
                {p.name}
                {!p.alive && <span className={ui.muted}>（{t.end.deadMark}）</span>}
              </span>
              <span>
                {roleName(game, view.revealedRoles?.[p.id] ?? "")}
                {winners.has(p.id) && (
                  <span className={`${ui.tag} ${styles.winnerTag}`}>{t.end.winnerMark}</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      </Card>
      <Button onClick={props.onAgain}>{t.end.again}</Button>
      <Button variant="secondary" onClick={props.onHome}>
        {t.end.home}
      </Button>
    </div>
  );
}
