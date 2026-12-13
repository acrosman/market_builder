const { SET_BALANCE } = require('./economy/balance');

/**
 * Base class for entities that can trade and move around the universe
 * Both Player and NPC extend this class. A money holder: credits change only through `src/economy/money.js`.
 */
class Trader {
  /**
   * Create a trader
   * @param {string|number} id - Unique identifier for the trader
   * @param {number} location - System ID where trader is located
   * @param {string} ship - Ship type/name
   * @param {number} credits - Starting credits
   */
  constructor(id, location, ship, credits = 1000) {
    this.id = id;
    this.location = location;
    this.ship = ship;
    this.credits = credits;
    this.cargo = {};
    // Goods in the hold that belong to the trader's company, not the trader (M2.2, D-96)
    this.companyCargo = {};
  }

  /**
   * Move to a new system
   * @param {number} systemId - ID of the system to move to
   */
  moveTo(systemId) {
    this.location = systemId;
  }

  /**
   * Check if trader can afford a purchase
   * @param {number} cost - Cost to check
   * @returns {boolean} True if trader has enough credits
   */
  canAfford(cost) {
    return this.credits >= cost;
  }

  /**
   * The trader's credits.
   * @returns {number} Whole credits.
   * @example
   * const credits = player.getBalance();
   */
  getBalance() {
    return this.credits;
  }

  /**
   * Set the trader's credits. Only money.js calls this; everything else moves money with `transfer()`.
   * @param {number} value - New balance.
   * @returns {void}
   */
  [SET_BALANCE](value) {
    this.credits = value;
  }

  /**
   * Add goods to cargo
   * @param {string} goodName - Name of the good
   * @param {number} quantity - Quantity to add
   */
  addCargo(goodName, quantity) {
    if (!this.cargo[goodName]) {
      this.cargo[goodName] = 0;
    }
    this.cargo[goodName] += quantity;
  }

  /**
   * Remove goods from cargo
   * @param {string} goodName - Name of the good
   * @param {number} quantity - Quantity to remove
   * @returns {boolean} True if successful, false if insufficient quantity
   */
  removeCargo(goodName, quantity) {
    if (!this.cargo[goodName] || this.cargo[goodName] < quantity) {
      return false;
    }
    this.cargo[goodName] -= quantity;
    if (this.cargo[goodName] === 0) {
      delete this.cargo[goodName];
    }
    return true;
  }

  /**
   * Get the quantity of a specific good in cargo
   * @param {string} goodName - Name of the good
   * @returns {number} Quantity of the good (0 if not present)
   */
  getCargoQuantity(goodName) {
    return this.cargo[goodName] || 0;
  }

  /**
   * Put the company's goods in the hold (D-96). They stay the company's: they unload into company stock or sell
   * for the company, never as the trader's own cargo. Hold space is the caller's to check.
   * @param {string} goodName - Good id.
   * @param {number} quantity - Whole units, more than 0.
   * @returns {void}
   * @example
   * player.addCompanyCargo('wheat', 60);
   */
  addCompanyCargo(goodName, quantity) {
    this.companyCargo[goodName] = (this.companyCargo[goodName] || 0) + quantity;
  }

  /**
   * Take the company's goods out of the hold.
   * @param {string} goodName - Good id.
   * @param {number} quantity - Whole units.
   * @returns {boolean} True if removed, false (nothing changes) when the hold has fewer.
   * @example
   * player.removeCompanyCargo('wheat', 20);
   */
  removeCompanyCargo(goodName, quantity) {
    if (this.getCompanyCargoQuantity(goodName) < quantity) {
      return false;
    }
    this.companyCargo[goodName] -= quantity;
    if (this.companyCargo[goodName] === 0) {
      delete this.companyCargo[goodName];
    }
    return true;
  }

  /**
   * Units of the company's goods of one kind in the hold.
   * @param {string} goodName - Good id.
   * @returns {number} Units, 0 when none.
   * @example
   * const wheat = player.getCompanyCargoQuantity('wheat');
   */
  getCompanyCargoQuantity(goodName) {
    return this.companyCargo[goodName] || 0;
  }
}

module.exports = { Trader };
