/**
 * Shared test fixtures for main-process tests.
 *
 * Builds small games from real classes (`Universe`, `System`, `StellarObject`)
 * rather than plain-object mocks, so tests that save, load or tick exercise the
 * same code paths as the running game. Not a test file itself: Jest only runs
 * `*.test.js`.
 */
const { Universe, System } = require('./universe');
const { StellarObject } = require('./stellarObject');
const { loadContent } = require('./contentCache');
const { Money, REASONS } = require('./economy/money');

const TEST_DATA_DIRECTORY = 'data/default/en-us';

/**
 * Build complete player-creation data, as the player creation form sends it.
 * @param {Object} [overrides] - Fields to replace.
 * @returns {Object} Player data for `game.initializeGame()`.
 * @example
 * game.initializeGame(createTestPlayerData({ name: 'Ada' }));
 */
function createTestPlayerData(overrides = {}) {
  return {
    name: 'TestPlayer',
    pronouns: { subject: 'they', object: 'them', possessive: 'their', reflexive: 'themself' },
    description: 'Test player description',
    corporation: {
      name: 'Test Corp',
      description: 'A test corporation'
    },
    ...overrides
  };
}

/**
 * Build minimal game settings.
 * @param {Object} [overrides] - Settings to replace.
 * @returns {Object} Settings for `new Game()`.
 * @example
 * const settings = createTestSettings({ starting_credits: 5000 });
 */
function createTestSettings(overrides = {}) {
  return {
    initial_ship: 'Cargo Hauler',
    food_per_person: 1,
    starting_credits: 1000,
    data_directory: TEST_DATA_DIRECTORY,
    ...overrides
  };
}

/**
 * Build a three-system universe of real objects:
 * - system 1: an Earth-like planet (the starting system)
 * - system 2: a Trading Post station
 * - system 3: a Farm World, which `initializeGame()` gives to the player's company
 *
 * Systems are joined 1-2 (cost 3) and 2-3 (cost 5).
 * @returns {Universe} Universe ready for `new Game()`.
 * @example
 * const game = new Game(createTestUniverse(), createTestSettings());
 */
function createTestUniverse() {
  const stellarObjectsData = loadContent('stellarObjects', TEST_DATA_DIRECTORY);
  const universe = new Universe();

  const alpha = new System(1, 'Alpha');
  const beta = new System(2, 'Beta');
  const gamma = new System(3, 'Gamma');
  alpha.connections = { 2: 3 };
  beta.connections = { 1: 3, 3: 5 };
  gamma.connections = { 2: 5 };
  universe.systems.push(alpha, beta, gamma);

  universe.stellarObjects.push(
    new StellarObject(1, 'Planet', 'Earth-like', 1, stellarObjectsData.Planet, 'Terra', TEST_DATA_DIRECTORY),
    new StellarObject(2, 'Space Station', 'Trading Post', 2, stellarObjectsData['Space Station'], 'Waypoint', TEST_DATA_DIRECTORY),
    new StellarObject(3, 'Planet', 'Farm World', 3, stellarObjectsData.Planet, 'Harvest', TEST_DATA_DIRECTORY)
  );

  return universe;
}

/**
 * Give a money holder credits the way the game does: by endowing them through `Money`. Pass a game's money
 * to keep that game's audit balanced; with none, a fresh `Money` is used and returned.
 * @param {Object} holder - Player, NPC, company, world or reserve.
 * @param {number} amount - Positive whole credits.
 * @param {Money} [money=new Money()] - Money to endow through, e.g. `game.getMoney()`.
 * @returns {Money} The money used, for chaining transfers in the test.
 * @example
 * giveCredits(company, 5000, game.getMoney());
 */
function giveCredits(holder, amount, money = new Money()) {
  money.endow(holder, amount, REASONS.OPENING_BALANCE);
  return money;
}

/**
 * Build a started game on `createTestUniverse()`: the test player in System 1, their company owning the
 * Farm World (object 3) in System 3.
 * @param {Object} [internalsOverrides={}] - Blocks of game_internals.json to replace, over the shipped file.
 * @returns {Game} The initialized game.
 * @example
 * const game = createTestGame({ calendar: { ticksPerDay: 4, advanceCapDays: 3 } });
 */
function createTestGame(internalsOverrides = {}) {
  // Required here, not at the top: game.js loads stellarObject.js, which this module also loads.
  const { Game } = require('./game');
  const { loadInternals } = require('./internals');
  const internals = { ...loadInternals(), ...internalsOverrides };
  const game = new Game(createTestUniverse(), createTestSettings(), internals);
  game.initializeGame(createTestPlayerData());
  return game;
}

/**
 * A started game with one rival (M4.1), on `createTestUniverse()` plus a Farm World (object 4) in System 2, which the player's
 * company gets or the rival does, and an Earth-like world (object 5) in System 3 for sale.
 * @param {Object} [internalsOverrides={}] - As for `createTestGame()`.
 * @returns {Game} The initialized game.
 * @example
 * const [rival] = getRivalState(createRivalGame()).rivals;
 */
function createRivalGame(internalsOverrides = {}) {
  const { Game } = require('./game');
  const { loadInternals } = require('./internals');
  const planets = loadContent('stellarObjects', TEST_DATA_DIRECTORY).Planet;
  const universe = createTestUniverse();
  universe.stellarObjects.push(
    new StellarObject(4, 'Planet', 'Farm World', 2, planets, 'Orchard', TEST_DATA_DIRECTORY),
    new StellarObject(5, 'Planet', 'Earth-like', 3, planets, 'Haven', TEST_DATA_DIRECTORY)
  );
  const game = new Game(universe, createTestSettings(), { ...loadInternals(), ...internalsOverrides });
  game.initializeGame(createTestPlayerData(), { rivals: 1 });
  return game;
}

/**
 * Put a game's player on a world of `createTestUniverse()`, landed (or docked at a station), in its system.
 * @param {Game} game - A game on the test universe.
 * @param {number} [worldId=3] - Stellar object id; the company's Farm World by default.
 * @returns {Object} The world.
 * @example
 * const world = landPlayerAt(createTestGame());
 */
function landPlayerAt(game, worldId = 3) {
  const world = game.findStellarObject(worldId);
  const player = game.getPlayer();
  player.location = world.location;
  if (world.type === 'Space Station') {
    player.dockedAt = worldId;
    player.landedOn = null;
  } else {
    player.landedOn = worldId;
    player.dockedAt = null;
  }
  return world;
}

/**
 * Land a game's player on a world that is for sale: the Earth-like planet of `createTestUniverse()`, moved to system 2,
 * since System 1 is neutral territory (D-165).
 * @param {Game} game - A game on the test universe.
 * @returns {Object} The world.
 * @example
 * const world = landAtWorldForSale(createTestGame());
 */
function landAtWorldForSale(game) {
  game.findStellarObject(1).location = 2;
  return landPlayerAt(game, 1);
}

/**
 * A small, valid set of goods, buildings and recipes for recipe and catalog tests: wheat and yeast from a
 * Farm, flour from wheat, bread from flour and yeast, on a Factory whose run costs 100 ÷ 15 credits at
 * rating 5 (D-91). Fresh, unfrozen objects each call, so a test may break one part.
 * @returns {{goodsData: Object, buildingsData: Object, recipes: Object}} Content.
 * @example
 * const { goodsData, buildingsData, recipes } = createTestRecipeContent();
 * delete recipes.bread; // bread now has no recipe
 */
function createTestRecipeContent() {
  return {
    goodsData: {
      wheat: { label: 'Wheat', value: 8, type: 'raw', category: 'food' },
      yeast: { label: 'Yeast', value: 20, type: 'raw', category: 'food' },
      flour: { label: 'Flour', type: 'intermediate', category: 'food' },
      bread: { label: 'Bread', type: 'finished', category: 'food' }
    },
    buildingsData: {
      Farm: { products: ['wheat', 'yeast'], farming: 10, operationCosts: { staff: 500, energy: 10, goods: {} } },
      Factory: { manufactorUnits: 5, operationCosts: { staff: 5, energy: 100, goods: {} } }
    },
    recipes: {
      flour: { building: 'Factory', category: 'food', inputs: { wheat: 4 }, outputs: { flour: 4 } },
      bread: { building: 'Factory', category: 'food', inputs: { flour: 10, yeast: 1 }, outputs: { bread: 10 } }
    }
  };
}

/**
 * The context the `worlds` daily step gives a world's day (`runWorldDay()`), for a world in a started game.
 * @param {Object} game - Started game.
 * @param {Object} world - Stellar object.
 * @returns {Object} Day context: `{ money, galaxy, company, goodsData, buildingsData, recipes, internals }`, with
 *   the world's owner as `company` (undefined for an Independent world).
 * @example
 * const summary = runWorldDay(world, createDayContext(game, world));
 */
function createDayContext(game, world) {
  return {
    money: game.getMoney(),
    galaxy: game.getGalaxy(),
    company: game.findCorporation(world.owner),
    goodsData: game.getMarket().getGoodsData(),
    buildingsData: game.getBuildingsData(),
    recipes: game.getRecipes(),
    internals: game.getInternals()
  };
}

/**
 * Set a market's stock of a good to an exact level.
 * @param {Object} world - Stellar object with a market.
 * @param {string} goodName - Good id.
 * @param {number} units - Stock wanted.
 * @returns {void}
 * @example
 * setMarketStock(world, 'bread', 0);
 */
function setMarketStock(world, goodName, units) {
  world.adjustMarketStock(goodName, units - world.getMarketStock(goodName));
}

/**
 * One building's result in a world day summary.
 * @param {Object} summary - From `runWorldDay()`.
 * @param {number} buildingId - Instance id.
 * @returns {Object|undefined} The production entry.
 * @example
 * productionEntry(summary, 1).made; // 60
 */
function productionEntry(summary, buildingId) {
  return summary.production.find((entry) => entry.buildingId === buildingId);
}

module.exports = {
  TEST_DATA_DIRECTORY,
  productionEntry,
  createDayContext,
  setMarketStock,
  giveCredits,
  createTestGame,
  createRivalGame,
  createTestPlayerData,
  createTestRecipeContent,
  createTestSettings,
  createTestUniverse,
  landPlayerAt,
  landAtWorldForSale
};
