/**
 * Seeded random numbers for the balance harness, so a run can be repeated exactly.
 *
 * The game draws from `Math.random` directly (galaxy generation, starting populations, market stock), so the
 * harness swaps a seeded source in for the length of a run with `withRandom()`. Only the harness does this,
 * never the game itself. The game's own seeded source (src/economy/rng.js, M4.1) runs the rivals only.
 * TODO: replace the swap with it once galaxy generation and markets take a random source.
 */

/**
 * A seeded source of numbers in [0, 1) (mulberry32): the same seed always gives the same sequence.
 * @param {number} seed - Any integer; only its low 32 bits are used.
 * @returns {Function} `() => number` in [0, 1), a drop-in for `Math.random`.
 * @example
 * const random = createSeededRandom(42);
 * random(); // 0.6011037519201636, every time for seed 42
 */
function createSeededRandom(seed) {
  let state = (Number.isFinite(seed) ? Math.trunc(seed) : 0) >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Run a function with `Math.random` replaced by another source, restoring it afterwards even if the function
 * throws.
 * @param {Function} random - `() => number` in [0, 1).
 * @param {Function} work - What to run.
 * @returns {*} Whatever `work` returns.
 * @example
 * const universe = withRandom(createSeededRandom(7), () => createUniverse(30, 75, 60));
 */
function withRandom(random, work) {
  const original = Math.random;
  Math.random = random;
  try {
    return work();
  } finally {
    Math.random = original;
  }
}

module.exports = {
  createSeededRandom,
  withRandom
};
