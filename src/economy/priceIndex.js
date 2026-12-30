/**
 * The galaxy price index (M2.5, D-62, D-152, D-155): what each good is worth across the galaxy, day by day.
 *
 * A good's galaxy price is its catalog value × its level, 1 to begin with. Companies making more of it than their
 * factories use push the level down, everywhere; using more than they make pushes it up. Both are measured against the
 * galaxy's off-map industry, so a single Factory nudges a price and a crowd of them moves it:
 *
 *   target = ((offMap + used) ÷ (offMap + made)) ^ strength, kept within min and max
 *
 * and each day the level closes `adjustRate` of its gap to that target. Goods a company's buildings pass to each other
 * count as both made and used, so they cancel out. People's buying sets the size of the off-map industry (it is part of
 * every market's ideal stock) and doesn't move the level (D-152). No random movement (D-153).
 *
 * `applyTo()` gives the goods catalog with each good's `price`; `src/pricing.js` starts every price from it, while
 * `value` stays the fixed anchor that building costs on the books and recipes use. No money moves here.
 */
const { marketIdealStock } = require('../pricing');
const { toPlainData, restoreFields } = require('../serialization');

/** Used when `game_internals.json` has no valid `priceIndex` value. Keep in step with that file. */
const DEFAULT_PRICE_INDEX_TUNING = Object.freeze({
  strength: 2,
  adjustRate: 0.1,
  min: 0.5,
  max: 2,
  offMapStockDays: 10,
  minMarkets: 40
});

/** Days of levels kept for each good, for the trend chart. */
const HISTORY_DAYS = 30;

/**
 * Read the price index tuning block, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{strength: number, adjustRate: number, min: number, max: number, offMapStockDays: number,
 *   minMarkets: number}} Price index tuning.
 * @example
 * getPriceIndexTuning(game.getInternals()).strength; // 2
 */
function getPriceIndexTuning(internals = {}) {
  const block = internals?.priceIndex || {};
  const pick = (key, valid) => (Number.isFinite(block[key]) && valid(block[key]) ? block[key] : DEFAULT_PRICE_INDEX_TUNING[key]);
  return {
    strength: pick('strength', value => value >= 0),
    adjustRate: pick('adjustRate', value => value > 0 && value <= 1),
    min: pick('min', value => value > 0 && value <= 1),
    max: pick('max', value => value >= 1),
    offMapStockDays: pick('offMapStockDays', value => value > 0),
    minMarkets: pick('minMarkets', value => value >= 0)
  };
}

/**
 * Raise off-map industry's inputs to what its own output needs, or a galaxy that bakes 1,600 bread a day would make 500
 * flour, and one bakery's flour would look like a shortage. Recipes are taken from the last stage back, so each input's
 * figure is complete before the recipes that make it are read; recipes for the same good share its output evenly.
 * @param {Object<string, number>} supply - Units a day by good id.
 * @param {Object} goodsData - The goods catalog.
 * @param {Object} recipes - recipes.json.
 * @returns {Object<string, number>} A copy, each good at least what the recipes using it need.
 * @example
 * coverInputs({ bread: 1660, flour: 500 }, goodsData, recipes).flour; // 1,660
 */
function coverInputs(supply, goodsData, recipes) {
  const covered = { ...supply };
  const need = {};
  const stageOf = recipe => Math.max(...Object.keys(recipe.outputs).map(goodName => goodsData[goodName].stage));
  const makers = goodName => goodsData[goodName].madeBy.filter(maker => maker.recipe !== null).length;
  for (const recipe of Object.values(recipes).sort((a, b) => stageOf(b) - stageOf(a))) {
    const runs = Math.max(...Object.entries(recipe.outputs)
      .map(([goodName, perRun]) => covered[goodName] / perRun / makers(goodName)));
    for (const [goodName, perRun] of Object.entries(recipe.inputs)) {
      need[goodName] = (need[goodName] || 0) + (runs * perRun);
      covered[goodName] = Math.max(supply[goodName], need[goodName]);
    }
  }
  return covered;
}

/**
 * Units of each good the industry outside the simulation makes, and uses, in a day: the markets' ideal stock, leaving out
 * what company factories add to it, ÷ `offMapStockDays`, and at least the inputs that output needs (`coverInputs()`). A
 * galaxy with fewer than `minMarkets` markets counts as if it had that many like its own, or one Factory would swing its
 * prices from bound to bound.
 * @param {Object[]} worlds - Every stellar object.
 * @param {Object} goodsData - The goods catalog.
 * @param {Object} recipes - recipes.json.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {Object<string, number>} Units a day by good id, empty in a galaxy with no markets.
 * @example
 * offMapSupply(universe.stellarObjects, goodsData, recipes, internals).bread; // about 1,660 in a default galaxy
 */
function offMapSupply(worlds, goodsData, recipes, internals = {}) {
  const { offMapStockDays, minMarkets } = getPriceIndexTuning(internals);
  const markets = (worlds || []).filter(world => world.marketState);
  if (markets.length === 0) return {};
  const scale = Math.max(1, minMarkets / markets.length) / offMapStockDays;
  const supply = Object.fromEntries(Object.keys(goodsData).map(goodName => [goodName, scale * markets.reduce((sum, world) =>
    sum + marketIdealStock(world, goodName, goodsData, internals, { factories: false }), 0)]));
  return coverInputs(supply, goodsData, recipes);
}

/**
 * What one world's buildings made and its factories used in a day, from its summary.
 * @param {Object} summary - From `runWorldDay()`.
 * @returns {{made: Object<string, number>, used: Object<string, number>}} Units by good id.
 * @example
 * worldFlows(summary); // { made: { wheat: 60, flour: 24 }, used: { wheat: 24 } }
 */
function worldFlows(summary) {
  const flows = { made: {}, used: {} };
  const count = (totals, goodName, units) => {
    if (units > 0) totals[goodName] = (totals[goodName] || 0) + units;
  };
  for (const { product, made, outputs, used } of summary?.production || []) {
    if (outputs) {
      // A Factory's product is its recipe and `made` its runs; the goods are in `outputs` and `used`.
      Object.entries(outputs).forEach(([goodName, units]) => count(flows.made, goodName, units));
      Object.entries(used || {}).forEach(([goodName, units]) => count(flows.used, goodName, units));
    } else if (product) {
      count(flows.made, product, made);
    }
  }
  return flows;
}

/**
 * The level a good's price moves toward.
 * @param {number} offMap - Units a day from `offMapSupply()`.
 * @param {number} made - Units companies made today.
 * @param {number} used - Units their factories used today.
 * @param {Object} tuning - From `getPriceIndexTuning()`.
 * @returns {number} Between `min` and `max`; 1 for a good with no off-map industry to measure against.
 * @example
 * targetLevel(1663, 70, 0, getPriceIndexTuning()); // 0.92
 */
function targetLevel(offMap, made, used, { strength, min, max }) {
  if (!(offMap > 0)) return 1;
  return Math.min(max, Math.max(min, ((offMap + used) / (offMap + made)) ** strength));
}

class PriceIndex {
  /** The catalog last priced and the result, until a level changes. Private, so it is never saved. */
  #priced = null;

  /**
   * Start with every good at its value.
   * @example
   * const index = new PriceIndex();
   */
  constructor() {
    this.levels = {};
    this.history = {};
    this.flows = {};
  }

  /**
   * A good's level now.
   * @param {string} goodName - Good id.
   * @returns {number} Its galaxy price ÷ its value; 1 for a good that hasn't moved.
   * @example
   * game.getPriceIndex().getLevel('bread'); // 0.92
   */
  getLevel(goodName) {
    return Object.hasOwn(this.levels, goodName) ? this.levels[goodName] : 1;
  }

  /**
   * A good's level at the end of each of the last days, oldest first.
   * @param {string} goodName - Good id.
   * @returns {number[]} Up to `HISTORY_DAYS` levels; empty before the first day.
   * @example
   * game.getPriceIndex().getHistory('bread').at(-1); // yesterday's level
   */
  getHistory(goodName) {
    return Object.hasOwn(this.history, goodName) ? [...this.history[goodName]] : [];
  }

  /**
   * What companies made and used at each world on the last day.
   * @returns {Object<string, {made: Object, used: Object}>} `worldFlows()` by world id. A copy, one level deep.
   * @example
   * const others = game.getPriceIndex().getFlows();
   */
  getFlows() {
    return { ...this.flows };
  }

  /**
   * Move every level one day on.
   * @param {Object} day - The day.
   * @param {Object<string, number>} day.offMap - From `offMapSupply()`; the goods it names are the ones that move.
   * @param {Object<string, {made: Object, used: Object}>} day.flows - `worldFlows()` by world id.
   * @param {Object} [day.internals={}] - Parsed `game_internals.json`.
   * @returns {void}
   * @example
   * index.advance({ offMap, flows: { 3: worldFlows(summary) }, internals });
   */
  advance({ offMap, flows, internals = {} }) {
    const tuning = getPriceIndexTuning(internals);
    const total = (kind, goodName) => Object.values(flows).reduce((sum, flow) => sum + (flow[kind][goodName] || 0), 0);
    for (const [goodName, supply] of Object.entries(offMap)) {
      const level = this.getLevel(goodName);
      const target = targetLevel(supply, total('made', goodName), total('used', goodName), tuning);
      this.levels[goodName] = level + (tuning.adjustRate * (target - level));
      this.history[goodName] = [...this.getHistory(goodName), Math.round(this.levels[goodName] * 10000) / 10000]
        .slice(-HISTORY_DAYS);
    }
    this.flows = flows;
    this.#priced = null;
  }

  /**
   * The goods catalog with each good's `price`, its galaxy price today (unrounded). The same object until a level
   * changes, and read-only like the catalog.
   * @param {Object} catalog - From `loadGoods()`.
   * @returns {Object} Goods by id.
   * @example
   * index.applyTo(catalog).bread.price; // 42.3, with a value of 46
   */
  applyTo(catalog) {
    if (this.#priced?.catalog !== catalog) {
      const goods = Object.freeze(Object.fromEntries(Object.entries(catalog).map(([goodName, good]) =>
        [goodName, Object.freeze({ ...good, price: good.value * this.getLevel(goodName) })])));
      this.#priced = { catalog, goods };
    }
    return this.#priced.goods;
  }

  /**
   * Serialize for a save file.
   * @returns {Object} Plain data.
   * @example
   * const data = index.toJSON();
   */
  toJSON() {
    return toPlainData(this);
  }

  /**
   * Rebuild from saved data.
   * @param {Object} [data] - From `toJSON()`; missing in saves from before M2.5, which start with every good at its value.
   * @returns {PriceIndex} The index.
   * @example
   * const index = PriceIndex.fromJSON(saveData.priceIndex);
   */
  static fromJSON(data) {
    return restoreFields(new PriceIndex(), data);
  }
}

/**
 * Move the galaxy's prices one day on, from what companies made and used (`report.worlds`). A daily cycle step, after
 * recirculation, so a day's trades all happen at that day's prices.
 * @param {Object} context - Daily cycle context.
 * @param {Object} context.game - The game.
 * @param {Object} context.report - The day's report, read from (`worlds`).
 * @returns {void}
 * @example
 * runPriceIndexStep({ game, day: 3, report, tuning });
 */
function runPriceIndexStep({ game, report }) {
  const internals = game.getInternals();
  game.getPriceIndex().advance({
    offMap: offMapSupply(game.getUniverse()?.stellarObjects, game.getMarket().getGoodsData(),
      game.getRecipes(), internals),
    flows: Object.fromEntries((report.worlds || []).map(summary => [summary.worldId, worldFlows(summary)])),
    internals
  });
}

module.exports = {
  DEFAULT_PRICE_INDEX_TUNING,
  HISTORY_DAYS,
  getPriceIndexTuning,
  coverInputs,
  offMapSupply,
  worldFlows,
  targetLevel,
  PriceIndex,
  runPriceIndexStep
};
