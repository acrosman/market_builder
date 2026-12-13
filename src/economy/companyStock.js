/**
 * Company stock at a world (M2.2, D-95 to D-97): how much a company can store there, and what its stock is worth.
 * Pure functions; the stock itself lives on the company (`Corporation.getStock()`, `addStock()`, ...), and the
 * daily rules that fill and empty it are in `worldDay.js`.
 */
const { pricingContext, unitPrice, toWholeCredits } = require('../pricing');

/**
 * Units a world's buildings can store: the sum of each finished building's `storage` (buildings.json). Every
 * building on a world works for its owner, so this is the owner's capacity there. Storage counts units of any
 * good alike.
 * @param {Object} world - Stellar object with `buildings`.
 * @param {Object} buildingsData - Building definitions keyed by type.
 * @returns {number} Whole units, 0 or more.
 * @example
 * storageCapacity(farmWorld, buildingsData); // 300 with one Farm (D-97)
 */
function storageCapacity(world, buildingsData) {
  const instances = typeof world?.buildings?.list === 'function' ? world.buildings.list() : [];
  return instances.reduce((sum, instance) => sum + Math.max(0, Math.floor(buildingsData?.[instance.type]?.storage || 0)), 0);
}

/**
 * Units a company can still put into its stock at a world.
 * @param {Object} company - Corporation.
 * @param {Object} world - Stellar object.
 * @param {Object} buildingsData - Building definitions keyed by type.
 * @returns {number} Whole units, 0 or more (0 when the stock is at or over capacity).
 * @example
 * const room = stockRoom(company, world, buildingsData);
 */
function stockRoom(company, world, buildingsData) {
  return Math.max(0, storageCapacity(world, buildingsData) - company.getStockTotal(world.id));
}

/**
 * What one unit of stock at a world is worth: the price the world's market would pay for it now (the sell side
 * of `unitPrice()`, rounded as a sale is), or the good's value where the world has no market.
 * @param {Object} world - Stellar object.
 * @param {string} goodName - Good id.
 * @param {Object} goodsData - The goods catalog.
 * @param {Object} [internals={}] - Parsed game_internals.json.
 * @returns {number} Whole credits, 0 for an unknown good.
 * @example
 * stockUnitValue(farmWorld, 'wheat', goodsData, internals); // 3
 */
function stockUnitValue(world, goodName, goodsData, internals = {}) {
  const good = goodsData?.[goodName];
  if (!good) {
    return 0;
  }
  const ctx = world?.marketState ? pricingContext(world, goodName, goodsData, internals) : null;
  if (!ctx) {
    return Math.max(0, Math.floor(good.value || 0));
  }
  return toWholeCredits(unitPrice(world.getMarketStock(goodName), ctx, 'sell'), 'sell');
}

/**
 * A pricer for `Corporation.calculateTotalValue()`: values each unit of stock with `stockUnitValue()` at the
 * world it is held at.
 * @param {Object} universe - Universe holding the stellar objects.
 * @param {Object} goodsData - The goods catalog.
 * @param {Object} [internals={}] - Parsed game_internals.json.
 * @returns {Function} `(worldId, goodName) => credits per unit`.
 * @example
 * company.calculateTotalValue(universe, {}, createStockPricer(universe, goodsData, internals));
 */
function createStockPricer(universe, goodsData, internals = {}) {
  const worlds = new Map((universe?.stellarObjects || []).map(world => [Number(world.id), world]));
  return (worldId, goodName) => {
    const world = worlds.get(Number(worldId));
    return world ? stockUnitValue(world, goodName, goodsData, internals) : 0;
  };
}

module.exports = {
  storageCapacity,
  stockRoom,
  stockUnitValue,
  createStockPricer
};
