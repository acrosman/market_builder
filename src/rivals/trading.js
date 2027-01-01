/**
 * What a rival's ship carries on a trip it is making anyway (M4.1b, D-187): goods that sell for more where it is going,
 * out of its company's spare stock or bought in the market with company cash, and inputs its factories there are short of.
 * Everything in the hold is the company's (`companyCargo`), as when the player hauls for theirs (D-96).
 */
const { factoryInputGoods } = require('../economy/factories');
const { goodMass } = require('../goods');
const { pricingContext, unitPrice, toWholeCredits, tradeLimit, marketRoom } = require('../pricing');
const { getRivalTuning } = require('./tuning');
const actions = require('./actions');

/** Days of bought-in inputs a ship brings at most: the next visit may be weeks off, but storage is small. */
const INPUT_DAYS = 10;

/**
 * What a company's factories at a world will have to buy over the next days, going by what they used yesterday beyond what
 * the company made there, less what is in stock.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation.
 * @param {Object} world - Stellar object.
 * @returns {Object<string, number>} Whole units by good id; empty at a world it doesn't own.
 * @example
 * factoryShortages(game, company, haven); // { flour: 120 }
 */
function factoryShortages(game, company, world) {
  if (world.owner !== company.name) return {};
  const { made = {}, used = {} } = game.getPriceIndex().getFlows()[world.id] || {};
  return Object.fromEntries(Object.entries(used)
    .map(([goodName, units]) => [goodName, Math.floor((units - (made[goodName] || 0)) * INPUT_DAYS) -
      company.getStock(world.id, goodName)])
    .filter(([, units]) => units > 0));
}

/**
 * The units of a good worth carrying between two worlds, a transaction at a time, each at the price the last one left.
 * @param {Object} route - `{ game, from, to, company }`.
 * @param {string} goodName - Good id.
 * @param {number} wanted - Units the company's own factories at the destination are short of.
 * @returns {{goodName: string, units: number, own: boolean, cost: number, income: number, sells: boolean}[]} Loads: `own`
 *   from company stock (its `cost` is what the market here would pay), the rest bought; `sells` for the market there, the
 *   rest for the company's factories, which save what they would have paid.
 * @example
 * loadsOf({ game, from, to, company }, 'clothing', 0);
 */
function loadsOf({ game, from, to, company }, goodName, wanted) {
  const goodsData = game.getMarket().getGoodsData();
  const internals = game.getInternals();
  const here = pricingContext(from, goodName, goodsData, internals);
  const there = pricingContext(to, goodName, goodsData, internals);
  const kept = from.owner === company.name && factoryInputGoods(from, game.getRecipes()).has(goodName);
  let spare = from.owner === company.name && !kept ? company.getStock(from.id, goodName) : 0;
  let stockHere = from.getMarketStock(goodName);
  let stockThere = to.getMarketStock(goodName);
  let room = marketRoom(there, stockThere, internals);
  let needed = wanted;
  const loads = [];
  while (true) {
    const own = spare > 0;
    const forFactory = needed > 0;
    const size = Math.floor(Math.min(own ? spare : Math.min(stockHere, tradeLimit(here, internals)),
      forFactory ? needed : Math.min(room, tradeLimit(there, internals))));
    if (size <= 0) break;
    const cost = size * toWholeCredits(unitPrice(stockHere, here, own ? 'sell' : 'buy'), own ? 'sell' : 'buy');
    const income = size * toWholeCredits(unitPrice(stockThere, there, forFactory ? 'buy' : 'sell'), forFactory ? 'buy' : 'sell');
    if (income <= cost) break;
    loads.push({ goodName, units: size, own, cost, income, sells: !forFactory });
    if (own) spare -= size; else stockHere -= size;
    if (forFactory) {
      needed -= size;
    } else {
      stockThere += size;
      room -= size;
    }
  }
  return loads;
}

/**
 * Fill the hold for a trip between two worlds with markets.
 * @param {Object} view - A strategy's view.
 * @param {Object} from - The world the ship is at.
 * @param {Object} to - Where it is going.
 * @param {number} spend - The most company cash to put into goods.
 * @returns {Object[]} Events.
 * @example
 * loadForTrip(view, home, haven, 4000); // [{ type: 'bought_goods', goodName: 'clothing', units: 30, cashChange: -2400 }]
 */
function loadForTrip(view, from, to, spend) {
  const { game, company } = view;
  if (!from?.marketState || !to?.marketState || from === to) return [];
  const { tradeMargin, tradeWalletShare } = getRivalTuning(game.getInternals());
  const goodsData = game.getMarket().getGoodsData();
  const needs = factoryShortages(game, company, to);
  const loads = Object.keys(goodsData).flatMap(goodName => loadsOf({ game, from, to, company }, goodName, needs[goodName] || 0))
    .filter(({ cost, income }) => income >= cost * (1 + tradeMargin))
    .map(load => ({ ...load, tons: goodMass(goodsData[load.goodName], load.units) }))
    .sort((a, b) => ((b.income - b.cost) / b.tons) - ((a.income - a.cost) / a.tons));

  let space = game.getMarket().cargoSpaceLeft(view.rival);
  let cash = spend;
  let wallet = to.getBalance() * tradeWalletShare;
  const take = {};
  for (const { goodName, units, own, cost, income, tons, sells } of loads) {
    const share = Math.min(1, space / tons, own ? 1 : Math.max(0, cash) / cost, sells ? Math.max(0, wallet) / income : 1);
    const taken = Math.floor(units * share);
    if (taken <= 0) continue;
    space -= tons * taken / units;
    if (!own) cash -= cost * taken / units;
    if (sells) wallet -= income * taken / units;
    const entry = take[goodName] = take[goodName] || { own: 0, bought: 0 };
    entry[own ? 'own' : 'bought'] += taken;
  }
  return Object.entries(take).flatMap(([goodName, { own, bought }]) => [
    own > 0 ? actions.loadStock(view, from, goodName, own) : null,
    bought > 0 ? actions.buyGoods(view, from, goodName, bought, spend) : null
  ]).filter(Boolean);
}

/**
 * Empty the hold at a world: inputs its factories there are short of into company stock, the rest to the market. What neither
 * takes stays aboard for the next stop.
 * @param {Object} view - A strategy's view.
 * @param {Object} world - The world the ship is at.
 * @returns {Object[]} Events.
 * @example
 * unloadAt(view, haven); // [{ type: 'sold_goods', goodName: 'clothing', units: 30, cashChange: 3300 }]
 */
function unloadAt(view, world) {
  const { game, rival, company } = view;
  const needs = factoryShortages(game, company, world);
  const events = [];
  for (const goodName of Object.keys(rival.companyCargo)) {
    events.push(actions.unloadStock(view, world, goodName, needs[goodName] || 0));
    events.push(actions.sellGoods(view, world, goodName, rival.getCompanyCargoQuantity(goodName)));
  }
  return events.filter(Boolean);
}

module.exports = { loadForTrip, unloadAt };
