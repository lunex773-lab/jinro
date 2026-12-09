/**
 * 乱数源。[0, 1) の数を返す関数。
 * エンジンは乱数を引数で受け取るだけにし、自分では作らない（同じ種なら同じ結果にするため）。
 */
export type RandomSource = () => number;

/** 0 以上 n 未満の整数。 */
export function randomInt(random: RandomSource, n: number): number {
  if (!Number.isInteger(n) || n <= 0)
    throw new RangeError(`randomInt: n must be a positive integer`);
  return Math.min(n - 1, Math.floor(random() * n));
}

/** 配列から 1 つ選ぶ。空配列は不可。 */
export function pickOne<T>(random: RandomSource, items: readonly T[]): T {
  if (items.length === 0) throw new RangeError("pickOne: empty array");
  return items[randomInt(random, items.length)] as T;
}

/** Fisher–Yates で並べ替えた新しい配列を返す。 */
export function shuffle<T>(random: RandomSource, items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(random, i + 1);
    [result[i], result[j]] = [result[j] as T, result[i] as T];
  }
  return result;
}

/**
 * 種から作る再現可能な乱数（sfc32）。テストと自動対戦で使う。
 * 本番の配役には暗号論的乱数（cryptoRandom）を使う。
 */
export function seededRandom(seed: number): RandomSource {
  let a = 0x9e3779b9 ^ seed;
  let b = 0x243f6a88 ^ Math.imul(seed, 0x85ebca6b);
  let c = 0xb7e15162 ^ Math.imul(seed, 0xc2b2ae35);
  let d = seed | 0;
  const next = (): number => {
    a |= 0;
    b |= 0;
    c |= 0;
    d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 16; i++) next();
  return next;
}

/**
 * Web Crypto のうち使う部分だけの型。エンジンはブラウザ・Workers・Node のどれでも動かすため、
 * 特定の環境の型定義（DOM など）に頼らない。
 */
declare const crypto: { getRandomValues(array: Uint32Array): Uint32Array };

/** 暗号論的乱数（Web Crypto。ブラウザ・Workers・Node で使える）。 */
export function cryptoRandom(): RandomSource {
  const buffer = new Uint32Array(1);
  return () => {
    crypto.getRandomValues(buffer);
    return (buffer[0] as number) / 4294967296;
  };
}
