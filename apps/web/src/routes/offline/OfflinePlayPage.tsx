import { useNavigate } from "react-router";
import { PrivacyShield } from "../../components/PrivacyShield";
import { Button, ButtonLink, ErrorText, Screen, ui } from "../../components/ui";
import { ja } from "../../i18n/ja";
import { currentPlayerId } from "../../features/offline/controller";
import { Handoff, useNow } from "../../features/offline/components";
import {
  Dawn,
  Day,
  Ended,
  NightDone,
  NightIntro,
  VoteIntro,
  VotePoint,
  VoteResult,
} from "../../features/offline/PublicScreens";
import { NightTurn, RoleReveal, VoteTurn } from "../../features/offline/SecretScreens";
import { useOfflineStore } from "../../features/offline/store";
import styles from "../../features/offline/offline.module.css";

const t = ja.offline;

/** オフライン「1 台回し」のゲーム画面。段階（step）ごとに画面を切り替える。 */
export function OfflinePlayPage() {
  const session = useOfflineStore((s) => s.session);
  const lastError = useOfflineStore((s) => s.lastError);
  const dispatch = useOfflineStore((s) => s.dispatch);
  const leave = useOfflineStore((s) => s.leave);
  const navigate = useNavigate();
  const now = useNow();

  if (session === null) {
    return (
      <Screen title={t.setupTitle} backTo="/">
        <p className={ui.muted}>{t.noGame}</p>
        <ButtonLink to="/offline/new">{t.newGame}</ButtonLink>
      </Screen>
    );
  }

  const { step, game } = session;
  const current = currentPlayerId(session);
  const currentName = game.players.find((p) => p.id === current)?.name ?? "";
  const secret =
    step.kind === "ROLE_REVEAL" || step.kind === "NIGHT_TURN" || step.kind === "VOTE_TURN";
  const cancellable = !secret && step.kind !== "ENDED";

  let body;
  switch (step.kind) {
    case "ROLE_HANDOFF":
      body = <Handoff name={currentName} onReveal={() => dispatch({ type: "REVEAL_ROLE" })} />;
      break;
    case "ROLE_REVEAL":
      body = <RoleReveal session={session} endsAt={step.endsAt} now={now} dispatch={dispatch} />;
      break;
    case "NIGHT_INTRO":
      body = <NightIntro session={session} dispatch={dispatch} />;
      break;
    case "NIGHT_HANDOFF":
      body = <Handoff name={currentName} onReveal={() => dispatch({ type: "BEGIN_TURN" })} />;
      break;
    case "NIGHT_TURN":
      body = <NightTurn session={session} endsAt={step.endsAt} now={now} dispatch={dispatch} />;
      break;
    case "NIGHT_DONE":
      body = <NightDone dispatch={dispatch} />;
      break;
    case "DAWN":
      body = <Dawn session={session} dispatch={dispatch} />;
      break;
    case "DAY":
      body = <Day session={session} now={now} dispatch={dispatch} />;
      break;
    case "VOTE_INTRO":
      body = <VoteIntro session={session} dispatch={dispatch} />;
      break;
    case "VOTE_HANDOFF":
      body = <Handoff name={currentName} onReveal={() => dispatch({ type: "BEGIN_VOTE" })} />;
      break;
    case "VOTE_TURN":
      body = <VoteTurn session={session} dispatch={dispatch} />;
      break;
    case "VOTE_POINT":
      body = <VotePoint session={session} dispatch={dispatch} />;
      break;
    case "VOTE_RESULT":
      body = <VoteResult session={session} dispatch={dispatch} />;
      break;
    case "ENDED":
      body = (
        <Ended
          session={session}
          onAgain={() => {
            leave();
            void navigate("/offline/new");
          }}
          onHome={() => {
            leave();
            void navigate("/");
          }}
        />
      );
      break;
  }

  return (
    <Screen>
      <div className={styles.topBar}>
        <span className={ui.muted}>{ja.appName}</span>
        {cancellable && (
          <Button
            variant="danger"
            className={styles.smallButton}
            onClick={() => {
              if (window.confirm(t.cancelConfirm)) dispatch({ type: "CANCEL" });
            }}
          >
            {t.cancel}
          </Button>
        )}
      </div>
      {body}
      {lastError !== null && <ErrorText message={t.actionFailed} />}
      <PrivacyShield enabled={secret} />
    </Screen>
  );
}
