/**
 * A rival: who flies a rival company's ship and how it plays (M4.1, D-183, D-188). The company itself is an ordinary
 * `Corporation`, with the same money, credit and seizure rules as the player's.
 */
const { Trader } = require('../trader');
const { toPlainData, restoreFields } = require('../serialization');

/** The ship every rival flies, the player's starting one. */
const RIVAL_SHIP = 'Cargo Hauler';

/**
 * A rival trader with a company to run.
 */
class Rival extends Trader {
  /**
   * @param {string} companyName - Its company's name, which is also its id.
   * @param {Object} [options={}] - How it starts.
   * @param {number} [options.location=1] - System the ship is in.
   * @param {string} [options.strategy='chain_builder'] - A key of `STRATEGIES`.
   * @param {Object} [options.traits={}] - What the strategy drew for this rival; saved with it.
   * @param {string} [options.ship='Cargo Hauler'] - Ship type.
   * @example
   * new Rival('Vega Works', { traits: { cashBuffer: 2000, maxDebtShare: 0.3 } });
   */
  constructor(companyName, { location = 1, strategy = 'chain_builder', traits = {}, ship = RIVAL_SHIP } = {}) {
    super(`rival:${companyName}`, location, ship, 0);
    this.companyName = companyName;
    this.strategy = strategy;
    this.traits = traits;
    this.at = null; // Stellar object id the ship is docked at or landed on; null in space
    this.destination = null; // { systemId, worldId|null } while on a trip
    this.travelTicks = 0; // Ticks saved up toward the next leg of the trip
    this.memory = {}; // What its strategy remembers between days, plain data; saved with it
    this.exploredSystems = [location]; // It knows only where it has been (D-188)
  }

  /**
   * Whether it has been to a system.
   * @param {number} systemId - System id.
   * @returns {boolean} True when explored.
   * @example
   * rival.hasExplored(1); // true
   */
  hasExplored(systemId) {
    return this.exploredSystems.includes(systemId);
  }

  /**
   * Remember a system it has reached.
   * @param {number} systemId - System id.
   * @returns {void}
   * @example
   * rival.explore(4);
   */
  explore(systemId) {
    if (!this.hasExplored(systemId)) {
      this.exploredSystems.push(systemId);
    }
  }

  /**
   * @returns {Object} Plain, JSON-safe data.
   * @example
   * const data = rival.toJSON();
   */
  toJSON() {
    return toPlainData(this);
  }

  /**
   * @param {Object} data - Data from `toJSON()`.
   * @returns {Rival} Restored rival.
   * @example
   * const rival = Rival.fromJSON(saveData.rivalry.rivals[0]);
   */
  static fromJSON(data) {
    return restoreFields(new Rival(data.companyName), data);
  }
}

module.exports = { RIVAL_SHIP, Rival };
