const { Trader } = require('./trader');
const { toPlainData, restoreFields } = require('./serialization');

/**
 * Represents an NPC in the game
 * Extends Trader with NPC-specific functionality
 */
class NPC extends Trader {
  constructor(id, type, homeSystem) {
    // Call parent constructor with NPC-specific values
    super(id, homeSystem, 'Shuttle', 1000);

    this.type = type;
    this.homeSystem = homeSystem;
    this.currentSystem = homeSystem; // Alias for location for backward compatibility
  }

  /**
   * Override moveTo to keep currentSystem in sync with location
   * @param {number} systemId - ID of the system to move to
   */
  moveTo(systemId) {
    super.moveTo(systemId);
    this.currentSystem = systemId;
  }

  /**
   * Serialize the NPC for a save file.
   * @returns {Object} Plain, JSON-safe NPC data.
   * @example
   * const data = npc.toJSON();
   */
  toJSON() {
    return toPlainData(this);
  }

  /**
   * Rebuild an NPC from saved data as a real `NPC` instance (issue #40), so it
   * keeps its Trader behaviour after a load.
   * @param {Object} data - Data from `toJSON()`.
   * @returns {NPC} Restored NPC.
   * @example
   * const npc = NPC.fromJSON(saveData.npcs[0]);
   */
  static fromJSON(data) {
    return restoreFields(new NPC(data.id, data.type, data.homeSystem), data);
  }
}

module.exports = { NPC };
