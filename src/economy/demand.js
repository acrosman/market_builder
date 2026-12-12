/**
 * What populations consume each day: a basket of finished goods scaled by the world's demand scale (D-59,
 * D-77). Raw goods are never in it: planets feed themselves, and raw goods only feed manufacturing chains.
 * Until factories (M2) the basket goods reach a market only through drift. The amounts are provisional until
 * M2's tuning (D-77).
 *
 * A world's daily demand for a good is its basket amount × `demandScale(population)`, the same log scale that
 * sizes its healthy wallet. Pure functions: callers pass the internals.
 */

const { demandScale } = require('./wallets');

/** Used when `game_internals.json` has no `demand` block. Keep in step with that file. */
const DEFAULT_DEMAND_TUNING = Object.freeze({
  basket: Object.freeze({ bread: 2, clothing: 0.5 }),
  idealStockDays: 10
});

/**
 * Read the demand tuning block, falling back to the defaults key by key. Basket entries that aren't positive
 * numbers are dropped.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{basket: Object<string, number>, idealStockDays: number}} Demand tuning.
 * @example
 * const { basket } = getDemandTuning(game.getInternals()); // { bread: 2, clothing: 0.5 }
 */
function getDemandTuning(internals = {}) {
  const block = internals?.demand || {};
  let basket = DEFAULT_DEMAND_TUNING.basket;
  if (block.basket && typeof block.basket === 'object') {
    basket = {};
    for (const [goodName, amount] of Object.entries(block.basket)) {
      if (Number.isFinite(amount) && amount > 0) {
        basket[goodName] = amount;
      }
    }
  }
  return {
    basket,
    idealStockDays: Number.isFinite(block.idealStockDays) && block.idealStockDays > 0
      ? block.idealStockDays
      : DEFAULT_DEMAND_TUNING.idealStockDays
  };
}

/**
 * Units of a good a world's population wants each day, unrounded. 0 for goods outside the basket.
 * @param {Object} world - Stellar object with `population.current`.
 * @param {string} goodName - Good id.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Daily demand.
 * @example
 * dailyDemand(farmWorld, 'bread', internals); // about 13 on a Farm World of 35 billion
 */
function dailyDemand(world, goodName, internals = {}) {
  const amount = getDemandTuning(internals).basket[goodName] || 0;
  if (amount === 0) return 0;
  return amount * demandScale(world?.population?.current);
}

/**
 * Whole units of each basket good a world's population consumes today (rounded), leaving out goods it wants
 * none of.
 * @param {Object} world - Stellar object with `population.current`.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {Object<string, number>} Units wanted, by good id.
 * @example
 * dailyBasket(farmWorld, internals); // { bread: 13, clothing: 3 }
 */
function dailyBasket(world, internals = {}) {
  const wanted = {};
  for (const goodName of Object.keys(getDemandTuning(internals).basket)) {
    const units = Math.round(dailyDemand(world, goodName, internals));
    if (units > 0) {
      wanted[goodName] = units;
    }
  }
  return wanted;
}

module.exports = {
  DEFAULT_DEMAND_TUNING,
  getDemandTuning,
  dailyDemand,
  dailyBasket
};
