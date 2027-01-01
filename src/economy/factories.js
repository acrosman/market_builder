/**
 * Factories (M2.3, D-61, D-91, D-104 to D-110): what a Factory can make, and its part of a world's day.
 *
 * A Factory runs one recipe, picked when it is built and switchable from the next day (the D-50 switch). The
 * recipe id is the building instance's `product`, so construction, the build menu and `set-building-product`
 * treat a recipe as a Factory's product (`buildingChoices()`). A Factory built before M2.3 has no recipe and
 * stays idle.
 *
 * A world's day plans its factories before anything is made (`planFactories()`), from the last recipe stage back
 * to the first: each Factory runs only as many times as its outputs have takers (D-55 restated): the company's
 * own consumers on the world (later-stage factories, upkeep goods), storage if the output is held (or the world
 * has no market), then what the market will buy, estimated low. The plan's `need` is what extraction should hand
 * the company's own consumers first, with no spread (D-61). Then `runFactory()` runs each Factory in stage order,
 * so an intermediate made today feeds the next stage the same day: inputs come from the company's stock at the
 * world first (today's extraction included), then from the world's market through `quote()`, bought with the
 * company's cash above its reserve (`factory_input`, D-110). Runs are partial when inputs or cash run short.
 * Outputs go to the planned own consumers, then storage if held, then the market (`production_sale`); anything
 * left over stays in stock for tomorrow.
 * A day with at least one run counts toward the Factory's experience, which adds to its runs a day (M2.6, D-123).
 * Money moves only through `money.transfer()` (via `tradeWithMarket()`), stock only through the company's methods.
 */

const { REASONS } = require('./money');
const { pricingContext, unitPrice, toWholeCredits, marketRoom } = require('../pricing');
const { recipeRating, runsPerDay, recipeStage } = require('../recipes');
const { buildingProducts, dailyUpkeepGoods } = require('./production');
const { stockRoom, unitsThatFit } = require('./companyStock');
const { goodMass } = require('../goods');
const { splitWhole, tradeWithMarket } = require('./marketTrade');
const { experienceFactor } = require('./factoryExperience');
const { runningBuildings } = require('../buildings');
const { DEFAULT_FACTORY_TUNING, getFactoryTuning, companyCashReserve } = require('./factoryTuning');

/**
 * The recipes a building type runs, in recipes.json order.
 * @param {string} buildingType - Building type, such as 'Factory'.
 * @param {Object} recipes - recipes.json.
 * @returns {string[]} Recipe ids.
 * @example
 * buildingRecipes('Factory', recipes); // ['flour', 'lumber', ...]
 */
function buildingRecipes(buildingType, recipes) {
  return Object.entries(recipes || {})
    .filter(([, recipe]) => recipe?.building === buildingType)
    .map(([recipeId]) => recipeId);
}

/**
 * What a building can be set to make: its `products` for an extraction building, its recipes for a Factory
 * (a building with `manufactorUnits`). Empty for a building that makes nothing.
 * @param {string} buildingType - Building type.
 * @param {Object} buildingData - Building definition.
 * @param {Object} recipes - recipes.json.
 * @returns {string[]} Good ids or recipe ids.
 * @example
 * buildingChoices('Farm', buildingsData.Farm, recipes); // ['wheat', 'yeast', 'cotton', 'wood']
 * buildingChoices('Factory', buildingsData.Factory, recipes); // ['flour', 'lumber', ...]
 */
function buildingChoices(buildingType, buildingData, recipes) {
  const products = buildingProducts(buildingData);
  if (products.length > 0) return products;
  return Number(buildingData?.manufactorUnits) > 0 ? buildingRecipes(buildingType, recipes) : [];
}

/**
 * The recipe a building instance runs, or null when it runs none (not a Factory, no recipe set, or the recipe is
 * for another building).
 * @param {{type: string, product: (string|null)}} instance - Building instance.
 * @param {Object} recipes - recipes.json.
 * @returns {Object|null} The recipe.
 * @example
 * instanceRecipe({ type: 'Factory', product: 'flour' }, recipes).inputs; // { wheat: 4 }
 */
function instanceRecipe(instance, recipes) {
  const recipe = instance?.product ? recipes?.[instance.product] : null;
  return recipe && recipe.building === instance.type ? recipe : null;
}

/**
 * A Factory's runs a day on a world, unrounded (D-91, D-92), with its experience if an instance is given (D-123).
 * @param {Object} world - Stellar object with `productivityModifiers`.
 * @param {Object} buildingData - Building definition with `manufactorUnits`.
 * @param {Object} recipe - The recipe it runs.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @param {Object|null} [instance=null] - The Factory, for its experience; a new one has none.
 * @returns {number} Runs a day.
 * @example
 * factoryRunsPerDay(farmWorld, buildingsData.Factory, recipes.flour, internals); // 6 (food 10)
 */
function factoryRunsPerDay(world, buildingData, recipe, internals = {}, instance = null) {
  return runsPerDay(buildingData, recipeRating(world, recipe), internals) * experienceFactor(instance, internals);
}

/**
 * The goods the company's factories on a world use as inputs. They are kept in stock overnight, held or not
 * (D-108).
 * @param {Object} world - Stellar object.
 * @param {Object} recipes - recipes.json.
 * @returns {Set<string>} Good ids.
 * @example
 * factoryInputGoods(world, recipes).has('wheat'); // true with a flour mill there
 */
function factoryInputGoods(world, recipes) {
  const goods = new Set();
  for (const instance of runningBuildings(world)) {
    Object.keys(instanceRecipe(instance, recipes)?.inputs || {}).forEach((goodName) => goods.add(goodName));
  }
  return goods;
}

/**
 * Units of a good the world's market would buy now, estimated low: within its room under the stock cap (D-79)
 * and what its wallet pays at today's price (the price falls as stock rises, so the wallet buys at least this).
 * @param {Object} world - Stellar object.
 * @param {string} goodName - Good id.
 * @param {Object} ctx - Day context (`goodsData`, `internals`).
 * @returns {number} Whole units, 0 without a market.
 * @example
 * marketTakes(world, 'flour', ctx); // 140
 */
function marketTakes(world, goodName, ctx) {
  if (!world.marketState) return 0;
  const priceCtx = pricingContext(world, goodName, ctx.goodsData, ctx.internals);
  if (!priceCtx) return 0;
  const stock = world.getMarketStock(goodName);
  const room = marketRoom(priceCtx, stock, ctx.internals);
  const price = toWholeCredits(unitPrice(stock, priceCtx, 'sell'), 'sell');
  const affordable = price > 0 ? Math.floor(world.getBalance() / price) : room;
  return Math.max(0, Math.min(room, affordable));
}

/**
 * Whether a world's output of a good goes into the company's stock before the market: a held good (D-95), or
 * any good on a world without a market.
 * @param {Object} world - Stellar object.
 * @param {Object} company - Owning company.
 * @param {string} goodName - Good id.
 * @returns {boolean} True when output is stored first.
 * @example
 * storesFirst(world, company, 'flour'); // false unless held
 */
function storesFirst(world, company, goodName) {
  return !world.marketState || company.isHeld(world.id, goodName);
}

/**
 * Plan the day's factory runs on a world before anything is made. Each Factory's whole runs today come out of
 * its capacity (the fraction carries on the instance, as extraction's does). From the last stage back, each runs
 * at most as many times as its outputs have takers: own consumers planned so far, storage room if stored first,
 * and `marketTakes()`. Its inputs then become own needs for the stages before it.
 * @param {Object} world - Stellar object with buildings.
 * @param {Object} ctx - Day context with `company`, `recipes`, `buildingsData`, `goodsData`, `internals`.
 * @param {Object<string, number>} [ownDemand={}] - Other own consumers' units by good id, such as what the
 *   world's Retail Centers can sell today (M2.4); factories plan to make them.
 * @returns {{factories: Object[], need: Object<string, number>}} Factories in stage order (`instance`,
 *   `buildingData`, `recipe`, `stage`, `capacity`, `planned`, `toOwn` by output), and what own consumers still
 *   need by good id once the company's stock is counted (positive amounts are for extraction to supply).
 * @example
 * const { factories, need } = planFactories(world, ctx); // need.wheat: 60 with a flour mill by a Farm
 */
function planFactories(world, ctx, ownDemand = {}) {
  const company = ctx.company;
  const need = {};
  for (const [goodName, units] of Object.entries(company.getStockAt(world.id))) {
    need[goodName] = -units;
  }
  for (const [goodName, units] of Object.entries(ownDemand)) {
    need[goodName] = (need[goodName] || 0) + units;
  }
  const factories = [];
  for (const instance of runningBuildings(world)) {
    const buildingData = ctx.buildingsData?.[instance.type];
    if (!buildingData) continue;
    for (const [goodName, perDay] of Object.entries(dailyUpkeepGoods(buildingData))) {
      need[goodName] = (need[goodName] || 0) + splitWhole((instance.upkeepCarry?.[goodName] || 0) + perDay).whole;
    }
    const recipe = instanceRecipe(instance, ctx.recipes);
    if (!recipe || !(Number(buildingData.manufactorUnits) > 0)) continue;
    const { whole, carry } = splitWhole((instance.outputCarry || 0) +
      factoryRunsPerDay(world, buildingData, recipe, ctx.internals, instance));
    world.buildings.setCarries(instance.id, { outputCarry: carry });
    factories.push({ instance, buildingData, recipe, stage: recipeStage(recipe, ctx.goodsData), capacity: whole,
      planned: 0, toOwn: {} });
  }

  let roomLeft = stockRoom(company, world, ctx.buildingsData, ctx.goodsData);
  const marketLeft = {};
  for (const entry of [...factories].sort((a, b) => b.stage - a.stage)) {
    const outputs = Object.entries(entry.recipe.outputs);
    let runs = entry.capacity;
    for (const [goodName, perRun] of outputs) {
      if (!(goodName in marketLeft)) marketLeft[goodName] = marketTakes(world, goodName, ctx);
      const storable = storesFirst(world, company, goodName) ? unitsThatFit(ctx.goodsData?.[goodName], roomLeft) : 0;
      const takers = Math.max(0, need[goodName] || 0) + storable + marketLeft[goodName];
      runs = Math.min(runs, Math.floor(takers / perRun));
    }
    entry.planned = runs;
    for (const [goodName, perRun] of outputs) {
      let units = runs * perRun;
      const own = Math.min(units, Math.max(0, need[goodName] || 0));
      need[goodName] = (need[goodName] || 0) - own;
      entry.toOwn[goodName] = own;
      units -= own;
      if (units > 0 && storesFirst(world, company, goodName)) {
        const stored = Math.min(units, unitsThatFit(ctx.goodsData?.[goodName], roomLeft));
        roomLeft = Math.max(0, roomLeft - goodMass(ctx.goodsData?.[goodName], stored));
        units -= stored;
      }
      marketLeft[goodName] = Math.max(0, marketLeft[goodName] - units);
    }
    for (const [goodName, perRun] of Object.entries(entry.recipe.inputs)) {
      need[goodName] = (need[goodName] || 0) + runs * perRun;
    }
  }
  return { factories: factories.sort((a, b) => a.stage - b.stage), need };
}

/**
 * Units of each input a number of runs still has to buy, after the company's stock at the world.
 * @param {Object} recipe - Recipe.
 * @param {number} runs - Runs wanted.
 * @param {Object} company - Company.
 * @param {number} worldId - World id.
 * @returns {Object<string, number>} Units to buy by good id (only goods short).
 * @example
 * inputShortfall(recipes.flour, 30, company, world.id); // { wheat: 60 } with 60 wheat in stock
 */
function inputShortfall(recipe, runs, company, worldId) {
  const short = {};
  for (const [goodName, perRun] of Object.entries(recipe.inputs)) {
    const missing = runs * perRun - company.getStock(worldId, goodName);
    if (missing > 0) short[goodName] = missing;
  }
  return short;
}

/**
 * The most runs, up to `target`, whose missing inputs the world's market has in stock and the budget covers,
 * each unit priced high (at the stock the purchase would leave).
 * @param {Object} world - Stellar object with a market.
 * @param {Object} recipe - Recipe.
 * @param {number} target - Runs wanted.
 * @param {number} budget - Credits the company may spend.
 * @param {Object} ctx - Day context.
 * @returns {number} Runs to buy inputs for.
 * @example
 * affordableRuns(world, recipes.flour, 30, 500, ctx); // 22
 */
function affordableRuns(world, recipe, target, budget, ctx) {
  const fits = (runs) => {
    let cost = 0;
    for (const [goodName, units] of Object.entries(inputShortfall(recipe, runs, ctx.company, world.id))) {
      const stock = world.getMarketStock(goodName);
      const priceCtx = pricingContext(world, goodName, ctx.goodsData, ctx.internals);
      if (!priceCtx || units > stock) return false;
      cost += units * toWholeCredits(unitPrice(stock - units, priceCtx, 'buy'), 'buy');
    }
    return cost <= budget;
  };
  let low = 0;
  let high = target;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) low = mid;
    else high = mid - 1;
  }
  return low;
}

/**
 * Run one planned Factory for the day: buy what its runs lack from the world's market within the company's cash
 * above its reserve, use its inputs, and send each output to its planned own consumers, storage if held, then the
 * market; whatever is left stays in stock. Wages and energy are paid with the other buildings' upkeep.
 * @param {Object} world - Stellar object.
 * @param {Object} entry - One of `planFactories()`'s factories.
 * @param {Object} ctx - Day context with `company`, `money`, `goodsData`, `buildingsData`, `internals`.
 * @returns {{buildingId: number, buildingType: string, product: string, capacity: number, made: number,
 *   stocked: number, revenue: number, inputs: number, used: Object<string, number>,
 *   outputs: Object<string, number>, ownIn: Object<string, number>, ownOut: Object<string, number>, full: boolean,
 *   fullGood: (string|null), cashShort: boolean}} Runs made of `capacity`, credits from sales and paid for inputs,
 *   units used and made by good id, units taken from and put into the company's stock, whether a market for an
 *   output ended full and for which, and whether the cash reserve (D-110) kept it from buying inputs the market had.
 * @example
 * runFactory(world, plan.factories[0], ctx); // { product: 'flour', capacity: 30, made: 30, revenue: 480, ... }
 */
function runFactory(world, entry, ctx) {
  const { instance, recipe } = entry;
  const company = ctx.company;
  const result = { buildingId: instance.id, buildingType: instance.type, product: instance.product,
    capacity: entry.capacity, made: 0, stocked: 0, revenue: 0, inputs: 0, used: {}, outputs: {}, ownIn: {}, ownOut: {},
    full: false, fullGood: null, cashShort: false };
  const boughtUnits = {};
  let target = entry.planned;
  if (target <= 0) return result;

  if (world.marketState) {
    let budget = Math.max(0, company.getBalance() - companyCashReserve(company, ctx.internals));
    const planned = target;
    target = affordableRuns(world, recipe, planned, budget, ctx);
    result.cashShort = target < planned && target < affordableRuns(world, recipe, planned, Infinity, ctx);
    for (const [goodName, units] of Object.entries(inputShortfall(recipe, target, company, world.id))) {
      const bought = tradeWithMarket(world, goodName, units, 'buy', company, REASONS.FACTORY_INPUT, ctx, { budget });
      if (bought.units > 0) {
        company.addStock(world.id, goodName, bought.units);
        boughtUnits[goodName] = bought.units;
      }
      budget -= bought.credits;
      result.inputs += bought.credits;
    }
  }
  const runs = Object.entries(recipe.inputs).reduce((most, [goodName, perRun]) =>
    Math.min(most, Math.floor(company.getStock(world.id, goodName) / perRun)), target);
  if (runs <= 0) return result;

  for (const [goodName, perRun] of Object.entries(recipe.inputs)) {
    company.removeStock(world.id, goodName, runs * perRun);
    result.used[goodName] = runs * perRun;
    const fromStock = runs * perRun - (boughtUnits[goodName] || 0);
    if (fromStock > 0) result.ownIn[goodName] = fromStock;
  }
  result.made = runs;
  world.buildings.addExperienceDay(instance.id);
  for (const [goodName, perRun] of Object.entries(recipe.outputs)) {
    let units = runs * perRun;
    result.outputs[goodName] = units;
    const own = Math.min(units, entry.toOwn[goodName] || 0);
    let stocked = own;
    units -= own;
    if (units > 0 && storesFirst(world, company, goodName)) {
      const room = stockRoom(company, world, ctx.buildingsData, ctx.goodsData);
      const stored = Math.min(units, unitsThatFit(ctx.goodsData?.[goodName], room));
      stocked += stored;
      units -= stored;
    }
    if (units > 0 && world.marketState) {
      const sale = tradeWithMarket(world, goodName, units, 'sell', company, REASONS.PRODUCTION_SALE, ctx);
      result.revenue += sale.credits;
      units -= sale.units;
    }
    if (world.marketState) {
      const priceCtx = pricingContext(world, goodName, ctx.goodsData, ctx.internals);
      if (marketRoom(priceCtx, world.getMarketStock(goodName), ctx.internals) === 0) {
        result.full = true;
        result.fullGood ??= goodName;
      }
    }
    stocked += units;
    if (stocked > 0) {
      company.addStock(world.id, goodName, stocked);
      result.ownOut[goodName] = stocked;
    }
    result.stocked += stocked;
  }
  return result;
}

module.exports = {
  DEFAULT_FACTORY_TUNING,
  getFactoryTuning,
  companyCashReserve,
  buildingRecipes,
  buildingChoices,
  instanceRecipe,
  factoryRunsPerDay,
  factoryInputGoods,
  marketTakes,
  planFactories,
  affordableRuns,
  runFactory
};
