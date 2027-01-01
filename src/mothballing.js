/**
 * Mothballing (M3.3, D-171 to D-174): the player switches a finished building off, and back on later, both free and from
 * the next daily cycle. A mothballed building makes, uses and costs nothing, stores nothing, and a Factory loses a day of
 * experience for each day off. It keeps its slot and its book value. The daily rules are in `src/economy/worldDay.js`;
 * here are the player's two requests, which need the ship at the world (D-171).
 */
const { controlledLocalWorld, findControllingCorporation } = require('./construction');
const { runningBuildings } = require('./buildings');
const { storageCapacity, stockMass } = require('./economy/companyStock');
const { factoryInputGoods } = require('./economy/factories');
const { experienceDays } = require('./economy/factoryExperience');
const { estimateMothball } = require('./economy/estimates');
const { goodMass } = require('./goods');

/**
 * Tons of a company's stock on a world that the next day's sale offers to the market: goods neither held nor used by a
 * running Factory there, and anything over the storage of the running buildings (`sellStock()`, src/economy/worldDay.js).
 * @param {Object} game - The game.
 * @param {Object} company - The world's company.
 * @param {number} worldId - The world.
 * @param {Object[]} instances - The world's buildings, as they would be.
 * @returns {number} Tons, 0 or more.
 * @example
 * tonsToSell(game, company, 3, homeWorld.buildings.list()); // 0
 */
function tonsToSell(game, company, worldId, instances) {
  const goodsData = game.getMarket().getGoodsData();
  const view = { buildings: { list: () => instances } };
  const kept = factoryInputGoods(view, game.getRecipes());
  const unkept = Object.entries(company.getStockAt(worldId))
    .filter(([goodName]) => !company.isHeld(worldId, goodName) && !kept.has(goodName))
    .reduce((sum, [goodName, units]) => sum + goodMass(goodsData[goodName], units), 0);
  const capacity = storageCapacity(view, game.getBuildingsData(), runningBuildings(view));
  return Math.max(unkept, stockMass(company, worldId, goodsData) - capacity);
}

/**
 * Find the building a request names, at the world the player's ship is at.
 * @param {Object} game - The game.
 * @param {{buildingId: number, mothballed: boolean}} request - The request.
 * @returns {{world: Object, instance: Object}|{failure: {success: false, reason: string}}} The building, or why not.
 * @example
 * const { world, instance, failure } = findBuilding(game, { buildingId: 1, mothballed: true });
 */
function findBuilding(game, { buildingId, mothballed }) {
  const { world, failure } = controlledLocalWorld(game, {
    notLocal: 'construction.reasons.mothball_not_docked_or_landed',
    notControlled: 'construction.reasons.not_controlled'
  });
  if (failure) {
    return { failure };
  }
  const instance = world.buildings.get(buildingId);
  if (!instance || typeof mothballed !== 'boolean') {
    return { failure: { success: false,
      reason: game.getMessage('construction.reasons.product_not_built', {}, 'There is no such building here to change') } };
  }
  return { world, instance };
}

/**
 * What mothballing or reopening a building would do, for the player to confirm. Changes nothing.
 * @param {Object} game - The game.
 * @param {{buildingId: number, mothballed: boolean}} [request={}] - The building, and true to mothball or false to reopen.
 * @returns {{success: true, perDay: number, sellsTons: number, losesExperience: boolean}|{success: false, reason: string}}
 *   The change in the world's net a day once its market settles, the tons of stored goods that would go up for sale
 *   because of it (0 when it adds none), and whether a Factory's experience would start to fade.
 * @example
 * previewMothballAtCurrentObject(game, { buildingId: 1, mothballed: true });
 * // { success: true, perDay: 35, sellsTons: 0, losesExperience: false }
 */
function previewMothballAtCurrentObject(game, request = {}) {
  const { world, instance, failure } = findBuilding(game, request);
  if (failure) {
    return failure;
  }
  const { buildingId, mothballed } = request;
  const company = findControllingCorporation(world, game.getPlayer(), game.getCorporations());
  const now = world.buildings.list();
  const after = now.map(entry => (entry.id === buildingId ? { ...entry, mothballed } : entry));
  const sells = world.marketState ? tonsToSell(game, company, world.id, after) : 0;
  const sellsAnyway = world.marketState ? tonsToSell(game, company, world.id, now) : 0;
  return {
    success: true,
    perDay: estimateMothball(game, world, company, buildingId, mothballed),
    sellsTons: sells > sellsAnyway + 1e-9 ? Math.ceil(sells - 1e-9) : 0,
    losesExperience: mothballed && experienceDays(instance) > 0
  };
}

/**
 * Mothball or reopen a building at the world the player's ship is at, from the next daily cycle (D-172).
 * @param {Object} game - The game.
 * @param {{buildingId: number, mothballed: boolean}} [request={}] - The building, and true to mothball or false to reopen.
 * @returns {{success: true, message: string, buildingId: number, mothballed: boolean}|{success: false, reason: string}}
 *   Result, with localized text.
 * @example
 * setMothballedAtCurrentObject(game, { buildingId: 1, mothballed: true }).message;
 * // 'Farm at Vivant will be mothballed from tomorrow.'
 */
function setMothballedAtCurrentObject(game, request = {}) {
  const { world, instance, failure } = findBuilding(game, request);
  if (failure) {
    return failure;
  }
  const { buildingId, mothballed } = request;
  world.buildings.setMothballed(buildingId, mothballed);
  const buildingType = game.getBuildingsData()[instance.type]?.label || instance.type;
  return {
    success: true,
    buildingId,
    mothballed,
    message: game.getMessage(mothballed ? 'construction.mothballed' : 'construction.reopened',
      { buildingType, objectName: world.name },
      `${buildingType} at ${world.name} will ${mothballed ? 'be mothballed' : 'run again'} from tomorrow`)
  };
}

module.exports = {
  previewMothballAtCurrentObject,
  setMothballedAtCurrentObject
};
