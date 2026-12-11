/**
 * One world's day, in the roadmap's order: production and the sale of its output, upkeep, consumption, then
 * drift. `StellarObject.runDay()` calls `runWorldDay()`; the `worlds` daily step calls that for every world.
 *
 * Money moves only through `money.transfer()`:
 * - the world's wallet pays the owning company for output sold into its market (`production_sale`). A
 *   building makes only what the wallet buys (D-55)
 * - the company pays the world wages and energy (`upkeep`) and buys its upkeep goods from the world's market
 *   (`upkeep_goods`) or, for any shortfall, from the galaxy (`upkeep_import`); these are charges a company
 *   can't refuse, so they may overdraw it. Upkeep goods scale with the share of output made (D-55)
 * - consumption moves no money: the population buys from its own market, and the wallet is the same pot
 * - drift trades the gap to ideal stock with the galaxy at the world's own market prices, through `quote()`,
 *   as an outside trader would (`drift`, D-56)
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
 * Trade a good with the world's own market, in as many transactions as the per-trade limit needs, each at the
 * price the last one left (`quote()`), as a trader docked there would. On the `sell` side the counterparty
 * sells to the market and the world's wallet pays; on the `buy` side the counterparty buys from the market
 * and pays the world. Stops when the payer can't cover another unit or, buying, when stock runs out.
 * @param {Object} world - Stellar object with a market.
 * @param {string} goodName - Good id.
 * @param {number} units - Whole units wanted.
 * @param {'buy'|'sell'} side - The counterparty's side, as in `quote()`.
 * @param {Object} counterparty - Money holder trading with the market (a company or the galaxy).
 * @param {string} reason - One of REASONS.
 * @param {Object} ctx - Day context (`money`, `goodsData`, `internals`).
 * @returns {{units: number, credits: number}} Units traded and credits paid.
 * @example
 * tradeWithMarket(world, 'wheat', 60, 'sell', company, REASONS.PRODUCTION_SALE, ctx); // { units: 60, credits: 216 }
 */
function tradeWithMarket(world, goodName, units, side, counterparty, reason, ctx) {
  const payer = side === 'sell' ? world : counterparty;
  const payee = side === 'sell' ? counterparty : world;
  const stockChange = side === 'sell' ? 1 : -1;
  let traded = 0;
  let credits = 0;
  while (traded < units) {
    const priceCtx = pricingContext(world, goodName, ctx.goodsData, ctx.internals);
    let size = Math.min(units - traded, tradeLimit(priceCtx, ctx.internals));
    if (side === 'buy') {
      size = Math.min(size, world.getMarketStock(goodName));
    }
    if (size <= 0) break;
    const offer = quote(world, goodName, size, side, ctx.goodsData, ctx.internals);
    if (!offer.success) break;
    const affordable = Math.min(size, Math.floor(payer.getBalance() / offer.unitPrice));
    if (affordable <= 0) break;
    const total = affordable * offer.unitPrice;
    if (!ctx.money.transfer(payer, payee, total, reason).success) break;
    world.adjustMarketStock(goodName, stockChange * affordable);
    traded += affordable;
    credits += total;
  }
  return { units: traded, credits };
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
 * @param {number} [share=1] - Share of the day's output the building made, 0 to 1 (D-55): a building that
 *   makes half its output uses half its upkeep goods.
 * @returns {{cost: number, upkeepCarry: Object<string, number>}} Credits paid and the fractions still owed.
 * @example
 * buyUpkeepGoods(world, buildingsData.Farm, { chemicals: 0.5 }, company, ctx); // buys 1 chemicals
 */
function buyUpkeepGoods(world, buildingData, carried, company, ctx, share = 1) {
  const toBuy = {};
  const upkeepCarry = {};
  for (const [goodName, perDay] of Object.entries(dailyUpkeepGoods(buildingData))) {
    const { whole, carry } = splitWhole((carried[goodName] || 0) + (perDay * share));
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
 * Make and sell one production building's output for the day. It makes only what the world's wallet buys
 * (D-55): `capacity` is what it could have made, `made` what it made and sold. Without a market or any
 * output rate it makes nothing and uses no upkeep goods; on a day it makes less than one whole unit (the
 * fraction carries) it uses them in full.
 * @param {Object} world - Stellar object.
 * @param {Object} buildingData - Building definition.
 * @param {string} buildingType - Building type key.
 * @param {Object} record - The world's building record (`getBuildingRecord()`).
 * @param {Object} ctx - Day context.
 * @returns {{product: string, capacity: number, made: number, revenue: number, share: number}} What happened,
 *   with `share` the part of capacity made (0 to 1), which scales upkeep goods.
 * @example
 * produce(world, buildingsData.Farm, 'Farm', world.getBuildingRecord('Farm'), ctx);
 * // { product: 'wheat', capacity: 60, made: 60, revenue: 216, share: 1 }
 */
function produce(world, buildingData, buildingType, record, ctx) {
  const product = resolveProduct(buildingData, record.product);
  const rate = dailyOutput(world, buildingData, product, ctx.goodsData, ctx.internals) * record.count;
  if (!world.marketState || !(rate > 0)) {
    return { product, capacity: 0, made: 0, revenue: 0, share: 0 };
  }
  const { whole, carry } = splitWhole((record.outputCarry || 0) + rate);
  world.setBuildingCarries(buildingType, { outputCarry: carry });
  if (whole === 0) {
    return { product, capacity: 0, made: 0, revenue: 0, share: 1 };
  }
  const sale = tradeWithMarket(world, product, whole, 'sell', ctx.company, REASONS.PRODUCTION_SALE, ctx);
  return { product, capacity: whole, made: sale.units, revenue: sale.credits, share: sale.units / whole };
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

    const result = { buildingType, product: null, capacity: 0, made: 0, revenue: 0, upkeep: 0 };
    let share = 1;
    if (isProducer(buildingData)) {
      const output = produce(world, buildingData, buildingType, record, ctx);
      Object.assign(result, { product: output.product, capacity: output.capacity, made: output.made,
        revenue: output.revenue });
      share = output.share;
    }

    const wages = dailyUpkeepCredits(buildingData, ctx.internals) * record.count;
    if (wages > 0) {
      ctx.money.transfer(ctx.company, world, wages, REASONS.UPKEEP, { allowOverdraft: true });
    }
    const goods = buyUpkeepGoods(world, buildingData, record.upkeepCarry || {}, ctx.company, ctx, share);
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
 * Trade part of each good's gap to ideal stock with the galaxy, at the world's own market prices (D-56). The
 * galaxy acts as an outside trader: it sells a short market goods at the price that market pays sellers (so
 * scarce goods cost more, and a thin wallet pays less and affords fewer), and buys a flooded market's surplus
 * at its buy price (as much as the galaxy holds).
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
      bought += tradeWithMarket(world, goodName, units, 'sell', ctx.galaxy, REASONS.DRIFT, ctx).credits;
    } else if (units < 0) {
      sold += tradeWithMarket(world, goodName, -units, 'buy', ctx.galaxy, REASONS.DRIFT, ctx).credits;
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
