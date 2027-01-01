/**
 * Rival tuning: the `rivals` block of `data/game_internals.json` (M4.1); see docs/TUNING.md.
 * No dependencies, so the setup screens' handlers can use it without loading the game.
 */

/** Used where the tuning file has no valid value. */
const DEFAULT_RIVAL_TUNING = Object.freeze({
  count: 3,
  maxCount: 6,
  cashBuffer: Object.freeze([1500, 3000]),
  maxDebtShare: Object.freeze([0.25, 0.4])
});

/**
 * Read the rival tuning, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{count: number, maxCount: number, cashBuffer: number[], maxDebtShare: number[]}} Tuning. `cashBuffer` and
 *   `maxDebtShare` are `[lowest, highest]`: each rival draws its own value between them.
 * @example
 * getRivalTuning(game.getInternals()).count; // 3
 */
function getRivalTuning(internals = {}) {
  const block = internals?.rivals || {};
  const isCount = value => Number.isInteger(value) && value >= 0;
  const isRange = (value, top) => Array.isArray(value) && value.length === 2 &&
    value.every(part => Number.isFinite(part) && part >= 0 && part <= top) && value[0] <= value[1];
  const maxCount = isCount(block.maxCount) ? block.maxCount : DEFAULT_RIVAL_TUNING.maxCount;
  return {
    count: Math.min(isCount(block.count) ? block.count : DEFAULT_RIVAL_TUNING.count, maxCount),
    maxCount,
    cashBuffer: [...(isRange(block.cashBuffer, Number.MAX_SAFE_INTEGER) ? block.cashBuffer : DEFAULT_RIVAL_TUNING.cashBuffer)],
    maxDebtShare: [...(isRange(block.maxDebtShare, 1) ? block.maxDebtShare : DEFAULT_RIVAL_TUNING.maxDebtShare)]
  };
}

/**
 * Turn the New Universe form's rival count into one the game can use.
 * @param {*} value - What the form sent.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} A whole number from 0 to `maxCount`; the default for anything that isn't a number.
 * @example
 * normalizeRivalCount('12', internals); // 6
 */
function normalizeRivalCount(value, internals = {}) {
  const { count, maxCount } = getRivalTuning(internals);
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return count;
  return Math.min(Math.max(Math.floor(Number(value)), 0), maxCount);
}

module.exports = { DEFAULT_RIVAL_TUNING, getRivalTuning, normalizeRivalCount };
