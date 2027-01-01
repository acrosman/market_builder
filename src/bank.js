/**
 * The bank's lending (M1.9, #51). A company asks; the bank decides how much it lends and at what rate.
 *
 * - Each company has one credit line. Its limit is a share of the company's collateral (worlds, buildings and
 *   stock, never cash; D-141, src/companyValue.js), and nothing can be lent beyond the bank's reserves.
 * - Interest is taken once a week, on the average owed over the week's days, so paying off just before the week
 *   ends doesn't make borrowing free.
 * - The rate is worked out, never looked up (M3.4, D-176, D-178): `loanRate()` starts from the lowest rate and raises it
 *   with leverage (what is owed against the collateral), with the loan's size against all the bank's money, and with how
 *   much of that money other companies have borrowed. The rating is only a name for the leverage.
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
  rate: Object.freeze({ lowest: 0.01, freeLeverage: 0.1, leverageWeight: 25, sizeWeight: 2, lentWeight: 1 }),
  tiers: Object.freeze([
    Object.freeze({ rating: 'AAA', maxLeverage: 0.1 }),
    Object.freeze({ rating: 'AA', maxLeverage: 0.2 }),
    Object.freeze({ rating: 'A', maxLeverage: 0.35 }),
    Object.freeze({ rating: 'BBB', maxLeverage: 0.5 }),
    Object.freeze({ rating: 'CCC', maxLeverage: null })
  ])
});

/**
 * Whether credit tiers are usable: each has a rating, leverage rises from one to the next,
 * and only the last has no upper end.
 * @param {*} tiers - `credit.tiers`.
 * @returns {boolean} True when well formed.
 * @example
 * areCreditTiers([{ rating: 'AAA', maxLeverage: null }]); // true
 */
function areCreditTiers(tiers) {
  return Array.isArray(tiers) && tiers.length > 0 && tiers.every((tier, index) => {
    const isLast = index === tiers.length - 1;
    const floor = index > 0 ? tiers[index - 1].maxLeverage : 0;
    return typeof tier?.rating === 'string' && tier.rating.length > 0 &&
      (isLast ? tier.maxLeverage === null : Number.isFinite(tier.maxLeverage) && tier.maxLeverage > floor);
  });
}

/**
 * Read the credit tuning block, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{limitShare: number, rate: Object<string, number>, tiers: Object[]}} Credit tuning.
 * @example
 * getCreditTuning(game.getInternals()).limitShare; // 0.5
 */
function getCreditTuning(internals = {}) {
  const { limitShare, rate, tiers } = internals?.credit || {};
  const zeroOrMore = (value, fallback) => (Number.isFinite(value) && value >= 0 ? value : fallback);
  return {
    limitShare: zeroOrMore(limitShare, DEFAULT_CREDIT_TUNING.limitShare),
    rate: Object.fromEntries(Object.entries(DEFAULT_CREDIT_TUNING.rate)
      .map(([key, fallback]) => [key, zeroOrMore(rate?.[key], fallback)])),
    tiers: areCreditTiers(tiers) ? tiers : DEFAULT_CREDIT_TUNING.tiers
  };
}

/**
 * The tier a debt falls in, by leverage. Debt with nothing behind it is in the last tier.
 * @param {number} debt - Credits owed.
 * @param {number} collateral - What backs it.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{rating: string, maxLeverage: number|null}} The tier.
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
 * A loan's weekly rate (D-178): lowest x (1 + leverageWeight x over²) x (1 + sizeWeight x the loan's share of the bank's
 * funds) x (1 + lentWeight x the share lent to others), where over is the leverage beyond `freeLeverage`. Leverage counts
 * up to 1 (owing all the collateral), so the highest rate comes out of the formula and needs no cap of its own.
 * @param {Object} loan - What the rate depends on.
 * @param {number} loan.debt - Credits owed.
 * @param {number} loan.collateral - What backs them.
 * @param {number} loan.funds - All the bank's money, lent out or not.
 * @param {number} loan.lentToOthers - How much of it other companies owe.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} A week's interest as a fraction of the debt.
 * @example
 * loanRate({ debt: 50000, collateral: 143000, funds: 500000, lentToOthers: 0 }, internals); // about 0.03
 */
function loanRate({ debt, collateral, funds, lentToOthers }, internals = {}) {
  const { lowest, freeLeverage, leverageWeight, sizeWeight, lentWeight } = getCreditTuning(internals).rate;
  const share = (part, whole) => {
    if (part <= 0) return 0;
    return whole > 0 ? Math.min(1, part / whole) : 1;
  };
  const over = Math.max(0, share(debt, collateral) - freeLeverage);
  return lowest * (1 + leverageWeight * over ** 2) * (1 + sizeWeight * share(debt, funds)) *
    (1 + lentWeight * share(lentToOthers, funds));
}

/**
 * All the bank's money and how much of it is lent out. Borrowing and repaying move money between the two parts, so they
 * don't change `funds`; interest adds to it.
 * @param {Object} game - The game.
 * @returns {{funds: number, lent: number}} Credits.
 * @example
 * const { funds, lent } = describeLending(game); // { funds: 500000, lent: 60000 }
 */
function describeLending(game) {
  const lent = game.getCorporations().reduce((sum, company) => sum + company.getOutstandingDebt(), 0);
  return { funds: Math.max(0, game.getBank().getBalance()) + lent, lent };
}

/**
 * The rating and rate a company gets for owing an amount against some collateral.
 * @param {Object} game - The game.
 * @param {Object} company - The borrowing company.
 * @param {number} debt - Credits owed in all, a loan it is about to take included.
 * @param {number} collateral - What backs it, a world it is about to buy included.
 * @param {{funds: number, lent: number}} [lending] - From `describeLending()`, when pricing several companies at once.
 * @returns {{rating: string, weeklyRate: number}} The bank's terms.
 * @example
 * priceLoan(game, company, 50000, 143000); // { rating: 'A', weeklyRate: 0.031 }
 */
function priceLoan(game, company, debt, collateral, lending = describeLending(game)) {
  const internals = game.getInternals();
  const lentToOthers = lending.lent - company.getOutstandingDebt();
  return {
    rating: creditTier(debt, collateral, internals).rating,
    weeklyRate: loanRate({ debt, collateral, funds: lending.funds, lentToOthers }, internals)
  };
}

/**
 * A company's credit line as it stands: what it owes, what it may still borrow, and what it pays.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation.
 * @param {number} [extraCollateral=0] - Value of a world it is about to buy, which counts like one it owns (M3.1, D-160).
 * @returns {{debt: number, collateral: number, limit: number, limitShare: number, available: number, rating: string,
 *   weeklyRate: number, weeklyInterest: number, owedShare: number|null, lentShare: number}} The line. `available` is the
 *   most the bank would lend now; `weeklyInterest` is a full week's interest on today's debt. `owedShare` (debt ÷
 *   collateral, null for a debt with nothing behind it) and `lentShare` (how much of the bank's money is lent out, to this
 *   company and others) say why the rate is what it is.
 * @example
 * const { available, weeklyRate } = describeCredit(game, company);
 */
function describeCredit(game, company, extraCollateral = 0) {
  const internals = game.getInternals();
  const { limitShare } = getCreditTuning(internals);
  const debt = company.getOutstandingDebt();
  const collateral = companyCollateral(game, company) + extraCollateral;
  const limit = Math.max(0, Math.floor(collateral * limitShare));
  const lending = describeLending(game);
  const { rating, weeklyRate } = priceLoan(game, company, debt, collateral, lending);
  let owedShare = 0;
  if (debt > 0) owedShare = collateral > 0 ? debt / collateral : null;
  return {
    debt,
    collateral,
    limit,
    limitShare,
    available: Math.max(0, Math.min(limit - debt, game.getBank().getBalance())),
    rating,
    weeklyRate,
    weeklyInterest: Math.round(debt * weeklyRate),
    owedShare,
    lentShare: lending.funds > 0 ? lending.lent / lending.funds : 0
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
  const lending = describeLending(game); // once, so the order companies pay in doesn't change their rates
  for (const company of game.getCorporations()) {
    company.countDebtDay();
    if (!weekEnded) continue;
    const averageDebt = company.takeDebtDays() / DAYS_PER_WEEK;
    if (averageDebt <= 0) continue;
    const { weeklyRate } = priceLoan(game, company, averageDebt, companyCollateral(game, company), lending);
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
  loanRate,
  describeLending,
  priceLoan,
  describeCredit,
  borrow,
  repay,
  coverOverdraft,
  runInterest
};
