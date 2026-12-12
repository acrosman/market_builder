/**
 * Recirculation: keeps the closed economy from stalling (D-53, D-54).
 *
 * Drift and imports pay the galaxy, so without a way back money would pool there while world wallets
 * drained and their prices fell. Each day the galaxy moves `rate` × the gap between its reserves and its
 * target (`money.galaxyReserves`) to or from world wallets, split by each world's healthy wallet
 * (`src/economy/wallets.js`). New money is not made here: since M1.6 it lands in the wallets of worlds that
 * sell production (`moneyGrowth.js`, D-54).
 *
 * The split follows healthy wallets (a log of population) rather than raw population, which would send about
 * 90% to Farm Worlds. The bank stays out until credit in M1.9 (D-58).
 */

const { REASONS } = require('./money');
const { getMoneyTuning, healthyWallet } = require('./wallets');

/** Used when `game_internals.json` has no `recirculation` block. Keep in step with that file. */
const DEFAULT_RECIRCULATION_TUNING = Object.freeze({
  rate: 0.1
});

/**
 * Read the recirculation tuning block, falling back to the default.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{rate: number}} Recirculation tuning.
 * @example
 * getRecirculationTuning(game.getInternals()); // { rate: 0.1 }
 */
function getRecirculationTuning(internals = {}) {
  const rate = internals?.recirculation?.rate;
  return {
    rate: Number.isFinite(rate) && rate > 0 && rate <= 1 ? rate : DEFAULT_RECIRCULATION_TUNING.rate
  };
}

/**
 * Split whole credits by weight: each share rounded down, and the credits left over handed out one each to
 * the largest remainders. The shares add up to the amount exactly.
 * @param {number} amount - Whole credits to split.
 * @param {number[]} weights - Non-negative weights, one per recipient.
 * @returns {number[]} Whole credits per recipient.
 * @example
 * splitByWeight(10, [1, 1, 1]); // [4, 3, 3]
 */
function splitByWeight(amount, weights) {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (amount <= 0 || total <= 0) {
    return weights.map(() => 0);
  }
  const exact = weights.map((weight) => (amount * weight) / total);
  const shares = exact.map((share) => Math.floor(share));
  let left = amount - shares.reduce((sum, share) => sum + share, 0);
  const byRemainder = exact
    .map((share, index) => ({ index, remainder: share - shares[index] }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of byRemainder) {
    if (left <= 0) break;
    shares[index] += 1;
    left -= 1;
  }
  return shares;
}

/**
 * Run the day's recirculation.
 * @param {Object} options - What it works on.
 * @param {Object} options.money - The game's `Money`.
 * @param {Object} options.galaxy - The galaxy reserve.
 * @param {Object[]} options.worlds - Every stellar object (each a money holder).
 * @param {Object} [options.internals={}] - Parsed `game_internals.json`.
 * @returns {{paid: number, collected: number}} Credits paid out to worlds, and collected from them.
 * @example
 * runRecirculation({ money, galaxy, worlds: universe.stellarObjects, internals });
 */
function runRecirculation({ money, galaxy, worlds, internals = {} }) {
  const { rate } = getRecirculationTuning(internals);
  const result = { paid: 0, collected: 0 };

  const recipients = (worlds || []).filter((world) => healthyWallet(world, internals) > 0);
  const gap = galaxy.getBalance() - getMoneyTuning(internals).galaxyReserves;
  const amount = Math.round(Math.abs(gap) * rate);
  if (amount === 0 || recipients.length === 0) {
    return result;
  }

  const shares = splitByWeight(amount, recipients.map((world) => healthyWallet(world, internals)));
  recipients.forEach((world, index) => {
    if (gap > 0) {
      const share = Math.min(shares[index], galaxy.getBalance());
      if (share > 0 && money.transfer(galaxy, world, share, REASONS.RECIRCULATION).success) {
        result.paid += share;
      }
    } else {
      const share = Math.min(shares[index], world.getBalance());
      if (share > 0 && money.transfer(world, galaxy, share, REASONS.RECIRCULATION).success) {
        result.collected += share;
      }
    }
  });
  return result;
}

module.exports = {
  DEFAULT_RECIRCULATION_TUNING,
  getRecirculationTuning,
  splitByWeight,
  runRecirculation
};
