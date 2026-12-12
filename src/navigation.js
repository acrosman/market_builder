/**
 * Ship movement: taking off, validating and making jumps, docking and landing.
 * Each action advances game time through `game.advanceTicks()`. Moved out of
 * `game.js` to keep it under the project's 1000-line threshold; the `Game`
 * methods of the same names delegate here.
 *
 * Every successful action returns the notices and day reports from the time it
 * spent (`timeReport()` in `src/time/clock.js`), so the renderer can show what
 * happened while the ship was busy.
 */
const { timeReport } = require('./time/clock');

/**
 * Take off from a planet or station (clear docked/landed state).
 * @param {Game} game - Active game.
 * @returns {Object} Result of the takeoff operation.
 * @example
 * const result = takeOff(game);
 */
function takeOff(game) {
  const player = game.getPlayer();
  if (player.dockedAt === null && player.landedOn === null) {
    return {
      success: false,
      reason: game.getMessage('navigation.reasons.not_docked_or_landed', {}, 'Not docked or landed')
    };
  }
  player.dockedAt = null;
  player.landedOn = null;

  // Advance game time by 1 tick
  const time = game.advanceTicks(1, 'takeoff');

  return {
    success: true,
    locationState: game.getCurrentLocationState(),
    ...timeReport(time)
  };
}

/**
 * Check if a jump to the target system is valid.
 * @param {Game} game - Active game.
 * @param {number} targetSystemId - ID of the system to jump to.
 * @returns {Object} Result of validation {valid: boolean, reason: string}.
 * @example
 * const { valid, reason } = validateJump(game, 4);
 */
function validateJump(game, targetSystemId) {
  const universe = game.getUniverse();
  const player = game.getPlayer();

  // A docked or landed ship must take off before it can jump (#71)
  if (player.dockedAt !== null || player.landedOn !== null) {
    return {
      valid: false,
      reason: game.getMessage('navigation.reasons.takeoff_required', {}, 'Take off before jumping')
    };
  }

  // Check if the target system exists
  const targetSystem = universe.systems.find(s => s.id === targetSystemId);
  if (!targetSystem) {
    return {
      valid: false,
      reason: game.getMessage('navigation.reasons.target_system_missing', {}, 'Target system does not exist')
    };
  }

  // Check if current system has a connection to the target system
  const currentSystem = universe.systems.find(s => s.id === player.location);
  if (!currentSystem.connections[targetSystemId]) {
    return {
      valid: false,
      reason: game.getMessage('navigation.reasons.no_connection', {}, 'No direct connection to target system')
    };
  }

  // Check if ship has enough energy for the jump
  if (player.shipEnergy < player.energyPerJump) {
    return {
      valid: false,
      reason: game.getMessage('navigation.reasons.insufficient_energy', {}, 'Not enough energy for jump')
    };
  }

  return { valid: true };
}

/**
 * Perform a jump to the target system.
 * @param {Game} game - Active game.
 * @param {number} targetSystemId - ID of the system to jump to.
 * @returns {Object} Result of the jump operation.
 * @example
 * const result = jumpToSystem(game, 4);
 */
function jumpToSystem(game, targetSystemId) {
  // Validate the jump
  const validation = validateJump(game, targetSystemId);
  if (!validation.valid) {
    return { success: false, reason: validation.reason };
  }

  const player = game.getPlayer();

  // Consume energy for the jump
  player.shipEnergy -= player.energyPerJump;

  // Get the current system to find tick cost for this jump
  const currentSystem = game.getUniverse().systems.find(s => s.id === player.location);
  const tickCost = currentSystem?.connections?.[targetSystemId] || 1;

  // Update player location
  player.moveTo(targetSystemId);

  // Update player stats
  player.stats.jumps += 1;

  // Mark the new system as explored
  game.addExploredSystem(player.location);

  // Advance game time by the connection's tick cost
  const time = game.advanceTicks(tickCost, 'jump');

  // Return the new location state
  return {
    success: true,
    locationState: game.getCurrentLocationState(),
    ...timeReport(time)
  };
}

/**
 * Dock at a station.
 * @param {Game} game - Active game.
 * @param {number} objectId - ID of the stellar object to dock at.
 * @returns {Object} Result of the dock operation.
 * @example
 * const result = dockAtStation(game, 100);
 */
function dockAtStation(game, objectId) {
  const player = game.getPlayer();

  // Validate the object exists and is in the current system
  const object = game.findStellarObject(objectId);
  if (!object) {
    return {
      success: false,
      reason: game.getMessage('navigation.reasons.station_missing', {}, 'Station does not exist')
    };
  }

  if (object.location !== player.location) {
    return {
      success: false,
      reason: game.getMessage('navigation.reasons.station_not_in_system', {}, 'Station is not in your current system')
    };
  }

  // Check if object is a station
  if (object.type !== 'Space Station') {
    return {
      success: false,
      reason: game.getMessage('navigation.reasons.cannot_dock', {}, 'Cannot dock at this object')
    };
  }

  // Dock at the station
  player.dockedAt = objectId;
  player.landedOn = null; // Clear landed status if previously landed
  player.stats.trades += 1; // Increment trades stat when docking

  // Fully recharge ship energy when docking
  player.shipEnergy = player.shipMaxEnergy;

  // Advance game time by 1 tick
  const time = game.advanceTicks(1, 'dock');

  // The object as the location state describes it, with its buildingSummary for the properties panel.
  const locationState = game.getCurrentLocationState();
  return {
    success: true,
    locationState,
    dockedObject: locationState.objects.find(obj => obj.id === objectId),
    ...timeReport(time)
  };
}

/**
 * Land on a planet or asteroid.
 * @param {Game} game - Active game.
 * @param {number} objectId - ID of the stellar object to land on.
 * @returns {Object} Result of the land operation.
 * @example
 * const result = landOnPlanet(game, 100);
 */
function landOnPlanet(game, objectId) {
  const player = game.getPlayer();
  const object = game.findStellarObject(objectId);
  if (!object) {
    return {
      success: false,
      reason: game.getMessage('navigation.reasons.planet_missing', {}, 'Planet does not exist')
    };
  }

  if (object.location !== player.location) {
    return {
      success: false,
      reason: game.getMessage('navigation.reasons.planet_not_in_system', {}, 'Planet is not in your current system')
    };
  }

  // Check if object is a planet or asteroid
  if (object.type !== 'Planet' && object.type !== 'Asteroid') {
    return {
      success: false,
      reason: game.getMessage('navigation.reasons.cannot_land', {}, 'Can only land on planets or asteroids')
    };
  }

  // Land on the planet
  player.landedOn = objectId;
  player.dockedAt = null; // Clear docked status if previously docked
  player.stats.trades += 1; // Increment trades stat when landing

  // Fully recharge ship energy when landing
  player.shipEnergy = player.shipMaxEnergy;

  // Advance game time by 1 tick
  const time = game.advanceTicks(1, 'land');

  // The object as the location state describes it, with its buildingSummary for the properties panel.
  const locationState = game.getCurrentLocationState();
  return {
    success: true,
    locationState,
    landedObject: locationState.objects.find(obj => obj.id === objectId),
    ...timeReport(time)
  };
}

module.exports = {
  takeOff,
  validateJump,
  jumpToSystem,
  dockAtStation,
  landOnPlanet
};
