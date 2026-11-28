/**
 * Passenger transport: loading passengers from a world's population into the
 * player's cargo, and unloading them at another world. Moved out of `game.js`
 * to keep it under the project's 1000-line threshold; `Game.loadPassengers()`
 * and `Game.unloadPassengers()` delegate here.
 */
const { loadContent } = require('./contentCache');

/**
 * Load passengers from a stellar object.
 * @param {Game} game - Active game.
 * @param {number} stellarObjectId - ID of the stellar object.
 * @param {number} passengerCount - Number of passengers to load.
 * @returns {Object} Result object with success status and message.
 * @example
 * const result = loadPassengers(game, 1, 10);
 */
function loadPassengers(game, stellarObjectId, passengerCount) {
  const stellarObject = game.findStellarObject(stellarObjectId);
  if (!stellarObject) {
    return {
      success: false,
      message: game.getMessage('passengers.stellar_object_missing', {}, 'Stellar object not found')
    };
  }

  const player = game.getPlayer();

  // Check if player is docked or landed at the location
  if (player.dockedAt !== stellarObjectId && player.landedOn !== stellarObjectId) {
    return {
      success: false,
      message: game.getMessage(
        'passengers.not_at_location',
        {},
        'You must be docked or landed at this location'
      )
    };
  }

  // Ensure passengerCount is a positive integer before any arithmetic runs
  const requestedCount = parseInt(passengerCount, 10);
  if (isNaN(requestedCount) || requestedCount <= 0) {
    return {
      success: false,
      message: game.getMessage('passengers.invalid_count', {}, 'Invalid passenger count')
    };
  }

  // Calculate available passengers. A zero or missing population limit (for
  // example an Abandoned Station) makes the percentage NaN, which would slip
  // past every comparison below and drive population negative.
  const population = stellarObject.population;
  if (!population || !(population.limit > 0)) {
    return {
      success: false,
      message: game.getMessage(
        'passengers.population_too_low',
        {},
        'Population is too low. People are not willing to leave.'
      )
    };
  }

  const populationPercent = (population.current / population.limit) * 100;

  if (populationPercent < 25) {
    return {
      success: false,
      message: game.getMessage(
        'passengers.population_too_low',
        {},
        'Population is too low. People are not willing to leave.'
      )
    };
  }

  const willingPercent = ((populationPercent - 25) / 75) * 50;
  const availablePassengers = Math.floor((population.current * willingPercent) / 100);

  if (requestedCount > availablePassengers) {
    return {
      success: false,
      message: game.getMessage(
        'passengers.insufficient_available',
        { availablePassengers },
        `Only ${availablePassengers} passengers available`
      )
    };
  }

  // Check cargo capacity (10 people per ton)
  const cargoNeeded = requestedCount / 10;
  const currentCargo = game.calculateCargoUsed();
  const shipsData = loadContent('ships', game.getDataDirectory());
  const cargoCapacity = shipsData[player.ship].cargoCapacity;

  if (currentCargo + cargoNeeded > cargoCapacity) {
    return {
      success: false,
      message: game.getMessage(
        'passengers.insufficient_cargo_space',
        {
          cargoNeeded: cargoNeeded.toFixed(2),
          availableSpace: (cargoCapacity - currentCargo).toFixed(2)
        },
        `Insufficient cargo space. Need ${cargoNeeded.toFixed(2)} tons, only ${(cargoCapacity - currentCargo).toFixed(2)} available`
      )
    };
  }

  // Execute transaction
  stellarObject.population.current -= requestedCount;
  player.cargo.passengers = (player.cargo.passengers || 0) + requestedCount;

  return {
    success: true,
    message: game.getMessage(
      'passengers.load_success',
      { passengerCount: requestedCount, cargoUsed: cargoNeeded.toFixed(2) },
      `Loaded ${requestedCount} passengers (${cargoNeeded.toFixed(2)} tons)`
    )
  };
}

/**
 * Unload passengers at a stellar object.
 * @param {Game} game - Active game.
 * @param {number} stellarObjectId - ID of the stellar object.
 * @param {number} passengerCount - Number of passengers to unload.
 * @returns {Object} Result object with success status and message.
 * @example
 * const result = unloadPassengers(game, 1, 10);
 */
function unloadPassengers(game, stellarObjectId, passengerCount) {
  // Ensure passengerCount is a valid integer
  const requestedCount = parseInt(passengerCount, 10);
  const player = game.getPlayer();

  // Check if player is landed or docked at the location
  if (player.dockedAt !== stellarObjectId && player.landedOn !== stellarObjectId) {
    return {
      success: false,
      message: game.getMessage(
        'passengers.not_at_location',
        {},
        'You must be docked or landed at this location'
      )
    };
  }

  // Find the stellar object
  const stellarObject = game.findStellarObject(stellarObjectId);
  if (!stellarObject) {
    return {
      success: false,
      message: game.getMessage('passengers.stellar_object_missing', {}, 'Stellar object not found')
    };
  }

  // Check if player has passengers
  const currentPassengers = player.cargo.passengers || 0;
  if (currentPassengers === 0) {
    return {
      success: false,
      message: game.getMessage('passengers.none_in_cargo', {}, 'No passengers in cargo')
    };
  }

  if (isNaN(requestedCount) || requestedCount <= 0) {
    return {
      success: false,
      message: game.getMessage('passengers.invalid_count', {}, 'Invalid passenger count')
    };
  }

  if (requestedCount > currentPassengers) {
    return {
      success: false,
      message: game.getMessage(
        'passengers.insufficient_on_board',
        { currentPassengers },
        `You only have ${currentPassengers} passengers on board`
      )
    };
  }

  // Check population limit
  if (stellarObject.population.current + requestedCount > stellarObject.population.limit) {
    const availableSpace = stellarObject.population.limit - stellarObject.population.current;
    return {
      success: false,
      message: game.getMessage(
        'passengers.capacity_exceeded',
        { availableSpace },
        `Location can only accept ${availableSpace} more passengers`
      )
    };
  }

  // Execute transaction
  stellarObject.population.current += requestedCount;
  player.cargo.passengers -= requestedCount;

  // Remove passengers from cargo if count reaches 0
  if (player.cargo.passengers === 0) {
    delete player.cargo.passengers;
  }

  const cargoFreed = (requestedCount / 10).toFixed(2);
  return {
    success: true,
    message: game.getMessage(
      'passengers.unload_success',
      { passengerCount: requestedCount, cargoFreed },
      `Unloaded ${requestedCount} passengers (freed ${cargoFreed} tons)`
    )
  };
}

module.exports = {
  loadPassengers,
  unloadPassengers
};
