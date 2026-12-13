/**
 * Production buildings: what they make, how much a day, and what they cost to run (D-50).
 *
 * A building that produces lists its possible products in buildings.json `products` (a Farm: wheat, yeast,
 * cotton or wood; a Ranch: livestock; a Mine: metalOre, silica or rareEarths; a Well: water, crudeOil or
 * naturalGas) and is set to one of them. Each day it makes its rate (`farming`
 * plus `mining`) × the world's productivity rating in the product's category ÷ 10 × `unitsPerRatePoint`.
 * Pure functions: callers pass the content and the internals. `worldDay.js` applies them.
 */

/** Used when `game_internals.json` has no `production` block. Keep in step with that file. */
const DEFAULT_PRODUCTION_TUNING = Object.freeze({
  unitsPerRatePoint: 6,
  wagePerStaff: 0.05,
  energyUnitCost: 1
});

/** Highest productivity rating a world has in any category; output is scaled by rating ÷ this. */
const MAX_PRODUCTIVITY_RATING = 10;

/**
 * Read the production tuning block, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{unitsPerRatePoint: number, wagePerStaff: number, energyUnitCost: number}} Production tuning.
 * @example
 * const { unitsPerRatePoint } = getProductionTuning(game.getInternals()); // 6
 */
function getProductionTuning(internals = {}) {
  const block = internals?.production || {};
  const nonNegative = (value, fallback) => (Number.isFinite(value) && value >= 0 ? value : fallback);
  return {
    unitsPerRatePoint: Number.isFinite(block.unitsPerRatePoint) && block.unitsPerRatePoint > 0
      ? block.unitsPerRatePoint
      : DEFAULT_PRODUCTION_TUNING.unitsPerRatePoint,
    wagePerStaff: nonNegative(block.wagePerStaff, DEFAULT_PRODUCTION_TUNING.wagePerStaff),
    energyUnitCost: nonNegative(block.energyUnitCost, DEFAULT_PRODUCTION_TUNING.energyUnitCost)
  };
}

/**
 * The products a building may be set to, from buildings.json `products`.
 * @param {Object} buildingData - Building definition.
 * @returns {string[]} Good ids, empty for a building that makes nothing.
 * @example
 * buildingProducts(buildingsData.Farm); // ['wheat', 'yeast', 'cotton', 'wood']
 */
function buildingProducts(buildingData) {
  return Array.isArray(buildingData?.products)
    ? buildingData.products.filter((product) => typeof product === 'string')
    : [];
}

/**
 * A building's production rate, before the world's productivity: `farming` plus `mining`.
 * @param {Object} buildingData - Building definition.
 * @returns {number} Rate, 0 for a building that makes nothing.
 * @example
 * productionRate(buildingsData.Farm); // 10
 */
function productionRate(buildingData) {
  const rate = (Number(buildingData?.farming) || 0) + (Number(buildingData?.mining) || 0);
  return Math.max(0, rate);
}

/**
 * Whether a building produces anything: it has products and a rate.
 * @param {Object} buildingData - Building definition.
 * @returns {boolean} True for Farms and Mines.
 * @example
 * isProducer(buildingsData.Mine); // true
 */
function isProducer(buildingData) {
  return buildingProducts(buildingData).length > 0 && productionRate(buildingData) > 0;
}

/**
 * The product a building makes: the one it was set to if that is still allowed, otherwise its first product
 * (a building whose product is missing or no longer allowed).
 * @param {Object} buildingData - Building definition.
 * @param {string} [chosen] - The product the building was set to.
 * @returns {string|null} Good id, or null for a building that makes nothing.
 * @example
 * resolveProduct(buildingsData.Farm, 'cotton'); // 'cotton'
 * resolveProduct(buildingsData.Farm); // 'wheat'
 */
function resolveProduct(buildingData, chosen) {
  const products = buildingProducts(buildingData);
  if (products.length === 0) return null;
  return products.includes(chosen) ? chosen : products[0];
}

/**
 * Units one building makes in a day, unrounded.
 * @param {Object} world - Stellar object with `productivityModifiers`.
 * @param {Object} buildingData - Building definition.
 * @param {string} product - Good id it makes.
 * @param {Object} goodsData - Parsed goods.json.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Units a day, 0 when the world has no rating in the product's category.
 * @example
 * dailyOutput(farmWorld, buildingsData.Farm, 'wheat', goodsData, internals); // 60
 */
function dailyOutput(world, buildingData, product, goodsData, internals = {}) {
  const good = goodsData?.[product];
  if (!good) return 0;
  const rating = Number(world?.productivityModifiers?.[good.category]) || 0;
  const { unitsPerRatePoint } = getProductionTuning(internals);
  return productionRate(buildingData) * (Math.max(0, rating) / MAX_PRODUCTIVITY_RATING) * unitsPerRatePoint;
}

/**
 * A building's daily wages and energy, in whole credits (rounded).
 * @param {Object} buildingData - Building definition with `operationCosts`.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Credits a day.
 * @example
 * dailyUpkeepCredits(buildingsData.Farm, internals); // 35 (500 staff × 0.05 + 10 energy × 1)
 */
function dailyUpkeepCredits(buildingData, internals = {}) {
  const { wagePerStaff, energyUnitCost } = getProductionTuning(internals);
  const costs = buildingData?.operationCosts || {};
  const staff = Math.max(0, Number(costs.staff) || 0);
  const energy = Math.max(0, Number(costs.energy) || 0);
  return Math.round((staff * wagePerStaff) + (energy * energyUnitCost));
}

/**
 * Goods a building uses up each day, from `operationCosts.goods` (may be fractional).
 * @param {Object} buildingData - Building definition.
 * @returns {Object<string, number>} Units a day, by good id.
 * @example
 * dailyUpkeepGoods(buildingsData.Farm); // { chemicals: 0.5 }
 */
function dailyUpkeepGoods(buildingData) {
  const goods = {};
  for (const [goodName, amount] of Object.entries(buildingData?.operationCosts?.goods || {})) {
    if (Number.isFinite(amount) && amount > 0) {
      goods[goodName] = amount;
    }
  }
  return goods;
}

module.exports = {
  DEFAULT_PRODUCTION_TUNING,
  getProductionTuning,
  buildingProducts,
  productionRate,
  isProducer,
  resolveProduct,
  dailyOutput,
  dailyUpkeepCredits,
  dailyUpkeepGoods
};
