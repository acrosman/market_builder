/**
 * Company stock at a world (M2.2, D-95 to D-97, D-101): how much a company can store there, in tons like a ship's
 * hold, and what its stock is worth.
 * Pure functions; the stock itself lives on the company (`Corporation.getStock()`, `addStock()`, ...), and the
 * daily rules that fill and empty it are in `worldDay.js`.
 */
const { galaxyPrice, pricingContext, unitPrice, toWholeCredits } = require('../pricing');
const { goodMass } = require('../goods');
const { runningBuildings } = require('../buildings');

/** Absorbs floating-point noise when comparing tons. */
const TON_EPSILON = 1e-9;

/**
 * Tons a world's buildings can store: the sum of each running building's `storage` (buildings.json, D-101); a mothballed
 * one stores nothing (D-173). Every
 * building on a world works for its owner, so this is the owner's capacity there.
 * @param {Object} world - Stellar object with `buildings`.
 * @param {Object} buildingsData - Building definitions keyed by type.
 * @param {Object[]} [instances] - Buildings to count instead of those running.
 * @returns {number} Tons, 0 or more.
 * @example
 * storageCapacity(farmWorld, buildingsData); // 300 with one Farm (D-97)
 */
function storageCapacity(world, buildingsData, instances = runningBuildings(world)) {
  return instances.reduce((sum, instance) => sum + Math.max(0, buildingsData?.[instance.type]?.storage || 0), 0);
}

/**
 * Tons of goods a company holds at a world.
 * @param {Object} company - Corporation.
 * @param {number|string} worldId - Stellar object id.
 * @param {Object} goodsData - The goods catalog (for masses).
 * @returns {number} Tons.
 * @example
 * stockMass(company, 3, goodsData); // 120
 */
function stockMass(company, worldId, goodsData) {
  return Object.entries(company.getStockAt(worldId))
    .reduce((sum, [goodName, units]) => sum + goodMass(goodsData?.[goodName], units), 0);
}

/**
 * Tons a company can still put into its stock at a world.
 * @param {Object} company - Corporation.
 * @param {Object} world - Stellar object.
 * @param {Object} buildingsData - Building definitions keyed by type.
 * @param {Object} goodsData - The goods catalog (for masses).
 * @returns {number} Tons, 0 or more (0 when the stock is at or over capacity).
 * @example
 * const room = stockRoom(company, world, buildingsData, goodsData);
 */
function stockRoom(company, world, buildingsData, goodsData) {
  const room = storageCapacity(world, buildingsData) - stockMass(company, world.id, goodsData);
  return room > TON_EPSILON ? room : 0;
}

/**
 * Whole units of a good that fit in some tons. A good with no mass always fits.
 * @param {Object} good - Good definition.
 * @param {number} tons - Room in tons.
 * @returns {number} Whole units (Infinity for a good with no mass).
 * @example
 * unitsThatFit(goodsData.jewelry, 1); // 100
 */
function unitsThatFit(good, tons) {
  const unit = goodMass(good, 1);
  if (!(unit > 0)) {
    return Infinity;
  }
  return Math.max(0, Math.floor((tons + TON_EPSILON) / unit));
}

/**
 * What one unit of stock at a world is worth: the price the world's market would pay for it now (the sell side
 * of `unitPrice()`, rounded as a sale is), or the good's galaxy price where the world has no market.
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
    return Math.max(0, Math.floor(galaxyPrice(good) || 0));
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
  stockMass,
  stockRoom,
  unitsThatFit,
  stockUnitValue,
  createStockPricer
};
