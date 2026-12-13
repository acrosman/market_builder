/**
 * One world's day, in the roadmap's order: production into stock or sold, upkeep, the sale of stock not held
 * (M2.2), consumption, then drift. `StellarObject.runDay()` calls `runWorldDay()`; the `worlds` daily step calls that for every world.
 *
 * Money moves only through `money.transfer()`:
 * - the world's wallet pays the owning company for output sold into its market (`production_sale`). A
 *   building makes only what goes into the company's stock (a held good, or any good on a world without a
 *   market; M2.2, D-95) plus what the wallet buys and the market has room for (D-55, D-79)
 * - after every building has run, the company's stock of goods it doesn't hold is sold to the market as far as
 *   the wallet buys and the cap allows (`production_sale`), and so is any stock over capacity
 * - the company pays the world wages and energy (`upkeep`) and buys its upkeep goods from the world's market
 *   (`upkeep_goods`) or, for any shortfall, from the galaxy (`upkeep_import`); these are charges a company
 *   can't refuse, so they may overdraw it. Upkeep goods come from the company's own stock at the world first
 *   (no money moves) and scale with the share of output made (D-55)
 * - consumption moves no money: the population buys from its own market, and the wallet is the same pot
 * - drift brings in what a market is short of, from the galaxy at the world's own market price, through
 *   `quote()`, as an outside trader would (`drift`, D-56). It never takes a surplus away: raw goods leave a
 *   world only through trade, a factory or retail (D-78)
 * Market stock changes only through `world.adjustMarketStock()`, buildings only through `world.buildings`
 * (`WorldBuildings`, src/buildings.js).
 */

const { REASONS } = require('./money');
const { pricingContext, quote, quotePurchase, tradeLimit, marketRoom } = require('../pricing');
const { dailyBasket, getDemandTuning } = require('./demand');
const { storageCapacity, stockRoom } = require('./companyStock');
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
 * and pays the world. Stops when the payer can't cover another unit, when (selling) the market is full
 * (`marketRoom()`, D-79), or (buying) when stock runs out.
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
    size = side === 'buy'
      ? Math.min(size, world.getMarketStock(goodName))
      : Math.min(size, marketRoom(priceCtx, world.getMarketStock(goodName), ctx.internals));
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
 * Make one production building's output for the day and send it on (D-55 restated, M2.2): into the company's
 * stock at the world if the company holds the good (D-95), or if the world has no market, as far as storage has
 * room; the rest sold into the market as far as the world's wallet buys and the market has room (D-79). Own
 * buildings that use the good come first from M2.3. `capacity` is what it could have made, `made` what went
 * into stock or was sold, `stocked` the part that went into stock. `full` says the market had no room left for
 * the product afterwards. On a day it makes less than one whole unit (the fraction carries) it uses its upkeep
 * goods in full.
 * @param {Object} world - Stellar object.
 * @param {Object} buildingData - Building definition.
 * @param {Object} instance - The building (from `world.buildings.list()`).
 * @param {Object} ctx - Day context.
 * @returns {{product: string, capacity: number, made: number, stocked: number, revenue: number, share: number,
 *   full: boolean}} What happened, with `share` the part of capacity made (0 to 1), which scales upkeep goods.
 * @example
 * produce(world, buildingsData.Farm, world.buildings.get(1), ctx);
 * // { product: 'wheat', capacity: 60, made: 60, stocked: 0, revenue: 216, share: 1, full: false }
 */
function produce(world, buildingData, instance, ctx) {
  const product = resolveProduct(buildingData, instance.product);
  const rate = dailyOutput(world, buildingData, product, ctx.goodsData, ctx.internals);
  if (!(rate > 0)) {
    return { product, capacity: 0, made: 0, stocked: 0, revenue: 0, share: 0, full: false };
  }
  const { whole, carry } = splitWhole((instance.outputCarry || 0) + rate);
  world.buildings.setCarries(instance.id, { outputCarry: carry });
  if (whole === 0) {
    return { product, capacity: 0, made: 0, stocked: 0, revenue: 0, share: 1, full: false };
  }

  const hasMarket = Boolean(world.marketState);
  const company = ctx.company;
  const toStock = !hasMarket || company.isHeld(world.id, product);
  const stocked = toStock ? Math.min(whole, stockRoom(company, world, ctx.buildingsData)) : 0;
  if (stocked > 0) {
    company.addStock(world.id, product, stocked);
  }
  const rest = whole - stocked;
  const sale = hasMarket && rest > 0
    ? tradeWithMarket(world, product, rest, 'sell', company, REASONS.PRODUCTION_SALE, ctx)
    : { units: 0, credits: 0 };
  const full = hasMarket &&
    marketRoom(pricingContext(world, product, ctx.goodsData, ctx.internals), world.getMarketStock(product), ctx.internals) === 0;
  const made = stocked + sale.units;
  return { product, capacity: whole, made, stocked, revenue: sale.credits, share: made / whole, full };
}

/**
 * Run each building on its own (D-60): make its product, sell it, pay its upkeep. Nothing runs on a world no
 * company owns.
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

  for (const instance of world.buildings.list()) {
    const buildingData = ctx.buildingsData?.[instance.type];
    if (!buildingData) continue;

    const result = { buildingId: instance.id, buildingType: instance.type, product: null, capacity: 0, made: 0,
      stocked: 0, revenue: 0, upkeep: 0, full: false };
    let share = 1;
    if (isProducer(buildingData)) {
      const output = produce(world, buildingData, instance, ctx);
      Object.assign(result, { product: output.product, capacity: output.capacity, made: output.made,
        stocked: output.stocked, revenue: output.revenue, full: output.full });
      share = output.share;
    }

    const wages = dailyUpkeepCredits(buildingData, ctx.internals);
    if (wages > 0) {
      ctx.money.transfer(ctx.company, world, wages, REASONS.UPKEEP, { allowOverdraft: true });
    }
    const goods = buyUpkeepGoods(world, buildingData, instance.upkeepCarry || {}, ctx.company, ctx, share);
    world.buildings.setCarries(instance.id, { upkeepCarry: goods.upkeepCarry });
    result.upkeep = wages + goods.cost;

    revenue += result.revenue;
    upkeep += result.upkeep;
    production.push(result);
  }
  return { production, revenue, upkeep };
}

/**
 * Sell the company's stock at a world that it doesn't hold (D-95): goods unloaded there, or left from before the
 * hold was turned off. Held stock over capacity sells too (capacity can fall). Sold into the world's market as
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
  let excess = Math.max(0, company.getStockTotal(world.id) - storageCapacity(world, ctx.buildingsData));
  // Goods not held sell first, so any excess left after them comes out of held goods.
  const entries = Object.entries(company.getStockAt(world.id))
    .map(([goodName, units]) => ({ goodName, units, held: company.isHeld(world.id, goodName) }))
    .sort((a, b) => Number(a.held) - Number(b.held));
  for (const { goodName, units, held } of entries) {
    const toSell = held ? Math.min(units, excess) : units;
    if (toSell <= 0) continue;
    const sale = tradeWithMarket(world, goodName, toSell, 'sell', company, REASONS.PRODUCTION_SALE, ctx);
    if (sale.units > 0) {
      company.removeStock(world.id, goodName, sale.units);
      sold[goodName] = sale.units;
      revenue += sale.credits;
      excess = Math.max(0, excess - sale.units);
    }
  }
  return { sold, revenue };
}

/**
 * The population consumes its daily basket from the market. No money moves.
 * @param {Object} world - Stellar object with a market.
 * @param {Object} ctx - Day context (`internals`).
 * @returns {{consumed: Object<string, number>, shortages: Object<string, number>}} Units consumed, and units
 *   wanted but not in stock, by good id.
 * @example
 * consume(farmWorld, ctx); // { consumed: { bread: 13, clothing: 3 }, shortages: {} }
 */
function consume(world, ctx) {
  const consumed = {};
  const shortages = {};
  for (const [goodName, wanted] of Object.entries(dailyBasket(world, ctx.internals))) {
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
    if (!dealsIn(world, goodName, good, basket) || !(good.value > 0)) continue;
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
 * @param {Object} ctx - Day context: `{ money, galaxy, company, goodsData, buildingsData, internals }`, where
 *   company is the world's owner or null for an Independent world.
 * @returns {{worldId: number, worldName: string, owner: string, production: Object[],
 *   stockSold: Object<string, number>, revenue: number, upkeep: number, consumed: Object<string, number>,
 *   shortages: Object<string, number>, drift: {bought: number}}} What happened, for the day's report.
 * @example
 * const summary = runWorldDay(world, ctx);
 */
function runWorldDay(world, ctx) {
  const buildings = runBuildings(world, ctx);
  const hasMarket = Boolean(world.marketState);
  const stockSale = hasMarket && ctx.company ? sellStock(world, ctx) : { sold: {}, revenue: 0 };
  const consumption = hasMarket ? consume(world, ctx) : { consumed: {}, shortages: {} };
  const traded = hasMarket ? drift(world, ctx) : { bought: 0 };
  return {
    worldId: world.id,
    worldName: world.name,
    owner: world.owner,
    production: buildings.production,
    stockSold: stockSale.sold,
    revenue: buildings.revenue + stockSale.revenue,
    upkeep: buildings.upkeep,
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
