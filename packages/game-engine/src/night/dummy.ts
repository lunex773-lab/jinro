import type { RandomSource } from "../random/random";
import { pickOne, randomInt, shuffle } from "../random/random";
import type { DummyAnswer, DummyChallenge, Shape } from "../game/types";

export const SHAPES: readonly Shape[] = ["CIRCLE", "TRIANGLE", "SQUARE", "STAR"];

const PATTERN_LENGTH = 3;
const PATTERN_BUTTONS = 4;
const PICK_OPTIONS = 4;

/**
 * ダミー操作を 1 問作る（UNAS 3.2 / P-17）。能力のある人とない人で操作の手間が
 * 近くなるよう、どれも数回のタップで終わる問題にする。
 */
export function generateDummyChallenge(random: RandomSource): DummyChallenge {
  const type = pickOne(random, ["SELECT_SHAPE", "PATTERN", "PICK_MATCHING", "CONFIRM"] as const);
  switch (type) {
    case "SELECT_SHAPE":
      return { type, target: pickOne(random, SHAPES), options: shuffle(random, SHAPES) };
    case "PATTERN":
      return {
        type,
        sequence: Array.from({ length: PATTERN_LENGTH }, () => randomInt(random, PATTERN_BUTTONS)),
        buttons: PATTERN_BUTTONS,
      };
    case "PICK_MATCHING":
      return pickMatching(random);
    case "CONFIRM":
      return { type };
  }
}

/** 条件に合う数がちょうど 1 つになるように選択肢を作る。 */
function pickMatching(random: RandomSource): DummyChallenge {
  const rule = pickOne(random, ["EVEN", "ODD", "LARGEST", "SMALLEST"] as const);
  const options: number[] = [];
  if (rule === "EVEN" || rule === "ODD") {
    const wantEven = rule === "EVEN";
    const pool = Array.from({ length: 20 }, (_, i) => i + 1);
    const matching = shuffle(
      random,
      pool.filter((n) => (n % 2 === 0) === wantEven),
    );
    const others = shuffle(
      random,
      pool.filter((n) => (n % 2 === 0) !== wantEven),
    );
    options.push(matching[0] as number, ...others.slice(0, PICK_OPTIONS - 1));
  } else {
    const pool = shuffle(
      random,
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
    options.push(...pool.slice(0, PICK_OPTIONS));
  }
  return { type: "PICK_MATCHING", rule, options: shuffle(random, options) };
}

/** 正解の値（PICK_MATCHING）。 */
function matchingValue(challenge: Extract<DummyChallenge, { type: "PICK_MATCHING" }>): number {
  const { rule, options } = challenge;
  switch (rule) {
    case "EVEN":
      return options.find((n) => n % 2 === 0) as number;
    case "ODD":
      return options.find((n) => n % 2 !== 0) as number;
    case "LARGEST":
      return Math.max(...options);
    case "SMALLEST":
      return Math.min(...options);
  }
}

export function isDummyAnswerCorrect(challenge: DummyChallenge, answer: DummyAnswer): boolean {
  switch (challenge.type) {
    case "SELECT_SHAPE":
      return answer.type === "SELECT_SHAPE" && answer.shape === challenge.target;
    case "PATTERN":
      return (
        answer.type === "PATTERN" &&
        answer.sequence.length === challenge.sequence.length &&
        answer.sequence.every((v, i) => v === challenge.sequence[i])
      );
    case "PICK_MATCHING":
      return answer.type === "PICK_MATCHING" && answer.value === matchingValue(challenge);
    case "CONFIRM":
      return answer.type === "CONFIRM";
  }
}

/** 正解の答え（テストと自動対戦で使う）。 */
export function solveDummyChallenge(challenge: DummyChallenge): DummyAnswer {
  switch (challenge.type) {
    case "SELECT_SHAPE":
      return { type: "SELECT_SHAPE", shape: challenge.target };
    case "PATTERN":
      return { type: "PATTERN", sequence: [...challenge.sequence] };
    case "PICK_MATCHING":
      return { type: "PICK_MATCHING", value: matchingValue(challenge) };
    case "CONFIRM":
      return { type: "CONFIRM" };
  }
}
