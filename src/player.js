const { loadContent } = require('./contentCache');
const { Trader } = require('./trader');
const { toPlainData, restoreFields } = require('./serialization');

/**
 * Represents a player in the game
 * Extends Trader with player-specific functionality
 */
class Player extends Trader {
  constructor(name, settings) {
    // Call parent constructor with player-specific values
    super(name, 1, settings.initial_ship, settings.starting_credits);

    this.name = name;
    this.dockedAt = null;  // ID of stellar object if docked
    this.landedOn = null;  // ID of stellar object if landed

    // Load ship data to initialize ship-specific properties
    const dataDir = settings.data_directory || 'data/default/en-us';
    const shipsData = loadContent('ships', dataDir);
    const shipData = shipsData[settings.initial_ship];

    // Track ship's current energy level
    this.shipEnergy = shipData.energy;
    this.shipMaxEnergy = shipData.energy;
    this.energyPerJump = shipData.energyPerJump;
    this.energyRecharge = shipData.energyRecharge;

    this.stats = {
      jumps: 0,
      trades: 0,
      profit: 0,
    };
  }

  /**
   * Get all corporations controlled by this player.
   * Includes direct player.corporation and any additional player-owned
   * corporations tracked in the game-level corporations list.
   * @param {Object[]} corporations - All game corporations
   * @returns {Object[]} Player-owned corporations
   * @example
   * const ownedCorporations = player.getOwnedCorporations(game.getCorporations());
   */
  getOwnedCorporations(corporations = []) {
    const ownedCorporations = [];
    const ownedCorporationNames = new Set();

    if (this.corporation) {
      ownedCorporations.push(this.corporation);
      ownedCorporationNames.add(this.corporation?.name);
    }

    if (!Array.isArray(corporations)) {
      return ownedCorporations;
    }

    corporations.forEach((corporation) => {
      if (!corporation?.isPlayerOwned) {
        return;
      }

      if (ownedCorporationNames.has(corporation.name)) {
        return;
      }

      ownedCorporationNames.add(corporation.name);
      ownedCorporations.push(corporation);
    });

    return ownedCorporations;
  }

  /**
   * Check if this player controls a stellar object directly or through a corporation.
   * @param {Object} stellarObject - Stellar object to check
   * @param {Object[]} corporations - All game corporations
   * @returns {boolean} True if the player controls the stellar object
   * @example
   * const isControlled = player.controlsStellarObject(stellarObject, game.getCorporations());
   */
  controlsStellarObject(stellarObject, corporations = []) {
    if (!stellarObject) {
      return false;
    }

    if (stellarObject.owner === this.name) {
      return true;
    }

    const ownedCorporations = this.getOwnedCorporations(corporations);
    const controlledByOwnerName = ownedCorporations.some((corporation) =>
      corporation?.name && stellarObject.owner === corporation.name
    );
    if (controlledByOwnerName) {
      return true;
    }

    const stellarObjectId = Number(stellarObject.id);
    const controlledStellarObjectIds = new Set();

    ownedCorporations.forEach((corporation) => {
      if (!Array.isArray(corporation?.stellarObjects)) {
        return;
      }

      corporation.stellarObjects.forEach(assetId => controlledStellarObjectIds.add(Number(assetId)));
    });

    return controlledStellarObjectIds.has(stellarObjectId);
  }

  /**
   * Serialize the player for a save file.
   * Saves every own field except the live corporation reference, which is saved
   * by name and re-linked on load so the save holds one copy of each company.
   * @returns {Object} Plain, JSON-safe player data.
   * @example
   * const data = player.toJSON();
   */
  toJSON() {
    return toPlainData(this, {
      exclude: ['corporation'],
      extra: { corporationName: this.corporation?.name ?? null }
    });
  }

  /**
   * Rebuild a player from saved data.
   * The constructor seeds defaults from settings and ship data; every saved field
   * then overwrites them. `corporationName` is left for the caller to re-link.
   * @param {Object} data - Data from `toJSON()`.
   * @param {Object} settings - Game settings, used to build the base player.
   * @returns {Player} Restored player, without its corporation link.
   * @example
   * const player = Player.fromJSON(saveData.player, saveData.settings);
   */
  static fromJSON(data, settings) {
    const player = new Player(data.name ?? data.id, settings);
    return restoreFields(player, data, { exclude: ['corporationName'] });
  }
}

module.exports = { Player };
