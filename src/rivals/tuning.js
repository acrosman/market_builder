/**
 * Rival tuning: the `rivals` block of `data/game_internals.json` (M4.1); see docs/TUNING.md.
 * No dependencies, so the setup screens' handlers can use it without loading the game.
 */

/** Used where the tuning file has no valid value. */
const DEFAULT_RIVAL_TUNING = Object.freeze({
  count: 3,
  maxCount: 6,
  cashBuffer: Object.freeze([1500, 3000]),
  maxDebtShare: Object.freeze([0.25, 0.4]),
  maxPaybackDays: Object.freeze([50, 100]),
  taste: Object.freeze([0.7, 1.3]),
  lowestLevel: 0.85,
  administrationMargin: 2,
  plansCompared: 3,
  planDays: 28,
  tradeMargin: 0.15,
  tradeWalletShare: 0.25
});

/**
 * Read the rival tuning, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{count: number, maxCount: number, cashBuffer: number[], maxDebtShare: number[], maxPaybackDays: number[],
 *   taste: number[], lowestLevel: number, administrationMargin: number, plansCompared: number, planDays: number, tradeMargin: number, tradeWalletShare: number}} Tuning. The
 *   lists are `[lowest, highest]`: each rival draws its own value between them.
 * @example
 * getRivalTuning(game.getInternals()).count; // 3
 */
function getRivalTuning(internals = {}) {
  const block = internals?.rivals || {};
  const pick = (key, valid) => (valid(block[key]) ? block[key] : DEFAULT_RIVAL_TUNING[key]);
  const isCount = value => Number.isInteger(value) && value >= 0;
  const isPositiveCount = value => isCount(value) && value > 0;
  const isShare = value => Number.isFinite(value) && value >= 0 && value <= 1;
  const isRange = top => value => Array.isArray(value) && value.length === 2 &&
    value.every(part => Number.isFinite(part) && part >= 0 && part <= top) && value[0] <= value[1];
  const maxCount = pick('maxCount', isCount);
  return {
    count: Math.min(pick('count', isCount), maxCount),
    maxCount,
    cashBuffer: [...pick('cashBuffer', isRange(Number.MAX_SAFE_INTEGER))],
    maxDebtShare: [...pick('maxDebtShare', isRange(1))],
    maxPaybackDays: [...pick('maxPaybackDays', isRange(Number.MAX_SAFE_INTEGER))],
    taste: [...pick('taste', isRange(10))],
    lowestLevel: pick('lowestLevel', isShare),
    administrationMargin: pick('administrationMargin', value => Number.isFinite(value) && value >= 0),
    plansCompared: pick('plansCompared', isPositiveCount),
    planDays: pick('planDays', isPositiveCount),
    tradeMargin: pick('tradeMargin', value => Number.isFinite(value) && value >= 0),
    tradeWalletShare: pick('tradeWalletShare', isShare)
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
