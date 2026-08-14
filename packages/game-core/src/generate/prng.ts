/**
 * Deterministic PRNG for the generator: a splitmix32 seed scrambler feeding
 * xoshiro128**. 32-bit integer math only (Math.imul and >>> 0, no BigInt),
 * so the same seed produces byte-identical output on every platform.
 *
 * All randomness in the generator flows through one `Prng` instance via the
 * helpers below (the equivalents of RandomChoice / RandomSample /
 * RandomInteger / RandomReal in the Wolfram prototype).
 */

/** splitmix32: expands one 32-bit seed into a stream of well-mixed words. */
export function splitmix32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x9e3779b9) >>> 0;
    let t = a;
    t ^= t >>> 16;
    t = Math.imul(t, 0x21f0aaad);
    t ^= t >>> 15;
    t = Math.imul(t, 0x735a2d97);
    t ^= t >>> 15;
    return t >>> 0;
  };
}

function rotl(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

/** xoshiro128** seeded through splitmix32. */
export class Prng {
  private s0: number;
  private s1: number;
  private s2: number;
  private s3: number;

  constructor(seed: number) {
    const mix = splitmix32(seed);
    this.s0 = mix();
    this.s1 = mix();
    this.s2 = mix();
    this.s3 = mix();
    // The all-zero state is the one fixed point; splitmix32 cannot actually
    // produce it four times in a row, but guard anyway.
    if ((this.s0 | this.s1 | this.s2 | this.s3) === 0) this.s3 = 1;
  }

  /** Next raw 32-bit word, as an unsigned integer. */
  uint32(): number {
    const result = (Math.imul(rotl(Math.imul(this.s1, 5) >>> 0, 7), 9) >>> 0) >>> 0;
    const t = (this.s1 << 9) >>> 0;
    this.s2 = (this.s2 ^ this.s0) >>> 0;
    this.s3 = (this.s3 ^ this.s1) >>> 0;
    this.s1 = (this.s1 ^ this.s2) >>> 0;
    this.s0 = (this.s0 ^ this.s3) >>> 0;
    this.s2 = (this.s2 ^ t) >>> 0;
    this.s3 = rotl(this.s3, 11);
    return result;
  }

  /** Uniform real in [0, 1) (RandomReal[]). */
  real(): number {
    return this.uint32() / 4294967296;
  }

  /** Uniform integer in [min, max], both inclusive (RandomInteger[{min, max}]). */
  int(min: number, max: number): number {
    if (max < min) throw new RangeError(`empty integer range [${min}, ${max}]`);
    return min + Math.floor(this.real() * (max - min + 1));
  }

  /** Uniformly chosen element (RandomChoice). */
  choice<T>(items: readonly T[]): T {
    if (items.length === 0) throw new RangeError('choice from an empty list');
    return items[this.int(0, items.length - 1)]!;
  }

  /**
   * k distinct elements in random order (RandomSample[list, k]); with k
   * omitted, a full shuffle of a copy (RandomSample[list]).
   */
  sample<T>(items: readonly T[], k: number = items.length): T[] {
    if (k > items.length) throw new RangeError('sample larger than population');
    const pool = [...items];
    for (let i = 0; i < k; i++) {
      const j = this.int(i, pool.length - 1);
      const tmp = pool[i]!;
      pool[i] = pool[j]!;
      pool[j] = tmp;
    }
    pool.length = k;
    return pool;
  }
}
