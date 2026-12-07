/**
 * World wallets: how much money a world's population holds when healthy, and how a thin wallet lowers what
 * its market pays for goods (decisions D-39, D-40).
 *
 * Tuning is the `money` block of `data/game_internals.json`; see docs/TUNING.md.
 */

/**
 * Defaults used when `data/game_internals.json` has no valid `money` value.
 * @type {Readonly<{bankReserves: number, galaxyReserves: number, walletPerDemandScale: number,
 *   walletFullPriceShare: number}>}
 */
const DEFAULT_MONEY_TUNING = Object.freeze({
  bankReserves: 500000,
  galaxyReserves: 5000000,
  walletPerDemandScale: 8000,
  walletFullPriceShare: 0.5
});

/**
 * Read the money tuning block, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{bankReserves: number, galaxyReserves: number, walletPerDemandScale: number,
 *   walletFullPriceShare: number}} Money tuning.
 * @example
 * const { bankReserves } = getMoneyTuning(game.getInternals());
 */
function getMoneyTuning(internals = {}) {
  const block = internals?.money || {};
  const wholeCredits = (value, fallback) => (Number.isSafeInteger(value) && value >= 0 ? value : fallback);
  return {
    bankReserves: wholeCredits(block.bankReserves, DEFAULT_MONEY_TUNING.bankReserves),
    galaxyReserves: wholeCredits(block.galaxyReserves, DEFAULT_MONEY_TUNING.galaxyReserves),
    walletPerDemandScale: Number.isFinite(block.walletPerDemandScale) && block.walletPerDemandScale >= 0
      ? block.walletPerDemandScale
      : DEFAULT_MONEY_TUNING.walletPerDemandScale,
    walletFullPriceShare: Number.isFinite(block.walletFullPriceShare) &&
      block.walletFullPriceShare > 0 && block.walletFullPriceShare <= 1
      ? block.walletFullPriceShare
      : DEFAULT_MONEY_TUNING.walletFullPriceShare
  };
}

/**
 * How much a population buys, relative to others: `max(0, log10(population) − 4)`. Populations span about
 * 10^4 to 4×10^10, so this runs from 0 to about 6.6. M1.4's daily baskets use the same scale.
 * @param {number} population - People living on the world.
 * @returns {number} Demand scale, 0 or more.
 * @example
 * demandScale(1e9); // 5
 */
function demandScale(population) {
  if (!Number.isFinite(population) || population <= 0) return 0;
  return Math.max(0, Math.log10(population) - 4);
}

/**
 * The wallet a world's population holds when healthy: `walletPerDemandScale` × its demand scale, in whole
 * credits. A new game endows each world with this much; prices fall once a wallet drops well below it.
 * @param {Object} world - Stellar object with `population.current`.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Whole credits.
 * @example
 * healthyWallet(farmWorld, internals); // about 52,000 for 4×10^10 people
 */
function healthyWallet(world, internals = {}) {
  const { walletPerDemandScale } = getMoneyTuning(internals);
  return Math.round(walletPerDemandScale * demandScale(world?.population?.current));
}

/**
 * Share of the normal sell price a world's market pays, from its wallet health (D-40): 1 while the wallet
 * holds at least `walletFullPriceShare` of its healthy size, falling linearly to 0 when empty. Worlds whose
 * population is too small to have a healthy size pay full price while they have any money. A world with no
 * wallet at all (a bare test object) pays full price. Never above 1, which the round-trip guarantees need.
 * @param {Object} world - Stellar object.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Factor between 0 and 1.
 * @example
 * walletFactor(drainedWorld, internals); // 0.4
 */
function walletFactor(world, internals = {}) {
  if (typeof world?.getBalance !== 'function') return 1;
  const balance = world.getBalance();
  if (balance <= 0) return 0;
  const healthy = healthyWallet(world, internals);
  if (healthy <= 0) return 1;
  const { walletFullPriceShare } = getMoneyTuning(internals);
  return Math.min(1, balance / (walletFullPriceShare * healthy));
}

module.exports = {
  DEFAULT_MONEY_TUNING,
  getMoneyTuning,
  demandScale,
  healthyWallet,
  walletFactor
};
