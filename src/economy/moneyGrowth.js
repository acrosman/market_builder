/**
 * Money growth: the money supply grows with the economy and lands where the activity is (D-54, D-74).
 *
 * Each day every world is endowed new credits in its wallet: `salesShare` × what its buildings sold into its
 * market that day (production sales), capped at `worldDailyCapShare` × its healthy wallet. A world with no
 * sales gets nothing, so developed worlds become richer markets; the cap keeps a busy world from running
 * away. Credits over the cap are never created. This replaced the galaxy's fixed daily growth (D-53);
 * recirculation's gap rule still pays the galaxy's drift and import money back to worlds.
 *
 * The measure is production sales for now; it moves with the economy (retail sales or value added at M2.4,
 * toward the size of the whole galaxy's economy, D-75).
 */

const { REASONS } = require('./money');
const { healthyWallet } = require('./wallets');

/** Used when `game_internals.json` has no valid `moneyGrowth` value. Keep in step with that file. */
const DEFAULT_GROWTH_TUNING = Object.freeze({
  salesShare: 0.25,
  worldDailyCapShare: 0.02
});

/**
 * Read the money growth tuning block, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{salesShare: number, worldDailyCapShare: number}} Growth tuning.
 * @example
 * getGrowthTuning(game.getInternals()); // { salesShare: 0.25, worldDailyCapShare: 0.02 }
 */
function getGrowthTuning(internals = {}) {
  const block = internals?.moneyGrowth || {};
  const share = (value, fallback) => (Number.isFinite(value) && value >= 0 ? value : fallback);
  return {
    salesShare: share(block.salesShare, DEFAULT_GROWTH_TUNING.salesShare),
    worldDailyCapShare: share(block.worldDailyCapShare, DEFAULT_GROWTH_TUNING.worldDailyCapShare)
  };
}

/**
 * The new credits one world gets for a day's sales: the sales share, rounded down, and no more than its
 * daily cap.
 * @param {Object} world - Stellar object (for its healthy wallet).
 * @param {number} sales - Credits its buildings sold into its market today.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{earned: number, cap: number, paid: number}} Growth before the cap, the cap, and what is paid.
 * @example
 * worldGrowth(harvest, 216, internals); // { earned: 54, cap: 1040, paid: 54 }
 */
function worldGrowth(world, sales, internals = {}) {
  const { salesShare, worldDailyCapShare } = getGrowthTuning(internals);
  const earned = Number.isFinite(sales) && sales > 0 ? Math.floor(sales * salesShare) : 0;
  const cap = Math.floor(healthyWallet(world, internals) * worldDailyCapShare);
  return { earned, cap, paid: Math.max(0, Math.min(earned, cap)) };
}

/**
 * Run the day's money growth.
 * @param {Object} options - What it works on.
 * @param {Object} options.money - The game's `Money`.
 * @param {{world: Object, sales: number}[]} options.sales - Each world's production sales today.
 * @param {Object} [options.internals={}] - Parsed `game_internals.json`.
 * @returns {{sales: number, growth: number, capped: number, worlds: Object[]}} Today's production sales,
 *   credits created, credits held back by caps, and `{ worldId, sales, paid, capped }` per world that sold.
 * @example
 * runMoneyGrowth({ money, sales: [{ world: harvest, sales: 216 }], internals });
 * // { sales: 216, growth: 54, capped: 0, worlds: [{ worldId: 3, sales: 216, paid: 54, capped: 0 }] }
 */
function runMoneyGrowth({ money, sales, internals = {} }) {
  const result = { sales: 0, growth: 0, capped: 0, worlds: [] };
  for (const { world, sales: worldSales } of sales || []) {
    if (!world || !(worldSales > 0)) continue;
    const { earned, paid } = worldGrowth(world, worldSales, internals);
    if (paid > 0) {
      money.endow(world, paid, REASONS.MONEY_GROWTH);
    }
    result.sales += worldSales;
    result.growth += paid;
    result.capped += earned - paid;
    result.worlds.push({ worldId: world.id, sales: worldSales, paid, capped: earned - paid });
  }
  return result;
}

module.exports = {
  DEFAULT_GROWTH_TUNING,
  getGrowthTuning,
  worldGrowth,
  runMoneyGrowth
};
