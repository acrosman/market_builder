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
}

module.exports = { Trader };
