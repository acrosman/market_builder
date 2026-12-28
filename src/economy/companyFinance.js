/**
 * Company money movements built on `money.js`: paying for construction, the player investing in a company,
 * and loans drawn from and repaid to the bank. Each function moves money only through `money.transfer()`
 * and checks everything before the first transfer, so a refusal never leaves a payment half made.
 *
 * Results carry a reason code and values, not text; `Game` turns them into localized messages.
 */
const { REASONS } = require('./money');

/**
 * Check an amount of credits a player typed: a positive whole number.
 * @param {*} amount - Candidate amount.
 * @returns {boolean} True when usable.
 * @example
 * isWholeCredits(500); // true
 */
function isWholeCredits(amount) {
  return Number.isSafeInteger(amount) && amount > 0;
}

/**
 * Build the payment construction uses: the company pays, and when its cash is short the player's own
 * credits make up the gap through an explicit transfer to the company first (an owner investment), so the
 * company's books show the whole cost. Build credits and local goods go to the world being built on;
 * imports go to the galaxy.
 * @param {Object} options - Who is involved.
 * @param {Object} options.money - The game's `Money`.
 * @param {Object|null} options.company - Company paying, or null when the player pays alone.
 * @param {Object} options.player - The player, whose credits top up the company.
 * @param {Object} options.galaxy - The galaxy reserve, paid for imports.
 * @param {Function} [options.getMessage] - `(key, vars, fallback) => string`, for construction messages.
 * @returns {{availableCredits: number, split: Function, pay: Function, hold: Function, getMessage: Function}} The
 *   payment `constructBuilding()` takes. `pay({ world, toWorld, toGalaxy })` returns true when everything was paid.
 *   `hold(escrow, total)` puts the cost of a remote order into escrow instead (M1.8, D-131), and `split(total)` is
 *   `{ companyPays, playerPays }`, moving nothing.
 * @example
 * const payment = createConstructionPayment({ money, company, player, galaxy, getMessage });
 * constructBuilding(world, 'Farm', buildingsData, payment, pricing); // src/construction.js
 */
function createConstructionPayment({ money, company, player, galaxy, getMessage }) {
  const companyCash = () => (company ? Math.max(0, company.getBalance()) : 0);
  const playerCredits = () => Math.max(0, player?.getBalance?.() || 0);
  const payer = company || player;

  /**
   * Make sure the payer holds the whole cost, the player covering what the company lacks.
   * @param {number} total - Whole credits needed.
   * @returns {boolean} False, with nothing moved, when the two together can't cover it.
   */
  const gather = (total) => {
    if (companyCash() + playerCredits() < total) return false;
    const gap = company ? total - companyCash() : 0;
    return gap <= 0 || money.transfer(player, company, gap, REASONS.OWNER_INVESTMENT).success;
  };

  return {
    getMessage: (messageKey, vars = {}, fallback = '') =>
      (typeof getMessage === 'function' ? getMessage(messageKey, vars, fallback) : fallback),

    get availableCredits() {
      return companyCash() + playerCredits();
    },

    split(total) {
      const companyPays = Math.min(companyCash(), total);
      return { companyPays, playerPays: total - companyPays };
    },

    pay({ world, toWorld = 0, toGalaxy = 0 }) {
      const total = toWorld + toGalaxy;
      if (total <= 0) return true;
      if (!gather(total)) return false;
      if (toWorld > 0 && !money.transfer(payer, world, toWorld, REASONS.CONSTRUCTION).success) return false;
      if (toGalaxy > 0 && !money.transfer(payer, galaxy, toGalaxy, REASONS.CONSTRUCTION_IMPORT).success) return false;
      return true;
    },

    hold(escrow, total) {
      if (total <= 0) return true;
      return gather(total) && money.transfer(payer, escrow, total, REASONS.ORDER_ESCROW).success;
    }
  };
}

/**
 * The player puts some of their own credits into a company they control (owner investment).
 * @param {Object} money - The game's `Money`.
 * @param {Object} player - The player.
 * @param {Object} company - The company.
 * @param {*} amount - Credits, a positive whole number.
 * @returns {{success: boolean, reason?: string, vars?: Object}} `invalid_amount` or `insufficient_credits`
 *   (vars: `{ available }`) when refused.
 * @example
 * transferToCompany(money, player, company, 500);
 */
function transferToCompany(money, player, company, amount) {
  if (!isWholeCredits(amount)) {
    return { success: false, reason: 'invalid_amount', vars: {} };
  }
  const result = money.transfer(player, company, amount, REASONS.OWNER_INVESTMENT);
  if (!result.success) {
    return { success: false, reason: 'insufficient_credits', vars: { available: result.available } };
  }
  return { success: true, vars: { amount } };
}

/**
 * Lend a company money out of the bank's reserves. Total lending is capped by those reserves.
 * @param {Object} money - The game's `Money`.
 * @param {Object} bank - The bank reserve.
 * @param {Object} company - The borrowing company.
 * @param {*} amount - Principal, a positive whole number.
 * @returns {{success: boolean, loan?: Object, reason?: string, vars?: Object}} `invalid_amount` or
 *   `bank_reserves_short` (vars: `{ available }`) when refused.
 * @example
 * const { loan } = takeCompanyLoan(money, bank, company, 5000);
 */
function takeCompanyLoan(money, bank, company, amount) {
  if (!isWholeCredits(amount)) {
    return { success: false, reason: 'invalid_amount', vars: {} };
  }
  if (!money.canPay(bank, amount)) {
    return { success: false, reason: 'bank_reserves_short', vars: { available: bank.getBalance() } };
  }
  const loan = company.recordLoan(amount);
  money.transfer(bank, company, amount, REASONS.LOAN_DRAWN);
  return { success: true, loan };
}

/**
 * Repay part of a company's loan to the bank, out of the company's cash.
 * @param {Object} money - The game's `Money`.
 * @param {Object} bank - The bank reserve.
 * @param {Object} company - The paying company.
 * @param {number} loanId - Loan identifier.
 * @param {*} amount - Credits, a positive whole number.
 * @returns {{success: boolean, reason?: string, vars?: Object}} `unknown_loan`, `invalid_amount` or
 *   `insufficient_cash` (vars: `{ available }`) when refused, checked in that order.
 * @example
 * repayCompanyLoan(money, bank, company, 1, 500);
 */
function repayCompanyLoan(money, bank, company, loanId, amount) {
  if (!company.findLoan(loanId)) {
    return { success: false, reason: 'unknown_loan', vars: {} };
  }
  if (!isWholeCredits(amount)) {
    return { success: false, reason: 'invalid_amount', vars: {} };
  }
  const result = money.transfer(company, bank, amount, REASONS.LOAN_REPAYMENT);
  if (!result.success) {
    return { success: false, reason: 'insufficient_cash', vars: { available: result.available } };
  }
  company.applyLoanPayment(loanId, amount);
  return { success: true };
}

module.exports = {
  createConstructionPayment,
  transferToCompany,
  takeCompanyLoan,
  repayCompanyLoan
};
