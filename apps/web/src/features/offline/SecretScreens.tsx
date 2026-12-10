import { useState } from "react";
import type { AbilityChoiceView, PlayerGameView } from "@werewolf-gm/game-engine";
import { findRole, playerView } from "@werewolf-gm/game-engine";
import { Button, Card, ui } from "../../components/ui";
import { ja } from "../../i18n/ja";
import type { OfflineAction, OfflineSession } from "./controller";
import { currentPlayerId } from "./controller";
import { Choices, Countdown, TimeUp } from "./components";
import { DummyTask } from "./DummyTask";
import { abilityInfo, alliesText, describeResult, factionName, nameMap, roleName } from "./format";
import styles from "./offline.module.css";

const t = ja.offline;

type Dispatch = (action: OfflineAction) => boolean;

function useCurrentView(session: OfflineSession): PlayerGameView | null {
  const id = currentPlayerId(session);
  return id === null ? null : playerView(session.game, id);
}

/** 役職の表示（P-28: 全員同じ時間だけ表示し、時間が来たら隠す）。 */
export function RoleReveal(props: {
  session: OfflineSession;
  endsAt: number;
  now: number;
  dispatch: Dispatch;
}) {
  const view = useCurrentView(props.session);
  if (view === null) return null;
  if (props.now >= props.endsAt) {
    return <TimeUp onNext={() => props.dispatch({ type: "FINISH_ROLE" })} />;
  }
  const game = props.session.game;
  const role = findRole(game.ruleset, view.self.roleId);
  const allies = alliesText(view);
  return (
    <div className={ui.stack} data-testid="role-reveal">
      <Countdown
        endsAt={props.endsAt}
        totalSeconds={props.session.config.revealSeconds}
        now={props.now}
      />
      <Card>
        <p className={ui.muted}>
          {view.self.name} — {t.role.youAre}
        </p>
        <p className={styles.roleName} data-testid="role-name">
          {role.name}
        </p>
        <p className={ui.muted}>{factionName(game, role.factionId)}</p>
        <p>{role.description}</p>
        {allies !== null && (
          <p data-testid="allies">
            {allies.label}: <strong>{allies.names}</strong>
          </p>
        )}
      </Card>
      <p className={ui.muted}>{t.timer.waitUntilEnd}</p>
    </div>
  );
}

/** 夜の手番（D-025: 持ち時間は全員同じ。時間が来たら操作できなくなり、画面を隠す）。 */
export function NightTurn(props: {
  session: OfflineSession;
  endsAt: number;
  now: number;
  dispatch: Dispatch;
}) {
  const view = useCurrentView(props.session);
  if (view === null || view.night === null) return null;
  if (props.now >= props.endsAt) {
    return <TimeUp onNext={() => props.dispatch({ type: "END_TURN" })} />;
  }
  const game = props.session.game;
  const night = view.night;
  const names = nameMap(view);
  const allies = alliesText(view);
  const tonight = view.privateResults.filter((r) => r.nightNumber === night.nightNumber);
  const past = view.privateResults.filter((r) => r.nightNumber !== night.nightNumber);
  const playerId = view.self.id;

  return (
    <div className={ui.stack} data-testid="night-turn">
      <Countdown
        endsAt={props.endsAt}
        totalSeconds={props.session.config.nightTurnSeconds}
        now={props.now}
      />
      <p className={ui.muted}>
        {t.night.title(night.nightNumber)} — {t.night.turnOf(view.self.name)}
      </p>
      <p>{t.night.yourRole(roleName(game, view.self.roleId))}</p>
      {allies !== null && (
        <p data-testid="allies">
          {allies.label}: <strong>{allies.names}</strong>
        </p>
      )}

      {tonight.length > 0 && (
        <Card title={t.night.information}>
          {tonight.map((r, i) => (
            <p key={i} className={styles.result} data-testid="private-result">
              {describeResult(r, names)}
            </p>
          ))}
        </Card>
      )}

      <Card title={t.night.dummyTitle}>
        {night.task.kind === "ABILITY" ? (
          night.abilities.map((ability) => (
            <AbilityChooser
              key={ability.abilityId}
              view={view}
              ability={ability}
              onSubmit={(targetId) =>
                props.dispatch({
                  type: "TURN_COMMAND",
                  command: {
                    type: "SUBMIT_ABILITY",
                    playerId,
                    abilityId: ability.abilityId,
                    targetIds: [targetId],
                  },
                })
              }
              onClear={() =>
                props.dispatch({
                  type: "TURN_COMMAND",
                  command: { type: "CLEAR_ABILITY", playerId, abilityId: ability.abilityId },
                })
              }
              info={abilityInfo(game, ability.abilityId)}
            />
          ))
        ) : (
          <DummyTask
            challenge={night.task.challenge}
            completed={night.completed}
            disabled={false}
            onComplete={(answer) =>
              props.dispatch({
                type: "TURN_COMMAND",
                command: { type: "COMPLETE_DUMMY", playerId, answer },
              })
            }
          />
        )}
      </Card>

      {past.length > 0 && (
        <details className={styles.details}>
          <summary>{t.night.pastResults}</summary>
          <ul className={ui.list}>
            {past.map((r, i) => (
              <li key={i} className={ui.muted}>
                {t.results.nightLabel(r.nightNumber)}: {describeResult(r, names)}
              </li>
            ))}
          </ul>
        </details>
      )}

      <p className={ui.muted}>{t.timer.waitUntilEnd}</p>
    </div>
  );
}

export function AbilityChooser(props: {
  view: PlayerGameView;
  ability: AbilityChoiceView;
  info: { name: string; description: string };
  onSubmit: (targetId: string) => void;
  onClear: () => void;
}) {
  const { ability, view } = props;
  const names = nameMap(view);
  const submitted = ability.submittedTargetIds?.[0] ?? null;
  const [selected, setSelected] = useState<string | null>(submitted);

  return (
    <div className={ui.stack} data-testid={`ability-${ability.abilityId}`}>
      <h3 className={styles.abilityName}>
        {props.info.name}
        {ability.remainingUses !== null && (
          <span className={ui.muted}> （{t.night.remainingUses(ability.remainingUses)}）</span>
        )}
      </h3>
      <p className={ui.muted}>{props.info.description}</p>
      {ability.teammateChoices.length > 0 && (
        <p data-testid="teammate-choices">
          {t.night.teammates}:{" "}
          {ability.teammateChoices
            .map(
              (c) =>
                `${names.get(c.playerId) ?? "?"} → ${c.targetIds.map((id) => names.get(id) ?? "?").join("、")}`,
            )
            .join(" ／ ")}
        </p>
      )}
      {ability.selectableTargetIds.length === 0 ? (
        <p className={ui.muted}>{t.night.noTargets}</p>
      ) : (
        <Choices
          options={ability.selectableTargetIds.map((id) => ({ id, label: names.get(id) ?? "?" }))}
          selected={selected}
          disabled={ability.locked}
          onSelect={setSelected}
        />
      )}
      {ability.locked ? (
        <p className={styles.done}>{t.night.locked}</p>
      ) : (
        <div className={styles.row}>
          <Button
            disabled={selected === null || selected === submitted}
            onClick={() => {
              if (selected !== null) props.onSubmit(selected);
            }}
          >
            {t.night.choose}
          </Button>
          {submitted !== null && (
            <Button
              variant="secondary"
              onClick={() => {
                props.onClear();
                setSelected(null);
              }}
            >
              {t.night.clear}
            </Button>
          )}
        </div>
      )}
      {submitted !== null && !ability.locked && (
        <p className={styles.done}>{t.night.chosen(names.get(submitted) ?? "?")}</p>
      )}
    </div>
  );
}

/** 投票の手番（端末を回す方式）。 */
export function VoteTurn(props: { session: OfflineSession; dispatch: Dispatch }) {
  const view = useCurrentView(props.session);
  const [selected, setSelected] = useState<string | null>(null);
  if (view === null) return null;
  const names = nameMap(view);
  const ABSTAIN = "__abstain__";
  return (
    <div className={ui.stack} data-testid="vote-turn">
      <h2 className={styles.heading}>{t.vote.turnOf(view.self.name)}</h2>
      <Choices
        options={[
          ...view.voteOptions.map((id) => ({ id, label: names.get(id) ?? "?" })),
          { id: ABSTAIN, label: t.vote.abstain },
        ]}
        selected={selected}
        onSelect={setSelected}
      />
      <Button
        disabled={selected === null}
        onClick={() => {
          if (selected === null) return;
          if (
            props.dispatch({ type: "CAST_VOTE", targetId: selected === ABSTAIN ? null : selected })
          ) {
            setSelected(null);
          }
        }}
      >
        {t.vote.submit}
      </Button>
    </div>
  );
}
