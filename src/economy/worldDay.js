/**
 * One world's day, in the roadmap's order: production and the sale of its output, upkeep, consumption, then
 * drift. `StellarObject.runDay()` calls `runWorldDay()`; the `worlds` daily step calls that for every world.
 *
 * Money moves only through `money.transfer()`:
 * - the world's wallet pays the owning company for output sold into its market (`production_sale`)
 * - the company pays the world wages and energy (`upkeep`) and buys its upkeep goods from the world's market
 *   (`upkeep_goods`) or, for any shortfall, from the galaxy (`upkeep_import`); these are charges a company
 *   can't refuse, so they may overdraw it
 * - consumption moves no money: the population buys from its own market, and the wallet is the same pot
 * - drift trades the gap to ideal stock with the galaxy at base value (`drift`)
 * Market stock changes only through `world.adjustMarketStock()`, building records only through the world's
 * accessors.
 */

const { REASONS } = require('./money');
const { pricingContext, quote, quotePurchase, tradeLimit } = require('../pricing');
const { dailyBasket, getDemandTuning } = require('./demand');
const {
  isProducer,
  resolveProduct,
  dailyOutput,
  dailyUpkeepCredits,
  dailyUpkeepGoods
} = require('./production');

/** Used when `game_internals.json` has no `drift` block. Keep in step with that file. */
const DEFAULT_DRIFT_TUNING = Object.freeze({ rate: 0.25 });

/** Absorbs floating-point noise when splitting a carried fraction into whole units. */
const ROUNDING_EPSILON = 1e-9;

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
 * Split an amount into whole units and the fraction left over.
 * @param {number} amount - Unrounded units.
 * @returns {{whole: number, carry: number}} Whole units and the remainder (0 to under 1).
 * @example
 * splitWhole(60.4); // { whole: 60, carry: 0.4 }
 */
function splitWhole(amount) {
  const whole = Math.floor(amount + ROUNDING_EPSILON);
  return { whole, carry: Math.max(0, amount - whole) };
}

/**
 * Sell output into the world's own market, in as many transactions as the per-trade limit needs, each at the
 * price the last one left. Stops when the wallet can't pay for another unit; the rest is not sold.
 * @param {Object} world - Stellar object with a market.
 * @param {string} goodName - Good id.
 * @param {number} units - Whole units to sell.
 * @param {Object} company - Company paid for the output.
 * @param {Object} ctx - Day context (`money`, `goodsData`, `internals`).
 * @returns {{sold: number, revenue: number}} Units sold and credits received.
 * @example
 * sellOutput(world, 'wheat', 60, company, ctx); // { sold: 60, revenue: 216 }
 */
function sellOutput(world, goodName, units, company, ctx) {
  let sold = 0;
  let revenue = 0;
  while (sold < units) {
    const priceCtx = pricingContext(world, goodName, ctx.goodsData, ctx.internals);
    const size = Math.min(units - sold, tradeLimit(priceCtx, ctx.internals));
    const offer = quote(world, goodName, size, 'sell', ctx.goodsData, ctx.internals);
    if (!offer.success) break;
    const affordable = Math.min(size, Math.floor(world.getBalance() / offer.unitPrice));
    if (affordable <= 0) break;
    const total = affordable * offer.unitPrice;
    if (!ctx.money.transfer(world, company, total, REASONS.PRODUCTION_SALE).success) break;
    world.adjustMarketStock(goodName, affordable);
    sold += affordable;
    revenue += total;
  }
  return { sold, revenue };
}

/**
 * Buy a building's upkeep goods for the day: the fractions used build up, and whole units are bought from the
 * world's market (paid to the world) with any shortfall imported from the galaxy. The company always pays,
 * into overdraft if it must.
 * @param {Object} world - Stellar object.
 * @param {Object} buildingData - Building definition.
 * @param {Object<string, number>} carried - Fractions used but not yet bought, by good id.
 * @param {Object} company - Company paying.
 * @param {Object} ctx - Day context (`money`, `galaxy`, `goodsData`, `internals`).
 * @returns {{cost: number, upkeepCarry: Object<string, number>}} Credits paid and the fractions still owed.
 * @example
 * buyUpkeepGoods(world, buildingsData.Farm, { chemicals: 0.5 }, company, ctx); // buys 1 chemicals
 */
function buyUpkeepGoods(world, buildingData, carried, company, ctx) {
  const toBuy = {};
  const upkeepCarry = {};
  for (const [goodName, perDay] of Object.entries(dailyUpkeepGoods(buildingData))) {
    const { whole, carry } = splitWhole((carried[goodName] || 0) + perDay);
    upkeepCarry[goodName] = carry;
    if (whole > 0) {
      toBuy[goodName] = whole;
    }
  }
  if (Object.keys(toBuy).length === 0) {
    return { cost: 0, upkeepCarry };
  }

  const plan = quotePurchase(world, toBuy, ctx.goodsData, ctx.internals);
  if (!plan.success) {
    return { cost: 0, upkeepCarry };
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
  return { cost: plan.total, upkeepCarry };
}

/**
 * Run each production building: make its product, sell it, pay its upkeep. Nothing runs on a world no company
 * owns.
 * @param {Object} world - Stellar object.
 * @param {Object} ctx - Day context.
 * @returns {{production: Object[], revenue: number, upkeep: number}} Per-building results and totals.
 * @example
 * const { revenue, upkeep } = runBuildings(world, ctx);
 */
function runBuildings(world, ctx) {
  const production = [];
  let revenue = 0;
  let upkeep = 0;
  if (!ctx.company) {
    return { production, revenue, upkeep };
  }

  for (const buildingType of Object.keys(world.buildings || {})) {
    const buildingData = ctx.buildingsData?.[buildingType];
    const record = world.getBuildingRecord(buildingType);
    if (!record || !buildingData) continue;

    const result = { buildingType, product: null, made: 0, sold: 0, revenue: 0, upkeep: 0 };
    if (isProducer(buildingData)) {
      result.product = resolveProduct(buildingData, record.product);
      const made = dailyOutput(world, buildingData, result.product, ctx.goodsData, ctx.internals) * record.count;
      const { whole, carry } = splitWhole((record.outputCarry || 0) + made);
      result.made = whole;
      if (whole > 0 && world.marketState) {
        const sale = sellOutput(world, result.product, whole, ctx.company, ctx);
        result.sold = sale.sold;
        result.revenue = sale.revenue;
      }
      world.setBuildingCarries(buildingType, { outputCarry: carry });
    }

    const wages = dailyUpkeepCredits(buildingData, ctx.internals) * record.count;
    if (wages > 0) {
      ctx.money.transfer(ctx.company, world, wages, REASONS.UPKEEP, { allowOverdraft: true });
    }
    const goods = buyUpkeepGoods(world, buildingData, record.upkeepCarry || {}, ctx.company, ctx);
    world.setBuildingCarries(buildingType, { upkeepCarry: goods.upkeepCarry });
    result.upkeep = wages + goods.cost;

    revenue += result.revenue;
    upkeep += result.upkeep;
    production.push(result);
  }
  return { production, revenue, upkeep };
}

/**
 * The population eats its daily basket from the market. No money moves.
 * @param {Object} world - Stellar object with a market.
 * @param {Object} ctx - Day context (`internals`).
 * @returns {{consumed: Object<string, number>, shortages: Object<string, number>}} Units eaten, and units
 *   wanted but not in stock, by good id.
 * @example
 * consume(farmWorld, ctx); // { consumed: { wheat: 66, water: 33 }, shortages: {} }
 */
function consume(world, ctx) {
  const consumed = {};
  const shortages = {};
  for (const [goodName, wanted] of Object.entries(dailyBasket(world, ctx.internals))) {
    const eaten = Math.min(wanted, world.getMarketStock(goodName));
    if (eaten > 0) {
      world.adjustMarketStock(goodName, -eaten);
      consumed[goodName] = eaten;
    }
    if (wanted > eaten) {
      shortages[goodName] = wanted - eaten;
    }
  }
  return { consumed, shortages };
}

/**
 * Whether a market trades a good: general goods everywhere, category goods where the world has a rating in
 * the category, basket goods, and anything it holds.
 * @param {Object} world - Stellar object with a market.
 * @param {string} goodName - Good id.
 * @param {Object} good - Good definition.
 * @param {Object} basket - `demand.basket` tuning.
 * @returns {boolean} True when drift applies to the good here.
 * @example
 * dealsIn(farmWorld, 'wheat', goodsData.wheat, basket); // true
 */
function dealsIn(world, goodName, good, basket) {
  if (good.category === 'general') return true;
  if ((world.productivityModifiers?.[good.category] || 0) > 0) return true;
  if (basket[goodName]) return true;
  return world.getMarketStock(goodName) > 0;
}

/**
 * Trade part of each good's gap to ideal stock with the galaxy at base value: goods brought in are paid for
 * from the wallet (as many as it can afford), surplus taken away is paid for by the galaxy (as much as it
 * holds).
 * @param {Object} world - Stellar object with a market.
 * @param {Object} ctx - Day context (`money`, `galaxy`, `goodsData`, `internals`).
 * @returns {{bought: number, sold: number}} Credits the world paid the galaxy, and received from it.
 * @example
 * drift(world, ctx); // { bought: 48, sold: 0 }
 */
function drift(world, ctx) {
  const { rate } = getDriftTuning(ctx.internals);
  const { basket } = getDemandTuning(ctx.internals);
  let bought = 0;
  let sold = 0;
  for (const [goodName, good] of Object.entries(ctx.goodsData || {})) {
    if (!dealsIn(world, goodName, good, basket) || !(good.value > 0)) continue;
    const stock = world.getMarketStock(goodName);
    const gap = pricingContext(world, goodName, ctx.goodsData, ctx.internals).idealStock - stock;
    const units = Math.round(gap * rate);
    if (units > 0) {
      const affordable = Math.min(units, Math.floor(world.getBalance() / good.value));
      if (affordable > 0 && ctx.money.transfer(world, ctx.galaxy, affordable * good.value, REASONS.DRIFT).success) {
        world.adjustMarketStock(goodName, affordable);
        bought += affordable * good.value;
      }
    } else if (units < 0) {
      const removable = Math.min(-units, stock, Math.floor(ctx.galaxy.getBalance() / good.value));
      if (removable > 0 && ctx.money.transfer(ctx.galaxy, world, removable * good.value, REASONS.DRIFT).success) {
        world.adjustMarketStock(goodName, -removable);
        sold += removable * good.value;
      }
    }
  }
  return { bought, sold };
}

/**
 * Run one world's day.
 * @param {Object} world - Stellar object.
 * @param {Object} ctx - Day context: `{ money, galaxy, company, goodsData, buildingsData, internals }`, where
 *   company is the world's owner or null for an Independent world.
 * @returns {{worldId: number, worldName: string, owner: string, production: Object[], revenue: number,
 *   upkeep: number, consumed: Object<string, number>, shortages: Object<string, number>,
 *   drift: {bought: number, sold: number}}} What happened, for the day's report.
 * @example
 * const summary = runWorldDay(world, ctx);
 */
function runWorldDay(world, ctx) {
  const buildings = runBuildings(world, ctx);
  const hasMarket = Boolean(world.marketState);
  const eaten = hasMarket ? consume(world, ctx) : { consumed: {}, shortages: {} };
  const traded = hasMarket ? drift(world, ctx) : { bought: 0, sold: 0 };
  return {
    worldId: world.id,
    worldName: world.name,
    owner: world.owner,
    production: buildings.production,
    revenue: buildings.revenue,
    upkeep: buildings.upkeep,
    consumed: eaten.consumed,
    shortages: eaten.shortages,
    drift: traded
  };
}

module.exports = {
  DEFAULT_DRIFT_TUNING,
  getDriftTuning,
  splitWhole,
  runWorldDay
};
