/**
 * One world's day, in order: the basket wanted today and the Retail Centers' share of it (M2.4), factories planned
 * (retail counts as an own consumer), extraction (own consumers first, then into stock or sold), factories in stage
 * order (M2.3), Retail Centers (own stock, then goods bought from the market; M2.4, D-68), upkeep, the sale of stock
 * not held (M2.2), built-in retail (the rest of the basket, from market stock), then drift.
 * `StellarObject.runDay()` calls `runWorldDay()`; the `worlds` daily step calls that for every world.
 *
 * Money moves only through `money.transfer()`:
 * - the world's wallet pays the owning company for output sold into its market (`production_sale`). A
 *   building makes only what its company's own consumers on the world take (factories, upkeep goods; D-61, no
 *   money moves), what goes into the company's stock (a held good, or any good on a world without a market;
 *   M2.2, D-95) and what the wallet buys and the market has room for (D-55, D-79)
 * - factories buy inputs the company's stock lacks from the world's market (`factory_input`), within the
 *   company's cash above its reserve (D-110); see `factories.js`
 * - after every building has run, the company's stock of goods it doesn't hold and its factories don't use
 *   (D-108) is sold to the market as far as the wallet buys and the cap allows (`production_sale`), and so is any
 *   stock over capacity
 * - the company pays the world wages and energy (`upkeep`) and buys its upkeep goods from the world's market
 *   (`upkeep_goods`) or, for any shortfall, from the galaxy (`upkeep_import`); these are charges a company
 *   can't refuse, so they may overdraw it. Upkeep goods come from the company's own stock at the world first
 *   (no money moves) and scale with the share of output made (D-55)
 * - a Retail Center sells to the population at its retail price, the wallet paying the company (`retail_sale`),
 *   and buys what the company's stock lacks from the market (`retail_stock`); see `retail.js`
 * - built-in retail (consumption) moves no money: the population takes what's left of its basket from its own
 *   market, which already paid for its stock
 * - drift brings in what a market is short of, from the galaxy at the world's own market price, through
 *   `quote()`, as an outside trader would (`drift`, D-56). It never takes a surplus away: raw goods leave a
 *   world only through trade, a factory or retail (D-78)
 * Market stock changes only through `world.adjustMarketStock()`, buildings only through `world.buildings`
 * (`WorldBuildings`, src/buildings.js).
 */

const { REASONS } = require('./money');
const { pricingContext, quotePurchase, marketRoom } = require('../pricing');
const { dailyBasket, getDemandTuning, factoryDailyDemand } = require('./demand');
const { storageCapacity, stockMass, stockRoom, unitsThatFit } = require('./companyStock');
const { goodMass } = require('../goods');
const { runningBuildings } = require('../buildings');
const {
  isProducer,
  resolveProduct,
  dailyOutput,
  dailyUpkeepCredits,
  dailyUpkeepGoods
} = require('./production');
const { splitWhole, tradeWithMarket } = require('./marketTrade');
const { planFactories, runFactory, factoryInputGoods } = require('./factories');
const { planRetail, runRetail } = require('./retail');
const { valueTransfers } = require('./transferValues');

/** Used when `game_internals.json` has no `drift` block. Keep in step with that file. */
const DEFAULT_DRIFT_TUNING = Object.freeze({ rate: 0.25 });

/**
 * Read the drift tuning block, falling back to the default.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{rate: number}} Drift tuning.
 * @example
 * getDriftTuning(game.getInternals()).rate; // 0.25
 */
function getDriftTuning(internals = {}) {
  const rate = internals?.drift?.rate;
  return { rate: Number.isFinite(rate) && rate > 0 && rate <= 1 ? rate : DEFAULT_DRIFT_TUNING.rate };
}

/**
 * Use a building's upkeep goods for the day: the fractions used build up, and whole units come from the
 * company's own stock at the world first (M2.2; no money moves), then are bought from the world's market (paid
 * to the world) with any shortfall imported from the galaxy. The company always pays, into overdraft if it must.
 * @param {Object} world - Stellar object.
 * @param {Object} buildingData - Building definition.
 * @param {Object<string, number>} carried - Fractions used but not yet bought, by good id.
 * @param {Object} company - Company paying.
 * @param {Object} ctx - Day context (`money`, `galaxy`, `goodsData`, `internals`).
 * @param {number} [share=1] - Share of the day's output the building made, 0 to 1 (D-55): a building that
 *   makes half its output uses half its upkeep goods.
 * @returns {{cost: number, upkeepCarry: Object<string, number>, fromStock: Object<string, number>}} Credits
 *   paid, the fractions still owed, and the units taken from own stock by good id.
 * @example
 * buyUpkeepGoods(world, buildingsData.Farm, { chemicals: 0.5 }, company, ctx); // uses or buys 1 chemicals
 */
function buyUpkeepGoods(world, buildingData, carried, company, ctx, share = 1) {
  const toBuy = {};
  const upkeepCarry = {};
  const fromStock = {};
  for (const [goodName, perDay] of Object.entries(dailyUpkeepGoods(buildingData))) {
    const { whole, carry } = splitWhole((carried[goodName] || 0) + (perDay * share));
    upkeepCarry[goodName] = carry;
    const own = Math.min(whole, company.getStock(world.id, goodName));
    if (own > 0) {
      company.removeStock(world.id, goodName, own);
      fromStock[goodName] = own;
    }
    if (whole > own) {
      toBuy[goodName] = whole - own;
    }
  }
  if (Object.keys(toBuy).length === 0) {
    return { cost: 0, upkeepCarry, fromStock };
  }

  const plan = quotePurchase(world, toBuy, ctx.goodsData, ctx.internals);
  if (!plan.success) {
    return { cost: 0, upkeepCarry, fromStock };
  }
  const overdraft = { allowOverdraft: true };
  if (plan.localTotal > 0) {
    ctx.money.transfer(company, world, plan.localTotal, REASONS.UPKEEP_GOODS, overdraft);
  }
  if (plan.importTotal > 0) {
    ctx.money.transfer(company, ctx.galaxy, plan.importTotal, REASONS.UPKEEP_IMPORT, overdraft);
  }
  for (const { goodName, localQuantity } of plan.purchases) {
    if (localQuantity > 0) {
      world.adjustMarketStock(goodName, -localQuantity);
    }
  }
  return { cost: plan.total, upkeepCarry, fromStock };
}

/**
 * Make one extraction building's output for the day and send it on (D-55 restated): first to the company's own
 * consumers on the world (`need`, from `planFactories()`: factories and upkeep goods, into stock with no money,
 * D-61), then into the company's stock if the good is held (D-95) or the world has no market, as far as storage
 * has room, and the rest sold into the market as far as the world's wallet buys and the market has room (D-79).
 * `capacity` is what it could have made, `made` what went to own consumers, into stock or was sold, `supplied`
 * the part for own consumers and `stocked` everything that went into stock (supplied included). `full` says the
 * market had no room left for the product afterwards. On a day it makes less than one whole unit (the fraction
 * carries) it uses its upkeep goods in full.
 * @param {Object} world - Stellar object.
 * @param {Object} buildingData - Building definition.
 * @param {Object} instance - The building (from `world.buildings.list()`).
 * @param {Object} ctx - Day context.
 * @param {Object<string, number>} [need={}] - Units own consumers still need by good id; reduced by what this
 *   building supplies.
 * @returns {{product: string, capacity: number, made: number, supplied: number, stocked: number, revenue: number,
 *   share: number, full: boolean}} What happened, with `share` the part of capacity made (0 to 1), which scales
 *   upkeep goods.
 * @example
 * produce(world, buildingsData.Farm, world.buildings.get(1), ctx, { wheat: 20 });
 * // { product: 'wheat', capacity: 60, made: 60, supplied: 20, stocked: 20, revenue: 144, share: 1, full: false }
 */
function produce(world, buildingData, instance, ctx, need = {}) {
  const product = resolveProduct(buildingData, instance.product);
  const rate = dailyOutput(world, buildingData, product, ctx.goodsData, ctx.internals);
  const none = { product, capacity: 0, made: 0, supplied: 0, stocked: 0, revenue: 0, share: 0, full: false };
  if (!(rate > 0)) {
    return none;
  }
  const { whole, carry } = splitWhole((instance.outputCarry || 0) + rate);
  world.buildings.setCarries(instance.id, { outputCarry: carry });
  if (whole === 0) {
    return { ...none, share: 1 };
  }

  const hasMarket = Boolean(world.marketState);
  const company = ctx.company;
  const supplied = Math.min(whole, Math.max(0, need[product] || 0));
  if (supplied > 0) {
    need[product] -= supplied;
  }
  let rest = whole - supplied;
  const toStock = !hasMarket || company.isHeld(world.id, product);
  const room = toStock && rest > 0 ? stockRoom(company, world, ctx.buildingsData, ctx.goodsData) : 0;
  const held = toStock ? Math.min(rest, unitsThatFit(ctx.goodsData?.[product], room)) : 0;
  const stocked = supplied + held;
  if (stocked > 0) {
    company.addStock(world.id, product, stocked);
  }
  rest -= held;
  const sale = hasMarket && rest > 0
    ? tradeWithMarket(world, product, rest, 'sell', company, REASONS.PRODUCTION_SALE, ctx)
    : { units: 0, credits: 0 };
  const full = hasMarket &&
    marketRoom(pricingContext(world, product, ctx.goodsData, ctx.internals), world.getMarketStock(product), ctx.internals) === 0;
  const made = stocked + sale.units;
  return { product, capacity: whole, made, supplied, stocked, revenue: sale.credits, share: made / whole, full };
}

/**
 * Units each good the world's buildings made today, from their results: extraction products and factory outputs.
 * @param {Map<number, Object>} results - Results by building id.
 * @returns {Object<string, number>} Units by good id.
 * @example
 * unitsMadeToday(results); // { wheat: 60, flour: 24 }
 */
function unitsMadeToday(results) {
  const made = {};
  for (const result of results.values()) {
    for (const [goodName, units] of Object.entries(result.outputs || {})) {
      made[goodName] = (made[goodName] || 0) + units;
    }
  }
  return made;
}

/**
 * Run the world's buildings for the day (D-60, M2.3, M2.4): plan the factories (counting what the Retail Centers
 * can sell as an own need), run each extraction building (own consumers first), run the factories in stage order,
 * run the Retail Centers, then pay every running building's upkeep. A mothballed building (M3.3, D-172) makes, uses and
 * costs nothing, and its result is all zeros. Nothing runs on a world no company owns.
 * @param {Object} world - Stellar object.
 * @param {Object} ctx - Day context.
 * @param {Object} [retailPlan] - `planRetail()`'s result; none by default.
 * @returns {{production: Object[], revenue: number, productionSales: number, upkeep: number, inputs: number,
 *   retail: Object|null}} Per-building results in the world's building order, credits from sales (retail
 *   included), the part that counts as output sold today (D-99, D-117), upkeep, credits paid the market for goods
 *   (factory inputs and goods Retail Centers resell), and `runRetail()`'s result.
 * @example
 * const { revenue, upkeep, inputs } = runBuildings(world, ctx, planRetail(world, basket, ctx));
 */
function runBuildings(world, ctx, retailPlan = { centers: [], total: {} }) {
  const production = [];
  let revenue = 0;
  let productionSales = 0;
  let upkeep = 0;
  let inputs = 0;
  if (!ctx.company) {
    return { production, revenue, productionSales, upkeep, inputs, retail: null };
  }

  const plan = planFactories(world, ctx, retailPlan.total);
  const results = new Map();
  const shares = new Map();
  for (const instance of runningBuildings(world)) {
    const buildingData = ctx.buildingsData?.[instance.type];
    if (!buildingData || !isProducer(buildingData)) continue;
    const output = produce(world, buildingData, instance, ctx, plan.need);
    const { product, made, stocked } = output;
    results.set(instance.id, { product, capacity: output.capacity, made, supplied: output.supplied, stocked,
      revenue: output.revenue, full: output.full, fullGood: output.full ? product : null,
      outputs: made > 0 ? { [product]: made } : {}, ownOut: stocked > 0 ? { [product]: stocked } : {} });
    shares.set(instance.id, output.share);
  }
  for (const entry of plan.factories) {
    results.set(entry.instance.id, runFactory(world, entry, ctx));
  }
  productionSales = [...results.values()].reduce((total, result) => total + result.revenue, 0);
  const retail = retailPlan.centers.length > 0 ? runRetail(world, retailPlan, ctx, unitsMadeToday(results)) : null;
  if (retail) {
    productionSales += retail.todaysOutput;
    retail.centers.forEach((center, index) => {
      const capacity = Object.values(retailPlan.centers[index].capacity).reduce((sum, units) => sum + units, 0);
      results.set(center.buildingId, { capacity, made: Object.values(center.sold).reduce((sum, units) => sum + units, 0),
        revenue: center.revenue, inputs: center.cost, sold: center.sold, ownIn: center.fromStock,
        cashShort: center.cashShort });
    });
  }

  for (const instance of world.buildings.list()) {
    const buildingData = ctx.buildingsData?.[instance.type];
    if (!buildingData) continue;
    const result = { buildingId: instance.id, buildingType: instance.type, product: null, capacity: 0, made: 0,
      stocked: 0, revenue: 0, inputs: 0, upkeep: 0, full: false, fullGood: null, cashShort: false,
      outputs: {}, ownOut: {}, ownIn: {}, ownUpkeep: {}, mothballed: Boolean(instance.mothballed), ...results.get(instance.id) };
    if (instance.mothballed) {
      world.buildings.fadeExperienceDay(instance.id);
      production.push(result);
      continue;
    }

    const wages = dailyUpkeepCredits(buildingData, ctx.internals);
    if (wages > 0) {
      ctx.money.transfer(ctx.company, world, wages, REASONS.UPKEEP, { allowOverdraft: true });
    }
    const goods = buyUpkeepGoods(world, buildingData, instance.upkeepCarry || {}, ctx.company, ctx,
      shares.get(instance.id) ?? 1);
    world.buildings.setCarries(instance.id, { upkeepCarry: goods.upkeepCarry });
    result.upkeep = wages + goods.cost;
    result.ownUpkeep = goods.fromStock;

    revenue += result.revenue;
    upkeep += result.upkeep;
    inputs += result.inputs;
    production.push(result);
  }
  valueTransfers(world, production, ctx);
  return { production, revenue, productionSales, upkeep, inputs, retail };
}

/**
 * Sell the company's stock at a world that it doesn't hold (D-95): goods unloaded there, or left from before the
 * hold was turned off. Goods the company's factories there use are kept like held goods (D-108). Held and kept
 * stock over capacity sells too (capacity can fall, and own consumers may have left some over). Sold into the world's market as
 * far as its wallet buys and it has room (D-79), the wallet paying the company (`production_sale`); whatever
 * doesn't sell stays in stock for tomorrow.
 * @param {Object} world - Stellar object with a market.
 * @param {Object} ctx - Day context with the owning `company`.
 * @returns {{sold: Object<string, number>, revenue: number}} Units sold by good id, and credits received.
 * @example
 * sellStock(world, ctx); // { sold: { wheat: 40 }, revenue: 120 }
 */
function sellStock(world, ctx) {
  const sold = {};
  let revenue = 0;
  const company = ctx.company;
  // Tons over capacity (D-101)
  let excess = Math.max(0, stockMass(company, world.id, ctx.goodsData) - storageCapacity(world, ctx.buildingsData));
  // Goods not held sell first, so any excess left after them comes out of held goods.
  const kept = factoryInputGoods(world, ctx.recipes);
  const entries = Object.entries(company.getStockAt(world.id))
    .map(([goodName, units]) => ({ goodName, units, held: company.isHeld(world.id, goodName) || kept.has(goodName) }))
    .sort((a, b) => Number(a.held) - Number(b.held));
  for (const { goodName, units, held } of entries) {
    const unitMass = goodMass(ctx.goodsData?.[goodName], 1);
    const excessUnits = unitMass > 0 ? Math.ceil(excess / unitMass - 1e-9) : 0;
    const toSell = held ? Math.min(units, excessUnits) : units;
    if (toSell <= 0) continue;
    const sale = tradeWithMarket(world, goodName, toSell, 'sell', company, REASONS.PRODUCTION_SALE, ctx);
    if (sale.units > 0) {
      company.removeStock(world.id, goodName, sale.units);
      sold[goodName] = sale.units;
      revenue += sale.credits;
      excess = Math.max(0, excess - sale.units * unitMass);
    }
  }
  return { sold, revenue };
}

/**
 * Built-in retail (D-63): the population takes the rest of its daily basket, after what Retail Centers sold it,
 * from the market. No money moves: the market already paid for its stock.
 * @param {Object} world - Stellar object with a market.
 * @param {Object<string, number>} basket - Units wanted today by good id (`dailyBasket()`).
 * @param {Object<string, number>} [served={}] - Units Retail Centers sold today by good id.
 * @returns {{consumed: Object<string, number>, shortages: Object<string, number>}} Units taken from the market,
 *   and units wanted but neither sold nor in stock, by good id.
 * @example
 * consume(farmWorld, { bread: 58, clothing: 3 }, { bread: 23 }); // { consumed: { bread: 35, clothing: 3 }, ... }
 */
function consume(world, basket, served = {}) {
  const consumed = {};
  const shortages = {};
  for (const [goodName, total] of Object.entries(basket)) {
    const wanted = Math.max(0, total - (served[goodName] || 0));
    if (wanted === 0) continue;
    const used = Math.min(wanted, world.getMarketStock(goodName));
    if (used > 0) {
      world.adjustMarketStock(goodName, -used);
      consumed[goodName] = used;
    }
    if (wanted > used) {
      shortages[goodName] = wanted - used;
    }
  }
  return { consumed, shortages };
}

/**
 * Whether a market trades a good: general goods everywhere, category goods where the world has a rating in
 * the category, basket goods, inputs of the world's Factories (M2.3), and anything it holds.
 * @param {Object} world - Stellar object with a market.
 * @param {string} goodName - Good id.
 * @param {Object} good - Catalog entry.
 * @param {Object} basket - Every basket good's amount (`getDemandTuning().basket`).
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {boolean} True when drift applies to the good here.
 * @example
 * dealsIn(farmWorld, 'wheat', goodsData.wheat, basket, internals); // true
 */
function dealsIn(world, goodName, good, basket, internals = {}) {
  if (good.category === 'general') return true;
  if ((world.productivityModifiers?.[good.category] || 0) > 0) return true;
  if (basket[goodName]) return true;
  if (factoryDailyDemand(world, good, internals) > 0) return true;
  return world.getMarketStock(goodName) > 0;
}

/**
 * Bring in part of each good's shortfall below ideal stock from the galaxy, at the world's own market price
 * (D-56). The galaxy acts as an outside trader selling to a short market at the price that market pays
 * sellers, so scarce goods cost more, and a thin wallet pays less and affords fewer. A market above its ideal
 * stock keeps its surplus: nothing takes raw goods away but trade, a factory or retail (D-78).
 * @param {Object} world - Stellar object with a market.
 * @param {Object} ctx - Day context (`money`, `galaxy`, `goodsData`, `internals`).
 * @returns {{bought: number}} Credits the world paid the galaxy.
 * @example
 * drift(world, ctx); // { bought: 48 }
 */
function drift(world, ctx) {
  const { rate } = getDriftTuning(ctx.internals);
  const { basket } = getDemandTuning(ctx.internals);
  let bought = 0;
  for (const [goodName, good] of Object.entries(ctx.goodsData || {})) {
    if (!dealsIn(world, goodName, good, basket, ctx.internals) || !(good.value > 0)) continue;
    const stock = world.getMarketStock(goodName);
    const gap = pricingContext(world, goodName, ctx.goodsData, ctx.internals).idealStock - stock;
    const units = Math.round(gap * rate);
    if (units > 0) {
      bought += tradeWithMarket(world, goodName, units, 'sell', ctx.galaxy, REASONS.DRIFT, ctx).credits;
    }
  }
  return { bought };
}

/**
 * Run one world's day.
 * @param {Object} world - Stellar object.
 * @param {Object} ctx - Day context: `{ money, galaxy, company, goodsData, buildingsData, recipes, internals }`,
 *   where company is the world's owner or null for an Independent world.
 * @returns {{worldId: number, worldName: string, owner: string, production: Object[],
 *   stockSold: Object<string, number>, stockRevenue: number, revenue: number, productionSales: number,
 *   upkeep: number, inputs: number,
 *   retail: {sold: Object<string, number>, revenue: number, cost: number}, consumed: Object<string, number>,
 *   shortages: Object<string, number>, drift: {bought: number}}} What happened, for the day's report. `revenue`
 *   is every sale, stock and retail included; `productionSales` is only today's output sold, into the market or
 *   by a Retail Center, the measure money growth uses (D-99, D-117), so goods hauled in and sold from stock earn
 *   the world no new money. `inputs` is what the company paid the market for goods: factory inputs (M2.3) and
 *   goods its Retail Centers resell (M2.4); the company's day is revenue − upkeep − inputs. `consumed` is what
 *   built-in retail took from the market. `stockRevenue` is the part of `revenue` from stock no building sold today.
 *   Each `production` entry's `net` counts goods passed between the company's buildings (`transferValues.js`, D-147);
 *   the nets add up to `revenue` − `stockRevenue` − `upkeep` − `inputs`.
 * @example
 * const summary = runWorldDay(world, ctx);
 */
function runWorldDay(world, ctx) {
  const hasMarket = Boolean(world.marketState);
  const basket = hasMarket ? dailyBasket(world, ctx.internals) : {};
  const retailPlan = hasMarket && ctx.company ? planRetail(world, basket, ctx) : { centers: [], total: {} };
  const buildings = runBuildings(world, ctx, retailPlan);
  const stockSale = hasMarket && ctx.company ? sellStock(world, ctx) : { sold: {}, revenue: 0 };
  const retailSold = buildings.retail?.sold || {};
  const consumption = hasMarket ? consume(world, basket, retailSold) : { consumed: {}, shortages: {} };
  const traded = hasMarket ? drift(world, ctx) : { bought: 0 };
  if (hasMarket && ctx.company && typeof world.setRetailDay === 'function') {
    world.setRetailDay({ demand: basket, centers: buildings.retail?.centers || [], builtIn: consumption.consumed,
      shortages: consumption.shortages });
  }
  return {
    worldId: world.id,
    worldName: world.name,
    owner: world.owner,
    production: buildings.production,
    stockSold: stockSale.sold,
    stockRevenue: stockSale.revenue,
    revenue: buildings.revenue + stockSale.revenue,
    productionSales: buildings.productionSales,
    upkeep: buildings.upkeep,
    inputs: buildings.inputs,
    retail: { sold: retailSold, revenue: buildings.retail?.revenue || 0, cost: buildings.retail?.cost || 0 },
    consumed: consumption.consumed,
    shortages: consumption.shortages,
    drift: traded
  };
}

module.exports = {
  DEFAULT_DRIFT_TUNING,
  getDriftTuning,
  splitWhole,
  runWorldDay
};
