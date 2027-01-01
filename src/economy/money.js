/**
 * Money: the only code that changes a balance (decisions D-09 and D-38).
 *
 * - `transfer(from, to, amount, reason)` moves credits between two holders. Every payment names its payer,
 *   its receiver and why.
 * - `endow(holder, amount, reason)` is the only way credits come into existence. It can be called at any
 *   time, so the money supply can grow; today it runs only when a game starts.
 * - `audit(groups)` checks that the sum of every balance equals the total ever endowed. Credits are whole
 *   numbers, so the check is exact, and the per-group breakdown points at the code that leaked.
 *
 * Balances live on the holders (see `balance.js`), so they are saved with them and survive company renames.
 * One `Money` instance per game keeps the totals.
 */
const { toPlainData, restoreFields } = require('../serialization');
const { SET_BALANCE, isMoneyHolder } = require('./balance');

/**
 * Why money moves. Every transfer and endowment names one, which is what P&L by reason is built from.
 * @type {Readonly<Object<string, string>>}
 */
const REASONS = Object.freeze({
  OPENING_BALANCE: 'opening_balance',
  TRADE_PURCHASE: 'trade_purchase',
  TRADE_SALE: 'trade_sale',
  CONSTRUCTION: 'construction',
  CONSTRUCTION_IMPORT: 'construction_import',
  LOAN_DRAWN: 'loan_drawn',
  LOAN_REPAYMENT: 'loan_repayment',
  OWNER_INVESTMENT: 'owner_investment',
  // M1.4: the daily cycle (src/economy/worldDay.js, src/economy/recirculation.js); money growth since M1.6
  // (src/economy/moneyGrowth.js, D-54)
  PRODUCTION_SALE: 'production_sale',
  UPKEEP: 'upkeep',
  UPKEEP_GOODS: 'upkeep_goods',
  UPKEEP_IMPORT: 'upkeep_import',
  DRIFT: 'drift',
  RECIRCULATION: 'recirculation',
  MONEY_GROWTH: 'money_growth',
  // M2.2: the player sells the company's goods from the hold at a market; the world pays the company (D-96)
  COMPANY_CARGO_SALE: 'company_cargo_sale',
  // M2.3: a factory buys inputs its company doesn't have in stock from its world's market (src/economy/factories.js)
  FACTORY_INPUT: 'factory_input',
  // M2.4: a Retail Center sells finished goods to its world's population, the wallet paying the company; and buys
  // goods it lacks from the world's market to resell (src/economy/retail.js, D-63, D-68)
  RETAIL_SALE: 'retail_sale',
  RETAIL_STOCK: 'retail_stock',
  // M1.9: a week's interest on a company's credit line, paid to the bank (src/bank.js, D-140)
  INTEREST: 'interest',
  // M3.1: a company buys a world from the people who live there (src/acquisition.js)
  WORLD_PURCHASE: 'world_purchase',
  // M3.2: the bank pays back what a seized world was worth beyond the debt (src/solvency.js, D-168)
  SEIZURE_SURPLUS: 'seizure_surplus',
  // M4.1c: a company pays the people of each world beyond its home world every week (src/holdings.js, D-198), and a world's people
  // buy it back from the company that gives it up (src/worldSale.js, D-202)
  ADMINISTRATION: 'administration',
  WORLD_SALE: 'world_sale'
});

const KNOWN_REASONS = new Set(Object.values(REASONS));

/**
 * Check an amount of credits: a positive whole number. Anything else is a programming error, because
 * callers validate player input before money moves.
 * @param {*} amount - Candidate amount.
 * @returns {void}
 * @throws {TypeError} When the amount is not a positive safe integer.
 * @example
 * assertCredits(250);
 */
function assertCredits(amount) {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new TypeError(`Money amounts must be positive whole credits, got ${amount}`);
  }
}

/**
 * Check a reason against `REASONS`.
 * @param {*} reason - Candidate reason.
 * @returns {void}
 * @throws {TypeError} When the reason is not one of `REASONS`.
 * @example
 * assertReason(REASONS.TRADE_SALE);
 */
function assertReason(reason) {
  if (!KNOWN_REASONS.has(reason)) {
    throw new TypeError(`Unknown money reason: ${reason}`);
  }
}

/**
 * Check a holder implements the balance protocol.
 * @param {*} holder - Candidate holder.
 * @param {string} role - 'payer', 'receiver' or 'holder', for the error message.
 * @returns {void}
 * @throws {TypeError} When it does not.
 * @example
 * assertHolder(game.getPlayer(), 'payer');
 */
function assertHolder(holder, role) {
  if (!isMoneyHolder(holder)) {
    throw new TypeError(`The ${role} is not a money holder`);
  }
}

/**
 * Whether a holder may be left with a negative balance. Only companies can be overdrawn, and only by
 * charges they can't refuse (upkeep, interest), which pass `allowOverdraft`.
 * @param {Object} holder - A money holder.
 * @returns {boolean} True when the holder supports overdraft.
 * @example
 * canOverdraw(company); // true
 */
function canOverdraw(holder) {
  return typeof holder.canOverdraw === 'function' && holder.canOverdraw() === true;
}

class Money {
  /**
   * Start a game's money with nothing endowed.
   * @example
   * const money = new Money();
   */
  constructor() {
    this.totalEndowed = 0;
    this.endowedByReason = {};
    this.transferredByReason = {};
  }

  /**
   * Total credits ever created.
   * @returns {number} Whole credits.
   * @example
   * const supply = money.getTotalEndowed();
   */
  getTotalEndowed() {
    return this.totalEndowed;
  }

  /**
   * Create credits in a holder's balance. The only way money comes into existence; it may be called at any
   * time (D-38), so the money supply can grow.
   * @param {Object} holder - Money holder receiving the credits.
   * @param {number} amount - Positive whole credits.
   * @param {string} reason - One of `REASONS`.
   * @returns {void}
   * @throws {TypeError} For an invalid holder, amount or reason.
   * @example
   * money.endow(game.getBank(), 500000, REASONS.OPENING_BALANCE);
   */
  endow(holder, amount, reason) {
    assertHolder(holder, 'holder');
    assertCredits(amount);
    assertReason(reason);
    holder[SET_BALANCE](holder.getBalance() + amount);
    this.totalEndowed += amount;
    this.endowedByReason[reason] = (this.endowedByReason[reason] || 0) + amount;
  }

  /**
   * Count a balance a holder already has (set by its constructor before money existed) as endowed. Used
   * once per holder when a game's books open, so constructors don't need to know about money.
   * @param {Object} holder - Money holder.
   * @returns {void}
   * @example
   * money.recordOpeningBalance(game.getPlayer());
   */
  recordOpeningBalance(holder) {
    assertHolder(holder, 'holder');
    const balance = holder.getBalance();
    if (!Number.isSafeInteger(balance)) {
      throw new TypeError(`Opening balances must be whole credits, got ${balance}`);
    }
    if (balance === 0) return;
    this.totalEndowed += balance;
    this.endowedByReason[REASONS.OPENING_BALANCE] = (this.endowedByReason[REASONS.OPENING_BALANCE] || 0) + balance;
  }

  /**
   * Whether a payer can cover an amount without going below zero.
   * @param {Object} payer - Money holder.
   * @param {number} amount - Whole credits.
   * @returns {boolean} True when its balance covers the amount.
   * @example
   * if (money.canPay(player, quote.total)) { ... }
   */
  canPay(payer, amount) {
    assertHolder(payer, 'payer');
    return payer.getBalance() >= amount;
  }

  /**
   * Move credits from one holder to another. Refused, with nothing changed, when the payer can't cover it,
   * unless `allowOverdraft` is set and the payer is a company (charges it can't refuse).
   * @param {Object} from - Paying holder.
   * @param {Object} to - Receiving holder.
   * @param {number} amount - Positive whole credits.
   * @param {string} reason - One of `REASONS`.
   * @param {Object} [options={}] - Options.
   * @param {boolean} [options.allowOverdraft=false] - Let a company's balance go negative.
   * @returns {{success: boolean, reason?: string, available?: number}} `insufficient_funds` with the
   *   payer's balance when refused.
   * @throws {TypeError} For an invalid holder, amount or reason, or a holder paying itself.
   * @example
   * money.transfer(player, world, 120, REASONS.TRADE_PURCHASE);
   */
  transfer(from, to, amount, reason, { allowOverdraft = false } = {}) {
    assertHolder(from, 'payer');
    assertHolder(to, 'receiver');
    assertCredits(amount);
    assertReason(reason);
    if (from === to) {
      throw new TypeError('A holder cannot pay itself');
    }

    const available = from.getBalance();
    if (available < amount && !(allowOverdraft && canOverdraw(from))) {
      return { success: false, reason: 'insufficient_funds', available };
    }

    from[SET_BALANCE](available - amount);
    to[SET_BALANCE](to.getBalance() + amount);
    this.transferredByReason[reason] = (this.transferredByReason[reason] || 0) + amount;
    return { success: true };
  }

  /**
   * Check conservation: every balance added up must equal the total ever endowed.
   * @param {Object<string, Object[]>} groups - Holders by kind, e.g. `game.getMoneyHolders()`.
   * @returns {{balanced: boolean, totalEndowed: number, totalBalances: number, difference: number,
   *   byGroup: Object<string, number>}} The result, with each group's sum to find a leak.
   * @example
   * const result = money.audit(game.getMoneyHolders());
   * if (!result.balanced) console.error(result.byGroup);
   */
  audit(groups) {
    const byGroup = {};
    let totalBalances = 0;
    for (const [group, holders] of Object.entries(groups || {})) {
      byGroup[group] = (holders || []).reduce((sum, holder) => {
        assertHolder(holder, 'holder');
        return sum + holder.getBalance();
      }, 0);
      totalBalances += byGroup[group];
    }
    const difference = totalBalances - this.totalEndowed;
    return { balanced: difference === 0, totalEndowed: this.totalEndowed, totalBalances, difference, byGroup };
  }

  /**
   * Serialize the totals for a save file.
   * @returns {Object} Plain data.
   * @example
   * const data = money.toJSON();
   */
  toJSON() {
    return toPlainData(this);
  }

  /**
   * Rebuild from saved totals.
   * @param {Object} data - From `toJSON()`.
   * @returns {Money} Restored instance.
   * @example
   * const money = Money.fromJSON(saveData.money);
   */
  static fromJSON(data) {
    const money = new Money();
    restoreFields(money, data);
    return money;
  }
}

module.exports = { Money, REASONS };
