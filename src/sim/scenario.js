/**
 * Scenarios for the balance harness: a started game built with no interface, the way a new game is built
 * from the setup screens, plus tuning overrides and buildings placed before day 1.
 *
 * Galaxies:
 * - `default`: generated from the `galaxy` block of `game_internals.json` (the New Universe form's defaults)
 * - `small`: the three-world test universe (`createTestUniverse()`), the case where fixed growth inflated
 * - `{ systemCount, connectionCount, stellarObjectCount }`: generated with those counts, normalized as the
 *   form's input is
 */

const { Game } = require('../game');
const { createUniverse } = require('../universe');
const { getGalaxyTuning, normalizeGalaxyParams } = require('../galaxy');
const { loadInternals } = require('../internals');
const { loadContent } = require('../contentCache');
const { constructBuilding, getBuildOptions } = require('../construction');
const { createConstructionPayment } = require('../economy/companyFinance');
const { createTestUniverse } = require('../testFixtures');

const SETTINGS_DIRECTORY = 'data/default/en-us';

/** The player and company every harness game starts with. */
const SIM_PLAYER = Object.freeze({
  name: 'Harness',
  pronouns: { subject: 'they', object: 'them', possessive: 'their', reflexive: 'themself' },
  description: 'Balance harness player',
  corporation: { name: 'Harness Holdings', description: 'Balance harness company' }
});

/**
 * Copy the shipped internals and set values in it by dotted path. Paths must name an existing block; a key
 * may be new within it.
 * @param {Object} internals - Parsed `game_internals.json` (may be frozen; it isn't changed).
 * @param {Object<string, *>} [overrides={}] - Values by path, e.g. `{ 'moneyGrowth.salesShare': 0.1 }`.
 * @returns {Object} A changed copy.
 * @throws {Error} When a path's block doesn't exist.
 * @example
 * applyOverrides(loadInternals(), { 'drift.rate': 0.1 }).drift.rate; // 0.1
 */
function applyOverrides(internals, overrides = {}) {
  const copy = structuredClone(internals);
  for (const [dottedPath, value] of Object.entries(overrides)) {
    const keys = dottedPath.split('.');
    const last = keys.pop();
    let target = copy;
    for (const key of keys) {
      if (typeof target?.[key] !== 'object' || target[key] === null) {
        throw new Error(`Unknown tuning block in override: ${dottedPath}`);
      }
      target = target[key];
    }
    if (keys.length === 0 || last === '') {
      throw new Error(`An override names a key inside a block: ${dottedPath}`);
    }
    target[last] = value;
  }
  return copy;
}

/**
 * Build the scenario's universe.
 * @param {string|Object} galaxy - `default`, `small`, or counts.
 * @param {Object} internals - Tuning in effect.
 * @param {Object} settings - Parsed `game_settings.json`.
 * @returns {Universe} A new universe.
 * @throws {Error} For an unknown galaxy name.
 * @example
 * const universe = buildUniverse('default', internals, settings);
 */
function buildUniverse(galaxy, internals, settings) {
  if (galaxy === 'small') {
    return createTestUniverse();
  }
  if (galaxy !== 'default' && (typeof galaxy !== 'object' || galaxy === null)) {
    throw new Error(`Unknown galaxy: ${galaxy}`);
  }
  const tuning = getGalaxyTuning(internals);
  const required = settings.starting_system?.required_objects;
  const counts = normalizeGalaxyParams(galaxy === 'default' ? {} : galaxy, tuning,
    Array.isArray(required) ? required.length : 0);
  return createUniverse(counts.systemCount, counts.connectionCount, counts.stellarObjectCount, tuning.typeWeights);
}

/**
 * What a building would cost to build on a world now: its build credits plus its build-cost goods at today's
 * prices. Used for the starting buildings, which were granted free.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @param {string} type - Building type.
 * @returns {number|null} Credits, or null when the world doesn't support the type.
 * @example
 * estimateBuildCost(game, homeWorld, 'Farm'); // 1210
 */
function estimateBuildCost(game, world, type) {
  const option = getBuildOptions(world, game.getBuildingsData(), game.getMarket().getGoodsData(),
    game.getInternals()).find((candidate) => candidate.type === type);
  if (!option) return null;
  return Number(option.buildCost?.credits || 0) + Number(option.goodsTotal || 0);
}

/**
 * Build a scenario's buildings on the company's home world before day 1, paid by the company as the player
 * would pay (topped up from the player's credits).
 * @param {Object} game - Started game.
 * @param {Object} company - The player's company.
 * @param {Object} world - Its home world.
 * @param {{type: string, product?: string}[]} builds - Buildings, in order.
 * @returns {{worldId: number, buildingId: number, type: string, product: string|null, cost: number}[]} What
 *   was queued, with what each cost.
 * @throws {Error} When a building can't be built, with the game's reason.
 * @example
 * placeBuilds(game, company, homeWorld, [{ type: 'Farm', product: 'cotton' }]);
 */
function placeBuilds(game, company, world, builds) {
  const payment = createConstructionPayment({
    money: game.getMoney(),
    company,
    player: game.getPlayer(),
    galaxy: game.getGalaxy(),
    getMessage: (key, vars, fallback) => game.getMessage(key, vars, fallback)
  });
  const pricing = { goodsData: game.getMarket().getGoodsData(), internals: game.getInternals() };
  return builds.map(({ type, product }) => {
    const result = constructBuilding(world, type, game.getBuildingsData(), payment, pricing, { product });
    if (!result.success) {
      throw new Error(`Can't build ${type}${product ? ` (${product})` : ''}: ${result.reason}`);
    }
    return { worldId: world.id, buildingId: result.buildingId, type, product: result.product, cost: result.totalCost };
  });
}

/**
 * Build a scenario: a started game, its company and home world, the starting buildings with an estimated
 * cost, and any extra buildings queued. Call inside `withRandom()` for a repeatable game.
 * @param {Object} [options={}] - Scenario.
 * @param {string|Object} [options.galaxy='default'] - `default`, `small`, or counts.
 * @param {Object<string, *>} [options.overrides={}] - Tuning by dotted path (see `applyOverrides()`).
 * @param {{type: string, product?: string}[]} [options.builds=[]] - Buildings to queue on the home world.
 * @returns {{game: Game, company: Object, homeWorld: Object, buildings: Object[]}} The scenario, where
 *   `buildings` lists every building's `{ worldId, buildingId, type, product, cost, granted }`.
 * @example
 * const { game, homeWorld } = createScenario({ galaxy: 'small', builds: [{ type: 'Farm', product: 'cotton' }] });
 */
function createScenario({ galaxy = 'default', overrides = {}, builds = [] } = {}) {
  const internals = applyOverrides(loadInternals(), overrides);
  const settings = loadContent('game_settings', SETTINGS_DIRECTORY);
  const universe = buildUniverse(galaxy, internals, settings);
  const game = new Game(universe, structuredClone(settings), internals);
  game.initializeGame(structuredClone(SIM_PLAYER));

  const company = game.getPlayer().corporation;
  const homeWorld = game.findStellarObject(company.getHomeWorldId());
  const granted = homeWorld.buildings.list().map((instance) => ({
    worldId: homeWorld.id,
    buildingId: instance.id,
    type: instance.type,
    product: instance.product ?? null,
    cost: estimateBuildCost(game, homeWorld, instance.type),
    granted: true
  }));
  const placed = placeBuilds(game, company, homeWorld, builds).map((entry) => ({ ...entry, granted: false }));
  return { game, company, homeWorld, buildings: [...granted, ...placed] };
}

module.exports = {
  SIM_PLAYER,
  applyOverrides,
  buildUniverse,
  estimateBuildCost,
  placeBuilds,
  createScenario
};
