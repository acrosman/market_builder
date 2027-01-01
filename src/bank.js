/**
 * The bank's lending (M1.9, #51). A company asks; the bank decides how much it lends and at what rate.
 *
 * - Each company has one credit line. Its limit is a share of the company's collateral (worlds, buildings and
 *   stock, never cash; D-141, src/companyValue.js), and nothing can be lent beyond the bank's reserves.
 * - Interest is taken once a week, on the average owed over the week's days, so paying off just before the week
 *   ends doesn't make borrowing free. The rate comes from leverage: what is owed against the collateral.
 * - A company can't refuse interest: it may overdraw its cash. At the week's end an overdraft becomes debt
 *   (`coverOverdraft()`, D-166), and src/solvency.js decides what happens to a company that owes too much.
 * - The bank keeps the interest and takes no part in recirculation (D-140).
 *
 * The debt lives on the company (`Corporation.debt`); credits move only through `money.transfer()`. Results carry
 * a reason code and values, not text; src/ipc/companyHandlers.js turns them into localized messages.
 */
const { REASONS } = require('./economy/money');
const { isWholeCredits } = require('./economy/companyFinance');
const { companyCollateral } = require('./companyValue');
const { DAYS_PER_WEEK } = require('./time/calendar');

/** Used when `game_internals.json` has no usable `credit` block. Keep in step with that file. */
const DEFAULT_CREDIT_TUNING = Object.freeze({
  limitShare: 0.5,
  tiers: Object.freeze([
    Object.freeze({ rating: 'AAA', maxLeverage: 0.1, weeklyRate: 0.01 }),
    Object.freeze({ rating: 'AA', maxLeverage: 0.2, weeklyRate: 0.015 }),
    Object.freeze({ rating: 'A', maxLeverage: 0.35, weeklyRate: 0.0225 }),
    Object.freeze({ rating: 'BBB', maxLeverage: 0.5, weeklyRate: 0.03 }),
    Object.freeze({ rating: 'CCC', maxLeverage: null, weeklyRate: 0.035 })
  ])
});

/**
 * Whether credit tiers are usable: each has a rating and a rate of 0 or more, leverage rises from one to the next,
 * and only the last has no upper end.
 * @param {*} tiers - `credit.tiers`.
 * @returns {boolean} True when well formed.
 * @example
 * areCreditTiers([{ rating: 'AAA', maxLeverage: null, weeklyRate: 0.01 }]); // true
 */
function areCreditTiers(tiers) {
  return Array.isArray(tiers) && tiers.length > 0 && tiers.every((tier, index) => {
    const isLast = index === tiers.length - 1;
    const floor = index > 0 ? tiers[index - 1].maxLeverage : 0;
    return typeof tier?.rating === 'string' && tier.rating.length > 0 &&
      Number.isFinite(tier.weeklyRate) && tier.weeklyRate >= 0 &&
      (isLast ? tier.maxLeverage === null : Number.isFinite(tier.maxLeverage) && tier.maxLeverage > floor);
  });
}

/**
 * Read the credit tuning block, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{limitShare: number, tiers: Object[]}} Credit tuning.
 * @example
 * getCreditTuning(game.getInternals()).limitShare; // 0.5
 */
function getCreditTuning(internals = {}) {
  const { limitShare, tiers } = internals?.credit || {};
  return {
    limitShare: Number.isFinite(limitShare) && limitShare >= 0 ? limitShare : DEFAULT_CREDIT_TUNING.limitShare,
    tiers: areCreditTiers(tiers) ? tiers : DEFAULT_CREDIT_TUNING.tiers
  };
}

/**
 * The tier a debt falls in, by leverage. Debt with nothing behind it is in the last tier.
 * @param {number} debt - Credits owed.
 * @param {number} collateral - What backs it.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{rating: string, maxLeverage: number|null, weeklyRate: number}} The tier.
 * @example
 * creditTier(15000, 49000, internals).rating; // 'A'
 */
function creditTier(debt, collateral, internals = {}) {
  const { tiers } = getCreditTuning(internals);
  if (debt <= 0) {
    return tiers[0];
  }
  const leverage = collateral > 0 ? debt / collateral : Infinity;
  return tiers.find(tier => tier.maxLeverage !== null && leverage <= tier.maxLeverage) || tiers[tiers.length - 1];
}

/**
 * A company's credit line as it stands: what it owes, what it may still borrow, and what it pays.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation.
 * @param {number} [extraCollateral=0] - Value of a world it is about to buy, which counts like one it owns (M3.1, D-160).
 * @returns {{debt: number, collateral: number, limit: number, limitShare: number, available: number, rating: string,
 *   weeklyRate: number, weeklyInterest: number}} The line. `available` is the most the bank would lend now;
 *   `weeklyInterest` is a full week's interest on today's debt.
 * @example
 * const { available, weeklyRate } = describeCredit(game, company);
 */
function describeCredit(game, company, extraCollateral = 0) {
  const internals = game.getInternals();
  const { limitShare } = getCreditTuning(internals);
  const debt = company.getOutstandingDebt();
  const collateral = companyCollateral(game, company) + extraCollateral;
  const limit = Math.max(0, Math.floor(collateral * limitShare));
  const { rating, weeklyRate } = creditTier(debt, collateral, internals);
  return {
    debt,
    collateral,
    limit,
    limitShare,
    available: Math.max(0, Math.min(limit - debt, game.getBank().getBalance())),
    rating,
    weeklyRate,
    weeklyInterest: Math.round(debt * weeklyRate)
  };
}

/**
 * Lend a company money on its credit line, out of the bank's reserves.
 * @param {Object} game - The game.
 * @param {Object} company - The borrowing company.
 * @param {*} amount - Credits, a positive whole number.
 * @param {number} [extraCollateral=0] - Value of a world it buys with the loan; see `describeCredit()`. The purchase must
 *   follow at once (src/acquisition.js).
 * @returns {{success: boolean, reason?: string, vars: Object}} `invalid_amount`, `credit_limit` or
 *   `bank_reserves_short` (vars: `{ available }`) when refused, checked in that order.
 * @example
 * borrow(game, company, 5000);
 */
function borrow(game, company, amount, extraCollateral = 0) {
  if (!isWholeCredits(amount)) {
    return { success: false, reason: 'invalid_amount', vars: {} };
  }
  const { limit, debt, available } = describeCredit(game, company, extraCollateral);
  if (amount > limit - debt) {
    return { success: false, reason: 'credit_limit', vars: { available } };
  }
  const result = game.getMoney().transfer(game.getBank(), company, amount, REASONS.LOAN_DRAWN);
  if (!result.success) {
    return { success: false, reason: 'bank_reserves_short', vars: { available: result.available } };
  }
  company.addDebt(amount);
  return { success: true, vars: { amount } };
}

/**
 * Pay back part or all of what a company owes, out of its cash. Never takes more than is owed, so a payment that
 * is too big pays the line off.
 * @param {Object} game - The game.
 * @param {Object} company - The paying company.
 * @param {*} amount - Credits, a positive whole number.
 * @returns {{success: boolean, reason?: string, vars: Object}} On success vars is `{ amount }`, what was really
 *   paid. `no_debt`, `invalid_amount` or `insufficient_cash` (vars: `{ available }`) when refused, checked in that
 *   order.
 * @example
 * repay(game, company, company.getOutstandingDebt()); // pays it off
 */
function repay(game, company, amount) {
  const debt = company.getOutstandingDebt();
  if (debt <= 0) {
    return { success: false, reason: 'no_debt', vars: {} };
  }
  if (!isWholeCredits(amount)) {
    return { success: false, reason: 'invalid_amount', vars: {} };
  }
  const paid = Math.min(amount, debt);
  const result = game.getMoney().transfer(company, game.getBank(), paid, REASONS.LOAN_REPAYMENT);
  if (!result.success) {
    return { success: false, reason: 'insufficient_cash', vars: { available: Math.max(0, result.available) } };
  }
  company.reduceDebt(paid);
  return { success: true, vars: { amount: paid } };
}

/**
 * Lend a company what its cash is below zero, so an overdraft becomes debt that pays interest (M3.2, D-166). The company
 * can't refuse and its credit limit doesn't matter; only the bank's reserves can fall short.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation.
 * @returns {number} Credits lent, 0 when it isn't overdrawn.
 * @example
 * coverOverdraft(game, company); // 1200, leaving its cash at 0
 */
function coverOverdraft(game, company) {
  const amount = Math.min(Math.max(0, -company.getBalance()), Math.max(0, game.getBank().getBalance()));
  if (amount <= 0) return 0;
  game.getMoney().transfer(game.getBank(), company, amount, REASONS.LOAN_DRAWN);
  company.addDebt(amount);
  return amount;
}

/**
 * The day's interest work for every company: count the day's debt, and when the week ends take the week's interest,
 * at the rate the week's average debt earns against today's collateral.
 * @param {Object} game - The game.
 * @param {boolean} weekEnded - Whether this day ends a week.
 * @returns {{companyName: string, amount: number, weeklyRate: number, averageDebt: number}[]} One entry per company
 *   that paid.
 * @example
 * const paid = runInterest(game, report.weekEnded);
 */
function runInterest(game, weekEnded) {
  const paid = [];
  for (const company of game.getCorporations()) {
    company.countDebtDay();
    if (!weekEnded) continue;
    const averageDebt = company.takeDebtDays() / DAYS_PER_WEEK;
    if (averageDebt <= 0) continue;
    const { weeklyRate } = creditTier(averageDebt, companyCollateral(game, company), game.getInternals());
    const amount = Math.round(averageDebt * weeklyRate);
    if (amount <= 0) continue;
    game.getMoney().transfer(company, game.getBank(), amount, REASONS.INTEREST, { allowOverdraft: true });
    paid.push({ companyName: company.name, amount, weeklyRate, averageDebt: Math.round(averageDebt) });
  }
  return paid;
}

module.exports = {
  DEFAULT_CREDIT_TUNING,
  getCreditTuning,
  creditTier,
  describeCredit,
  borrow,
  repay,
  coverOverdraft,
  runInterest
};
