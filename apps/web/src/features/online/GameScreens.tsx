import { useState } from "react";
import type {
  ParticipantGameView,
  PlayerGameView,
  PrivateResult,
  PublicGameView,
  SpectatorGameView,
  ViewerGameView,
} from "@werewolf-gm/game-engine";
import { Button, Card, ErrorText, ui } from "../../components/ui";
import { ja } from "../../i18n/ja";
import type { RunCommand } from "../room/useRoomConnection";
import { Choices } from "../offline/components";
import { DummyTask } from "../offline/DummyTask";
import { alliesText, describeResult, nameMap, namesOf } from "../offline/format";
import { AbilityChooser } from "../offline/SecretScreens";
import styles from "../offline/offline.module.css";
import { GmMenu } from "./GmMenu";
import { PhaseTimer } from "./PhaseTimer";
import {
  abilityLabel,
  compositionText,
  factionLabel,
  roleDetail,
  roleLabel,
  rulesetOf,
} from "./rules";
import { useSender } from "./useSender";

const t = ja.online;
const o = ja.offline;

function isOver(view: PublicGameView): boolean {
  return view.phase === "FINISHED" || view.phase === "CANCELLED";
}

function phaseTitle(view: PublicGameView): string {
  switch (view.phase) {
    case "ROLE_ASSIGNMENT":
      return t.role.title;
    case "NIGHT":
      return o.night.title(view.nightNumber);
    case "NIGHT_RESOLUTION":
      return o.dawn.title(view.dawn?.nightNumber ?? view.nightNumber);
    case "DAY":
      return o.day.title(view.dayNumber);
    case "VOTING":
      return (view.voting?.round ?? 1) > 1 ? o.vote.runoffTitle : o.vote.title;
    case "VOTE_RESOLUTION":
      return o.voteResult.title;
    default:
      return o.end.title;
  }
}

function PhaseHeader(props: { view: PublicGameView }) {
  const { view } = props;
  return (
    <div className={ui.stack}>
      <h2 className={styles.phaseTitle} data-testid="phase-title" data-phase={view.phase}>
        {phaseTitle(view)}
      </h2>
      {!isOver(view) && (
        <PhaseTimer
          deadlineAt={view.deadlineAt}
          phaseStartedAt={view.phaseStartedAt}
          paused={view.paused}
        />
      )}
    </div>
  );
}

/** ゲームの画面（受信者ごとの画面情報を表示するだけ。判定はすべてサーバー。P-35）。 */
export function OnlineGame(props: {
  game: ViewerGameView;
  run: RunCommand;
  /** GM メニューを出すか（GM 本人の端末）。 */
  isGm: boolean;
}) {
  const { game } = props;
  return (
    <div className={ui.stack} data-testid="online-game" data-kind={game.kind}>
      <PhaseHeader view={game.view} />
      {game.kind === "GM" ? (
        <GmBody view={game.view} />
      ) : (
        <ParticipantBody game={game} run={props.run} />
      )}
      {isOver(game.view) ? (
        <EndPanel view={game.view} run={props.run} canRematch={props.isGm} />
      ) : (
        props.isGm && <GmMenu view={game.view} run={props.run} />
      )}
    </div>
  );
}

// ─── 参加者（生存者・死亡者） ─────────────────────────────────────────

function ParticipantBody(props: { game: ParticipantGameView; run: RunCommand }) {
  const { game, run } = props;
  const view = game.view;
  switch (view.phase) {
    case "ROLE_ASSIGNMENT":
      return game.kind === "PLAYER" ? <RoleAssignment view={game.view} run={run} /> : null;
    case "NIGHT":
      return game.kind === "PLAYER" ? (
        <PlayerNight view={game.view} run={run} />
      ) : (
        <SpectatorNight view={game.view} run={run} />
      );
    case "NIGHT_RESOLUTION":
      return (
        <>
          <DawnPanel view={view} />
          <ResultsCard view={view} nightNumber={view.dawn?.nightNumber ?? view.nightNumber} />
          <p className={ui.muted}>{t.dawn.next}</p>
          <SelfPanel view={view} />
        </>
      );
    case "DAY":
      return (
        <>
          {game.kind === "PLAYER" ? (
            <DayEnd view={game.view} run={run} />
          ) : (
            <p className={ui.muted}>{t.day.spectator}</p>
          )}
          <PublicPanels view={view} />
          <SelfPanel view={view} />
        </>
      );
    case "VOTING":
      return (
        <>
          {game.kind === "PLAYER" ? (
            <PlayerVote view={game.view} run={run} />
          ) : (
            <p className={ui.muted}>{t.vote.waiting}</p>
          )}
          <SelfPanel view={view} />
        </>
      );
    case "VOTE_RESOLUTION":
      return (
        <>
          <VoteResultPanel view={view} />
          <p className={ui.muted}>{t.voteResult.next}</p>
        </>
      );
    default:
      return null;
  }
}

function RoleCard(props: { view: PlayerGameView | SpectatorGameView }) {
  const { view } = props;
  const role = roleDetail(view.self.roleId);
  const allies = alliesText(view);
  return (
    <Card>
      <p className={ui.muted}>
        {view.self.name} — {o.role.youAre}
      </p>
      <p className={styles.roleName} data-testid="role-name" data-role={view.self.roleId}>
        {role.name}
      </p>
      <p className={ui.muted}>{role.faction}</p>
      <p>{role.description}</p>
      {allies !== null && (
        <p data-testid="allies">
          {allies.label}: <strong>{allies.names}</strong>
        </p>
      )}
    </Card>
  );
}

function RoleAssignment(props: { view: PlayerGameView; run: RunCommand }) {
  const { view } = props;
  const [shown, setShown] = useState(false);
  const { busy, error, send } = useSender(props.run);
  const progress = view.rolesConfirmed;
  return (
    <div className={ui.stack} data-testid="role-assignment">
      {shown ? (
        <>
          <RoleCard view={view} />
          <Button variant="secondary" onClick={() => setShown(false)}>
            {t.role.hide}
          </Button>
        </>
      ) : (
        <>
          <p className={ui.muted}>{t.role.hint}</p>
          <Button onClick={() => setShown(true)}>{t.role.show}</Button>
        </>
      )}
      {view.self.roleConfirmed ? (
        <p className={styles.done} data-testid="role-confirmed">
          {t.role.confirmed}
        </p>
      ) : (
        <Button
          disabled={!shown || busy}
          onClick={() => void send({ type: "PLAYER_READY" }).then((ok) => ok && setShown(false))}
        >
          {t.role.confirm}
        </Button>
      )}
      {progress !== null && (
        <p className={ui.muted} data-testid="roles-progress">
          {t.role.progress(progress.confirmed, progress.total)}
        </p>
      )}
      <ErrorText message={error} />
    </div>
  );
}

function PlayerNight(props: { view: PlayerGameView; run: RunCommand }) {
  const { view } = props;
  const night = view.night;
  const { error, send } = useSender(props.run);
  if (night === null) return null;
  const ruleset = rulesetOf(view);
  return (
    <div className={ui.stack} data-testid="night">
      <p className={ui.muted}>{t.night.hint}</p>
      <p>{o.night.yourRole(roleLabel(view.self.roleId))}</p>
      <ResultsCard view={view} nightNumber={night.nightNumber} />
      {/* 能力のある人とない人で見た目が変わらないよう、同じ枠で表示する（D-012）。 */}
      <Card title={o.night.dummyTitle}>
        {night.task.kind === "ABILITY" ? (
          night.abilities.map((ability) => (
            <AbilityChooser
              key={ability.abilityId}
              view={view}
              ability={ability}
              info={abilityLabel(ruleset, ability.abilityId)}
              onSubmit={(targetId) =>
                void send({
                  type: "PLAYER_ACTION",
                  action: { type: "ABILITY", abilityId: ability.abilityId, targetIds: [targetId] },
                })
              }
              onClear={() =>
                void send({ type: "PLAYER_CANCEL_ACTION", abilityId: ability.abilityId })
              }
            />
          ))
        ) : (
          <DummyTask
            challenge={night.task.challenge}
            completed={night.completed}
            disabled={false}
            onComplete={(answer) =>
              void send({ type: "PLAYER_ACTION", action: { type: "DUMMY", answer } })
            }
          />
        )}
      </Card>
      <ErrorText message={error} />
      <p className={ui.muted}>{t.night.waitForDawn}</p>
      <PastResults view={view} exceptNight={night.nightNumber} />
    </div>
  );
}

/** 死亡者の夜（UNAS 第6章: 観戦用のダミー操作）。 */
function SpectatorNight(props: { view: SpectatorGameView; run: RunCommand }) {
  const { view } = props;
  const night = view.night;
  const { error, send } = useSender(props.run);
  if (night === null || night.task.kind === "ABILITY") return null;
  return (
    <div className={ui.stack} data-testid="night">
      <p className={ui.muted}>{t.night.spectator}</p>
      <Card title={o.night.dummyTitle}>
        <DummyTask
          challenge={night.task.challenge}
          completed={night.completed}
          disabled={false}
          onComplete={(answer) =>
            void send({ type: "PLAYER_ACTION", action: { type: "DUMMY", answer } })
          }
        />
      </Card>
      <ErrorText message={error} />
      <p className={ui.muted}>{t.night.waitForDawn}</p>
    </div>
  );
}

function DayEnd(props: { view: PlayerGameView; run: RunCommand }) {
  const { view } = props;
  const { busy, error, send } = useSender(props.run);
  const agreed = view.ownDayEndRequest;
  return (
    <div className={ui.stack} data-testid="day-end">
      <p className={ui.muted}>{o.day.discussion}</p>
      {view.dayEnd !== null && (
        <p data-testid="day-end-progress">
          {t.day.endProgress(view.dayEnd.agreed, view.dayEnd.required)}
        </p>
      )}
      {agreed && <p className={styles.done}>{t.day.agreed}</p>}
      <Button
        variant={agreed ? "secondary" : "primary"}
        disabled={busy}
        onClick={() => void send({ type: "PLAYER_END_DAY", agree: !agreed })}
      >
        {agreed ? t.day.endWithdraw : t.day.endAgree}
      </Button>
      <ErrorText message={error} />
    </div>
  );
}

const ABSTAIN = "__abstain__";

function PlayerVote(props: { view: PlayerGameView; run: RunCommand }) {
  const { view } = props;
  const names = nameMap(view);
  const { busy, error, send } = useSender(props.run);
  const current = view.ownVote === null ? null : (view.ownVote.targetId ?? ABSTAIN);
  const [selected, setSelected] = useState<string | null>(current);
  const round = view.voting;
  return (
    <div className={ui.stack} data-testid="vote">
      {round !== null && round.round > 1 && (
        <p>{o.vote.runoffIntro(namesOf(view, round.candidates))}</p>
      )}
      <p className={ui.muted}>{t.vote.choose}</p>
      <Choices
        options={[
          ...view.voteOptions.map((id) => ({ id, label: names.get(id) ?? "?" })),
          { id: ABSTAIN, label: o.vote.abstain },
        ]}
        selected={selected}
        onSelect={setSelected}
      />
      <Button
        disabled={selected === null || selected === current || busy}
        onClick={() => {
          if (selected === null) return;
          void send({ type: "PLAYER_VOTE", targetId: selected === ABSTAIN ? null : selected });
        }}
      >
        {current === null ? o.vote.submit : t.vote.change}
      </Button>
      <p data-testid="own-vote">
        {current === null
          ? t.vote.notVoted
          : t.vote.current(current === ABSTAIN ? o.vote.abstain : (names.get(current) ?? "?"))}
      </p>
      <ErrorText message={error} />
    </div>
  );
}

/** 本人の役職を確かめる（ふだんは閉じておく）。 */
function SelfPanel(props: { view: PlayerGameView | SpectatorGameView }) {
  const { view } = props;
  const allies = alliesText(view);
  return (
    <details className={styles.details}>
      <summary>{o.role.youAre}</summary>
      <p>
        {view.self.name}: <strong>{roleLabel(view.self.roleId)}</strong>
        {!view.self.alive && <span className={ui.muted}>（{o.end.deadMark}）</span>}
      </p>
      {allies !== null && (
        <p>
          {allies.label}: {allies.names}
        </p>
      )}
      <PastResults view={view} exceptNight={null} />
    </details>
  );
}

function resultsOf(view: { privateResults: PrivateResult[] }, nightNumber: number) {
  return view.privateResults.filter((r) => r.nightNumber === nightNumber);
}

function ResultsCard(props: { view: PlayerGameView | SpectatorGameView; nightNumber: number }) {
  const results = resultsOf(props.view, props.nightNumber);
  if (results.length === 0) return null;
  const names = nameMap(props.view);
  return (
    <Card title={o.night.information}>
      {results.map((r, i) => (
        <p key={i} className={styles.result} data-testid="private-result">
          {describeResult(r, names)}
        </p>
      ))}
    </Card>
  );
}

function PastResults(props: {
  view: PlayerGameView | SpectatorGameView;
  exceptNight: number | null;
}) {
  const past = props.view.privateResults.filter((r) => r.nightNumber !== props.exceptNight);
  if (past.length === 0) return null;
  const names = nameMap(props.view);
  return (
    <div>
      <p className={ui.muted}>{o.night.pastResults}</p>
      <ul className={ui.list}>
        {past.map((r, i) => (
          <li key={i} className={ui.muted}>
            {o.results.nightLabel(r.nightNumber)}: {describeResult(r, names)}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ─── GM（公開情報だけ。D-033） ─────────────────────────────────────────

function GmBody(props: { view: PublicGameView }) {
  const { view } = props;
  return (
    <>
      {!isOver(view) && <p className={ui.muted}>{t.gmMenu.publicOnly}</p>}
      {view.phase === "ROLE_ASSIGNMENT" && view.rolesConfirmed !== null && (
        <p data-testid="roles-progress">
          {t.role.progress(view.rolesConfirmed.confirmed, view.rolesConfirmed.total)}
        </p>
      )}
      {view.phase === "NIGHT" && <p>{t.night.gm}</p>}
      {view.phase === "NIGHT_RESOLUTION" && <DawnPanel view={view} />}
      {view.phase === "DAY" && view.dayEnd !== null && (
        <p data-testid="day-end-progress">
          {t.day.endProgress(view.dayEnd.agreed, view.dayEnd.required)}
        </p>
      )}
      {view.phase === "VOTING" && <p>{t.vote.waiting}</p>}
      {view.phase === "VOTE_RESOLUTION" && <VoteResultPanel view={view} />}
      {!isOver(view) && <PublicPanels view={view} />}
    </>
  );
}

// ─── 公開情報 ─────────────────────────────────────────────────────────

function PublicPanels(props: { view: PublicGameView }) {
  const { view } = props;
  const alive = view.players.filter((p) => p.alive);
  const dead = view.players.filter((p) => !p.alive);
  return (
    <>
      <Card title={o.day.alive}>
        <p data-testid="alive">{alive.map((p) => p.name).join("、")}</p>
        {dead.length > 0 && (
          <p className={ui.muted} data-testid="dead">
            {o.day.dead}: {dead.map((p) => p.name).join("、")}
          </p>
        )}
      </Card>
      <Card title={o.day.composition}>
        <p className={ui.muted}>{compositionText(view.composition)}</p>
      </Card>
    </>
  );
}

/** 夜明け（P-07: 犠牲者の名前だけを出す。死因は出さない）。 */
function DawnPanel(props: { view: PublicGameView }) {
  const deaths = props.view.dawn?.deaths ?? [];
  return deaths.length === 0 ? (
    <p data-testid="dawn">{o.dawn.noVictims}</p>
  ) : (
    <div data-testid="dawn">
      <p className={ui.muted}>{o.dawn.victims}</p>
      <p className={styles.bigNames} data-testid="victims">
        {namesOf(props.view, deaths)}
      </p>
    </div>
  );
}

function VoteResultPanel(props: { view: PublicGameView }) {
  const { view } = props;
  const outcome = view.voteHistory.at(-1);
  if (outcome === undefined) return null;
  const names = nameMap(view);
  const { result } = outcome;
  const others =
    result.type === "EXECUTED" ? outcome.deaths.filter((id) => id !== result.playerId) : [];
  return (
    <div className={ui.stack} data-testid="vote-result">
      {result.type === "EXECUTED" && (
        <>
          <p className={styles.bigNames} data-testid="executed">
            {o.voteResult.executed(names.get(result.playerId) ?? "?")}
          </p>
          {result.byRandom && <p className={ui.muted}>{o.voteResult.byRandom}</p>}
          {others.length > 0 && <p>{o.voteResult.alsoDied(namesOf(view, others))}</p>}
        </>
      )}
      {result.type === "NO_EXECUTION" && <p>{o.voteResult.noExecution}</p>}
      {result.type === "RUNOFF" && <p>{o.voteResult.runoff(namesOf(view, result.candidates))}</p>}
      {outcome.votes.length > 0 && (
        <Card title={o.voteResult.votes}>
          <ul className={ui.list}>
            {outcome.votes.map((v) => (
              <li key={v.voterId}>
                {o.voteResult.votedFor(
                  names.get(v.voterId) ?? "?",
                  v.targetId === null ? o.vote.abstain : (names.get(v.targetId) ?? "?"),
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/** 終了（P-13: 全員の役職を公開する）と、もう一度遊ぶ（D-033 / P-46）。 */
function EndPanel(props: { view: PublicGameView; run: RunCommand; canRematch: boolean }) {
  const { view } = props;
  const { busy, error, send } = useSender(props.run);
  const result = view.result;
  const winners = new Set(result?.winners ?? []);
  let headline: string;
  if (view.phase === "CANCELLED") headline = o.end.cancelled;
  else if (result === null || result.winnerFactionId === null) headline = o.end.draw;
  else headline = o.end.winner(factionLabel(result.winnerFactionId));

  return (
    <div className={ui.stack} data-testid="ended">
      <p className={styles.bigNames} data-testid="winner">
        {headline}
      </p>
      <Card title={o.end.roles}>
        <ul className={ui.list}>
          {view.players.map((p) => (
            <li key={p.id} className={ui.listItem}>
              <span>
                {p.name}
                {!p.alive && <span className={ui.muted}>（{o.end.deadMark}）</span>}
              </span>
              <span>
                {roleLabel(view.revealedRoles?.[p.id] ?? "")}
                {winners.has(p.id) && (
                  <span className={`${ui.tag} ${styles.winnerTag}`}>{o.end.winnerMark}</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      </Card>
      {props.canRematch ? (
        <>
          <Button
            disabled={busy}
            onClick={() => {
              if (window.confirm(t.end.rematchConfirm)) {
                void send({ type: "GM_COMMAND", command: { type: "REMATCH" } });
              }
            }}
          >
            {t.end.rematch}
          </Button>
          <p className={ui.muted}>{t.end.codeChanged}</p>
        </>
      ) : (
        <p className={ui.muted}>{t.end.waitRematch}</p>
      )}
      <ErrorText message={error} />
    </div>
  );
}
