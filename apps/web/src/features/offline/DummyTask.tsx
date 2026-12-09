import { useState } from "react";
import type { DummyAnswer, DummyChallenge, Shape } from "@werewolf-gm/game-engine";
import { isDummyAnswerCorrect } from "@werewolf-gm/game-engine";
import { Button, ui } from "../../components/ui";
import { ja } from "../../i18n/ja";
import styles from "./offline.module.css";

const t = ja.offline.dummy;

const SHAPE_SYMBOLS: Record<Shape, string> = {
  CIRCLE: "●",
  TRIANGLE: "▲",
  SQUARE: "■",
  STAR: "★",
};

/**
 * ダミー操作（UNAS 3.2）。能力のある人の操作と見分けがつかないよう、同じ見た目の部品で作る（D-012）。
 * 正解したら onComplete を呼ぶ。間違えたらその場でやり直す。
 */
export function DummyTask(props: {
  challenge: DummyChallenge;
  completed: boolean;
  disabled: boolean;
  onComplete: (answer: DummyAnswer) => void;
}) {
  const [wrong, setWrong] = useState(false);
  const [pattern, setPattern] = useState<number[]>([]);
  const { challenge } = props;

  if (props.completed) {
    return <p className={styles.done}>{ja.offline.night.done}</p>;
  }

  const submit = (answer: DummyAnswer) => {
    if (isDummyAnswerCorrect(challenge, answer)) {
      setWrong(false);
      props.onComplete(answer);
    } else {
      setWrong(true);
      setPattern([]);
    }
  };

  let body;
  switch (challenge.type) {
    case "SELECT_SHAPE":
      body = (
        <>
          <p>{t.SELECT_SHAPE(t.shapes[challenge.target])}</p>
          <div className={styles.choices}>
            {challenge.options.map((shape) => (
              <button
                key={shape}
                type="button"
                className={styles.choice}
                disabled={props.disabled}
                aria-label={t.shapes[shape]}
                onClick={() => submit({ type: "SELECT_SHAPE", shape })}
              >
                <span className={styles.shape} aria-hidden="true">
                  {SHAPE_SYMBOLS[shape]}
                </span>
              </button>
            ))}
          </div>
        </>
      );
      break;
    case "PATTERN":
      body = (
        <>
          <p>{t.PATTERN}</p>
          <p
            className={styles.sequence}
            aria-label={challenge.sequence.map((n) => n + 1).join("、")}
          >
            {challenge.sequence.map((n, i) => (
              <span key={i} className={pattern.length > i ? styles.sequenceDone : undefined}>
                {n + 1}
              </span>
            ))}
          </p>
          <div className={styles.choices}>
            {Array.from({ length: challenge.buttons }, (_, n) => (
              <button
                key={n}
                type="button"
                className={styles.choice}
                disabled={props.disabled}
                onClick={() => {
                  const next = [...pattern, n];
                  if (next.length === challenge.sequence.length) {
                    submit({ type: "PATTERN", sequence: next });
                  } else {
                    setPattern(next);
                  }
                }}
              >
                {n + 1}
              </button>
            ))}
          </div>
          {pattern.length > 0 && (
            <Button variant="secondary" onClick={() => setPattern([])}>
              {t.reset}
            </Button>
          )}
        </>
      );
      break;
    case "PICK_MATCHING":
      body = (
        <>
          <p>{t.PICK_MATCHING[challenge.rule]}</p>
          <div className={styles.choices}>
            {challenge.options.map((value) => (
              <button
                key={value}
                type="button"
                className={styles.choice}
                disabled={props.disabled}
                onClick={() => submit({ type: "PICK_MATCHING", value })}
              >
                {value}
              </button>
            ))}
          </div>
        </>
      );
      break;
    case "CONFIRM":
      body = (
        <>
          <p>{t.CONFIRM}</p>
          <Button disabled={props.disabled} onClick={() => submit({ type: "CONFIRM" })}>
            {t.confirm}
          </Button>
        </>
      );
      break;
  }

  return (
    <div className={ui.stack} data-testid="dummy-task">
      {body}
      {wrong && (
        <p role="alert" className={ui.error}>
          {ja.offline.night.wrongAnswer}
        </p>
      )}
    </div>
  );
}
