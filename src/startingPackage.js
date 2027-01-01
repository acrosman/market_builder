/**
 * What a new company starts with: cash, and a home Farm World outside the player's starting system with its
 * starting buildings already built. The player begins in System 1 and travels to the home world (D-32 in the
 * project's decision log: the game opens on an inheritance, not on the company's doorstep).
 *
 * Tuning is the `start` block of `data/game_internals.json`; see docs/TUNING.md.
 */
const { createLogger } = require('./logger');
const { REASONS } = require('./economy/money');
const { grantBuilding } = require('./construction');
const { transferWorld, isForSale } = require('./ownership');

const logger = createLogger('StartingPackage');

/**
 * Defaults used when `data/game_internals.json` has no valid `start` value.
 * @type {Readonly<{companyCash: number, homeWorldBuildings: ReadonlyArray<string>}>}
 */
const DEFAULT_START_TUNING = Object.freeze({
  companyCash: 10000,
  homeWorldBuildings: Object.freeze(['Farm'])
});

/**
 * Class of world a company is handed as its home. `createUniverse()` guarantees one outside System 1.
 * @type {string}
 */
const HOME_WORLD_CLASS = 'Farm World';

/**
 * Read the start tuning block, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{companyCash: number, homeWorldBuildings: string[]}} Start tuning.
 * @example
 * const { companyCash } = getStartTuning(game.getInternals());
 */
function getStartTuning(internals = {}) {
  const block = internals?.start || {};
  const companyCash = Number.isInteger(block.companyCash) && block.companyCash >= 0
    ? block.companyCash
    : DEFAULT_START_TUNING.companyCash;
  const homeWorldBuildings = Array.isArray(block.homeWorldBuildings) &&
    block.homeWorldBuildings.every(type => typeof type === 'string')
    ? [...block.homeWorldBuildings]
    : [...DEFAULT_START_TUNING.homeWorldBuildings];
  return { companyCash, homeWorldBuildings };
}

/**
 * Find an unowned world to hand a company as its home: a Farm World with a market and room to build,
 * outside the starting system. Worlds without a market are never handed out.
 * @param {Object} universe - Universe with `stellarObjects`.
 * @param {number} [startingSystemId=1] - System the player starts in; the home world is elsewhere.
 * @returns {Object|null} The stellar object, or null when the galaxy has none.
 * @example
 * const homeWorld = findHomeWorld(game.getUniverse());
 */
function findHomeWorld(universe, startingSystemId = 1) {
  return universe.stellarObjects.find(obj =>
    obj.className === HOME_WORLD_CLASS &&
    obj.location !== startingSystemId &&
    isForSale(obj) &&
    obj.capabilities?.market === true &&
    obj.capabilities?.buildings === true &&
    obj.buildingLimit > 0
  ) || null;
}

/**
 * Give a new company its starting package: the starting cash, a home world, and that world's starting
 * buildings. The home world's system is marked explored so the player can find it on the map.
 * @param {Object} game - The game being set up; its universe ownership must already be initialized.
 * @param {Object} corporation - The new company.
 * @param {Object} [options={}] - For rivals, which start the same way (M4.1, D-184).
 * @param {number} [options.cash] - Company cash instead of the tuning's.
 * @param {boolean} [options.explore=true] - Whether the home system is marked explored for the player.
 * @returns {{homeWorld: Object|null, buildings: string[], companyCash: number}} What was handed out. When
 *   the galaxy has no suitable world, `homeWorld` is null and only the cash is given.
 * @example
 * const { homeWorld } = applyStartingPackage(game, playerCorporation);
 */
function applyStartingPackage(game, corporation, { cash, explore = true } = {}) {
  const tuning = getStartTuning(game.getInternals());
  const companyCash = cash ?? tuning.companyCash;
  const { homeWorldBuildings } = tuning;
  if (companyCash > 0) {
    game.getMoney().endow(corporation, companyCash, REASONS.OPENING_BALANCE);
  }

  const startingSystemId = game.getPlayer()?.location ?? 1;
  const homeWorld = findHomeWorld(game.getUniverse(), startingSystemId);
  if (!homeWorld) {
    logger.warn(`No ${HOME_WORLD_CLASS} with a market outside system ${startingSystemId}; ${corporation.name} starts without a world`);
    return { homeWorld: null, buildings: [], companyCash };
  }

  transferWorld(game, homeWorld, corporation);
  corporation.setHomeWorldId(homeWorld.id);

  const buildingsData = game.getBuildingsData();
  const buildings = homeWorldBuildings.filter(type => {
    const granted = grantBuilding(homeWorld, type, buildingsData, game.getRecipes());
    if (!granted) {
      logger.warn(`Starting building ${type} could not be placed on ${homeWorld.name}`);
    }
    return granted;
  });

  if (explore) game.addExploredSystem(homeWorld.location);
  return { homeWorld, buildings, companyCash };
}

module.exports = {
  DEFAULT_START_TUNING,
  HOME_WORLD_CLASS,
  getStartTuning,
  findHomeWorld,
  applyStartingPackage
};
