/**
 * A pool of money that belongs to no company or world: the bank's reserves, the wider galaxy's reservoir, and the
 * escrow remote orders are paid from when they land (M1.8). A money holder (see `balance.js`); only `money.js` changes its balance.
 *
 * M1.9 builds the bank's lending rules (`src/bank.js`) on top of its reserve.
 */
const { toPlainData, restoreFields } = require('../serialization');
const { SET_BALANCE } = require('./balance');

class Reserve {
  /**
   * Create an empty reserve. Money is endowed into it through `money.endow()`.
   * @param {string} name - 'bank', 'galaxy' or 'escrow'.
   * @example
   * const bank = new Reserve('bank');
   */
  constructor(name) {
    this.name = name;
    this.balance = 0;
  }

  /**
   * Credits in the reserve.
   * @returns {number} Whole credits.
   * @example
   * const reserves = game.getBank().getBalance();
   */
  getBalance() {
    return this.balance;
  }

  /**
   * Set the balance. Only money.js calls this.
   * @param {number} value - New balance.
   * @returns {void}
   */
  [SET_BALANCE](value) {
    this.balance = value;
  }

  /**
   * Serialize for a save file.
   * @returns {Object} Plain data.
   * @example
   * const data = bank.toJSON();
   */
  toJSON() {
    return toPlainData(this);
  }

  /**
   * Rebuild from saved data.
   * @param {Object} data - From `toJSON()`.
   * @returns {Reserve} Restored reserve.
   * @example
   * const bank = Reserve.fromJSON(saveData.bank);
   */
  static fromJSON(data) {
    const reserve = new Reserve(data?.name);
    restoreFields(reserve, data);
    return reserve;
  }
}

module.exports = { Reserve };
