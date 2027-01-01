/**
 * Retail (M2.4, D-63, D-68, D-115, D-117): how finished goods reach a world's people.
 *
 * Every world with a market has built-in retail: its population takes its basket (src/economy/demand.js) from
 * market stock, with no money moving, since the market already paid for its stock (`consume()` in worldDay.js).
 * A company's Retail Centers sell first. Each serves up to its building's `retail` share (percent) of each basket
 * good the population wants that day (D-115), in the world's building order. A center sells from the company's
 * stock at the world first (today's factory output included: the plan counts retail as an own consumer, D-61),
 * then buys from the local market what it lacks while the market's price is below its retail price (D-68,
 * `retail_stock`, within the company's cash above its reserve, D-110). Its price is the market's buy price ×
 * `retail.priceMarkup`; the world's wallet pays the company (`retail_sale`) for as many units as it can afford.
 * Built-in retail covers the rest of the day's demand.
 *
 * New money (D-54, D-117): the part of a Retail Center's own-stock sales that the world's buildings made today
 * counts like output sold into the market (`todaysOutput`); stored, hauled and market-bought goods don't (D-99).
 * Money moves only through `money.transfer()` (directly or via `tradeWithMarket()`), stock only through the
 * company's methods.
 */

const { REASONS } = require('./money');
const { pricingContext, unitPrice, toWholeCredits, quote } = require('../pricing');
const { tradeWithMarket } = require('./marketTrade');
const { companyCashReserve } = require('./factoryTuning');
const { runningBuildings } = require('../buildings');

/** Used when `game_internals.json` has no `retail` block. Keep in step with that file. */
const DEFAULT_RETAIL_TUNING = Object.freeze({ priceMarkup: 1.1 });

/**
 * Read the retail tuning block, falling back to the default.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{priceMarkup: number}} Retail tuning.
 * @example
 * getRetailTuning(game.getInternals()).priceMarkup; // 1.1
 */
function getRetailTuning(internals = {}) {
  const markup = internals?.retail?.priceMarkup;
  return { priceMarkup: Number.isFinite(markup) && markup >= 1 ? markup : DEFAULT_RETAIL_TUNING.priceMarkup };
}

/**
 * The share of each basket good's daily demand a building serves as a Retail Center, 0 to 1 (buildings.json
 * `retail`, a percent). 0 for any other building.
 * @param {Object} buildingData - Building definition.
 * @returns {number} Share of demand.
 * @example
 * retailShare(buildingsData['Retail Center']); // 0.4
 */
function retailShare(buildingData) {
  const percent = Number(buildingData?.retail);
  return Number.isFinite(percent) && percent > 0 ? Math.min(1, percent / 100) : 0;
}

/**
 * Whether a building is a Retail Center: it has a retail share.
 * @param {Object} buildingData - Building definition.
 * @returns {boolean} True for a Retail Center.
 * @example
 * isRetailCenter(buildingsData['Retail Center']); // true
 */
function isRetailCenter(buildingData) {
  return retailShare(buildingData) > 0;
}

/**
 * A Retail Center's unit price for a good today: the market's buy price at its stock now × `priceMarkup`, in
 * whole credits rounded up (the market's favour, as `quote()` rounds a buy). 0 when the world has no market or the
 * good is unknown.
 * @param {Object} world - Stellar object.
 * @param {string} goodName - Good id.
 * @param {Object} ctx - Day context (`goodsData`, `internals`).
 * @returns {number} Whole credits.
 * @example
 * retailUnitPrice(farmWorld, 'bread', ctx); // 60 where the market sells bread at 50
 */
function retailUnitPrice(world, goodName, ctx) {
  if (!world?.marketState) return 0;
  const priceCtx = pricingContext(world, goodName, ctx.goodsData, ctx.internals);
  if (!priceCtx) return 0;
  const buy = unitPrice(world.getMarketStock(goodName), priceCtx, 'buy');
  return toWholeCredits(buy * getRetailTuning(ctx.internals).priceMarkup, 'buy');
}

/**
 * Plan the day's Retail Center capacity on a world (D-115): in building order, each center may sell up to its
 * share of each good the population wants today (rounded down), and all of them together no more than the demand.
 * @param {Object} world - Stellar object with buildings.
 * @param {Object<string, number>} basket - Units wanted today by good id (`dailyBasket()`).
 * @param {Object} ctx - Day context (`buildingsData`).
 * @returns {{centers: {instance: Object, capacity: Object<string, number>}[], total: Object<string, number>}}
 *   Each center's capacity, and the total by good id (goods with none left out).
 * @example
 * planRetail(farmWorld, { bread: 58 }, ctx); // { centers: [{ instance, capacity: { bread: 23 } }], total: { bread: 23 } }
 */
function planRetail(world, basket, ctx) {
  const centers = [];
  const total = {};
  for (const instance of runningBuildings(world)) {
    const share = retailShare(ctx.buildingsData?.[instance.type]);
    if (share <= 0) continue;
    const capacity = {};
    for (const [goodName, wanted] of Object.entries(basket || {})) {
      const units = Math.min(Math.floor(wanted * share + 1e-9), wanted - (total[goodName] || 0));
      if (units > 0) {
        capacity[goodName] = units;
        total[goodName] = (total[goodName] || 0) + units;
      }
    }
    centers.push({ instance, capacity });
  }
  return { centers, total };
}

/**
 * Share units out across the centers in order, each up to what it has left of its capacity for the good.
 * @param {{capacity: Object<string, number>}[]} centers - Planned centers.
 * @param {Object<string, number>} used - Units already given to each center, by index; updated.
 * @param {string} goodName - Good id.
 * @param {number} units - Units to share out.
 * @returns {number[]} Units per center, by index.
 * @example
 * shareOut([{ capacity: { bread: 23 } }, { capacity: { bread: 23 } }], {}, 'bread', 30); // [23, 7]
 */
function shareOut(centers, used, goodName, units) {
  let left = units;
  return centers.map((center, index) => {
    const room = Math.max(0, (center.capacity[goodName] || 0) - (used[index] || 0));
    const given = Math.min(room, left);
    used[index] = (used[index] || 0) + given;
    left -= given;
    return given;
  });
}

/**
 * Sell units to the population at the retail price, the world's wallet paying the company, for as many as it can
 * afford.
 * @param {Object} world - Stellar object (the payer).
 * @param {number} units - Units on offer.
 * @param {number} price - Unit price.
 * @param {Object} ctx - Day context with `money` and `company`.
 * @returns {number} Units paid for.
 * @example
 * sellToPeople(world, 20, 60, ctx); // 20 when the wallet holds at least 1,200
 */
function sellToPeople(world, units, price, ctx) {
  const affordable = Math.min(units, Math.floor(world.getBalance() / price));
  if (affordable <= 0) return 0;
  return ctx.money.transfer(world, ctx.company, affordable * price, REASONS.RETAIL_SALE).success ? affordable : 0;
}

/**
 * Run the planned Retail Centers for the day: for each good, sell from the company's stock first, then buy what
 * is still wanted from the market (below the retail price, within cash above the reserve) and sell it on. Goods
 * bought that the wallet can't pay for stay in the company's stock.
 * @param {Object} world - Stellar object with a market.
 * @param {Object} plan - `planRetail()`'s result.
 * @param {Object} ctx - Day context with `company`, `money`, `goodsData`, `internals`.
 * @param {Object<string, number>} [madeToday={}] - Units the world's buildings made today by good id, for D-117.
 * @returns {{sold: Object<string, number>, revenue: number, cost: number, todaysOutput: number,
 *   centers: {buildingId: number, sold: Object<string, number>, fromStock: Object<string, number>,
 *   fromMarket: Object<string, number>, revenue: number, cost: number, cashShort: boolean}[]}} Units sold by good id,
 *   credits received and paid the market, credits from today's own output (counted as production sales, D-117), and each center's
 *   part (`cashShort`: the company's cash reserve kept it from buying goods worth reselling).
 * @example
 * runRetail(world, planRetail(world, basket, ctx), ctx, { bread: 60 }); // { sold: { bread: 23 }, revenue: 1380, ... }
 */
function runRetail(world, plan, ctx, madeToday = {}) {
  const company = ctx.company;
  const centers = plan.centers.map(({ instance }) => ({
    buildingId: instance.id, sold: {}, fromStock: {}, fromMarket: {}, revenue: 0, cost: 0, cashShort: false
  }));
  const result = { sold: {}, revenue: 0, cost: 0, todaysOutput: 0, centers };
  if (!company || !world.marketState) return result;

  for (const [goodName, capacity] of Object.entries(plan.total)) {
    const price = retailUnitPrice(world, goodName, ctx);
    if (price <= 0) continue;
    const used = {};

    const ownUnits = sellToPeople(world, Math.min(capacity, company.getStock(world.id, goodName)), price, ctx);
    if (ownUnits > 0) {
      company.removeStock(world.id, goodName, ownUnits);
      result.todaysOutput += Math.min(ownUnits, Math.max(0, madeToday[goodName] || 0)) * price;
      shareOut(plan.centers, used, goodName, ownUnits).forEach((units, index) => {
        if (units > 0) centers[index].fromStock[goodName] = units;
      });
    }

    let marketUnits = 0;
    let cost = 0;
    const wanted = Math.min(capacity - ownUnits, Math.floor(world.getBalance() / price));
    if (wanted > 0) {
      const budget = Math.max(0, company.getBalance() - companyCashReserve(company, ctx.internals));
      const bought = tradeWithMarket(world, goodName, wanted, 'buy', company, REASONS.RETAIL_STOCK, ctx,
        { budget, maxUnitPrice: price - 1 });
      cost = bought.credits;
      if (bought.units < wanted) {
        // Stopped by the cash reserve, rather than an empty market or a price not worth paying
        const next = quote(world, goodName, 1, 'buy', ctx.goodsData, ctx.internals);
        if (next.success && next.unitPrice < price && next.unitPrice > budget - cost) {
          centers.forEach((center) => { center.cashShort = true; });
        }
      }
      marketUnits = bought.units > 0 ? sellToPeople(world, bought.units, price, ctx) : 0;
      if (bought.units > marketUnits) company.addStock(world.id, goodName, bought.units - marketUnits);
      const given = shareOut(plan.centers, used, goodName, marketUnits);
      let costLeft = cost;
      given.forEach((units, index) => {
        if (units <= 0) return;
        centers[index].fromMarket[goodName] = units;
        const part = Math.floor(cost * units / bought.units);
        centers[index].cost += part;
        costLeft -= part;
      });
      // Rounding, and goods the wallet couldn't take, are charged to the first center so the parts add up.
      if (costLeft > 0 && centers.length > 0) centers[0].cost += costLeft;
    }

    const sold = ownUnits + marketUnits;
    if (sold > 0) result.sold[goodName] = sold;
    result.revenue += sold * price;
    result.cost += cost;
    centers.forEach((center) => {
      const units = (center.fromStock[goodName] || 0) + (center.fromMarket[goodName] || 0);
      if (units > 0) {
        center.sold[goodName] = units;
        center.revenue += units * price;
      }
    });
  }
  return result;
}

module.exports = {
  DEFAULT_RETAIL_TUNING,
  getRetailTuning,
  retailShare,
  isRetailCenter,
  retailUnitPrice,
  planRetail,
  runRetail
};
