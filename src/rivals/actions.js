/**
 * What a rival company can do, each under the rule the player follows: building, mothballing, buying and trading need the
 * ship at the world (D-136, D-137), borrowing and repaying work from anywhere (D-143). Strategies act only through these.
 *
 * Each returns an event for the day's report, `{ type, companyName, cashChange, ... }`, or null when nothing happened.
 * `cashChange` is what it did to the company's cash, which the harness's profit check adds up.
 */
const bank = require('../bank');
const { constructBuilding, quoteConstruction } = require('../construction');
const { createConstructionPayment } = require('../economy/companyFinance');
const { purchaseWorld, askingPrice } = require('../acquisition');
const { isForSale } = require('../ownership');
const worldSale = require('../worldSale');
const { REASONS } = require('../economy/money');
const { tradeWithMarket } = require('../economy/marketTrade');
const { stockRoom, unitsThatFit } = require('../economy/companyStock');

/**
 * Pricing arguments construction needs.
 * @param {Object} game - The game.
 * @returns {{goodsData: Object, internals: Object, recipes: Object}} Pricing.
 * @example
 * pricingOf(game);
 */
function pricingOf(game) {
  return { goodsData: game.getMarket().getGoodsData(), internals: game.getInternals(), recipes: game.getRecipes() };
}

/**
 * What a building would cost at a world, changing nothing.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @param {{type: string, product: (string|undefined)}} plan - What to build.
 * @returns {number|null} Whole credits, or null when it can't be built there.
 * @example
 * buildCost(game, world, { type: 'Factory', product: 'flour' }); // 6400
 */
function buildCost(game, world, { type, product }) {
  const quoted = quoteConstruction(world, type, game.getBuildingsData(), pricingOf(game), { product });
  return quoted.success ? quoted.total : null;
}

/**
 * Build at a world the company owns and the ship is at, paid from company cash alone.
 * @param {Object} view - A strategy's view: `{ game, rival, company }`.
 * @param {Object} world - Stellar object.
 * @param {{type: string, product: (string|undefined)}} plan - What to build.
 * @returns {Object|null} A `built` event.
 * @example
 * build(view, world, { type: 'Factory', product: 'flour' });
 */
function build({ game, rival, company }, world, { type, product }) {
  if (rival.at !== world.id || world.owner !== company.name) return null;
  const payment = createConstructionPayment({ money: game.getMoney(), company, player: null, galaxy: game.getGalaxy() });
  const result = constructBuilding(world, type, game.getBuildingsData(), payment, pricingOf(game), { product });
  return result.success
    ? { type: 'built', companyName: company.name, worldId: world.id, buildingType: type, product: result.product,
      cashChange: -result.totalCost }
    : null;
}

/**
 * Borrow on the company's credit line.
 * @param {Object} view - A strategy's view.
 * @param {number} amount - Whole credits.
 * @param {number} [extraCollateral=0] - A world bought with it at once; see `bank.describeCredit()`.
 * @returns {Object|null} A `borrowed` event.
 * @example
 * borrow(view, 5000);
 */
function borrow({ game, company }, amount, extraCollateral = 0) {
  return bank.borrow(game, company, amount, extraCollateral).success
    ? { type: 'borrowed', companyName: company.name, cashChange: amount }
    : null;
}

/**
 * Pay off what it can of the company's debt.
 * @param {Object} view - A strategy's view.
 * @param {number} amount - Whole credits to pay; no more than is owed is taken.
 * @returns {Object|null} A `repaid` event.
 * @example
 * repay(view, 500);
 */
function repay({ game, company }, amount) {
  const result = bank.repay(game, company, amount);
  return result.success ? { type: 'repaid', companyName: company.name, cashChange: -result.vars.amount } : null;
}

/**
 * Buy the world the ship is at, from company cash. Borrow first with `borrow()`, counting the world.
 * @param {Object} view - A strategy's view.
 * @param {Object} world - Stellar object.
 * @returns {Object|null} A `bought` event.
 * @example
 * buyWorld(view, world);
 */
function buyWorld({ game, rival, company }, world) {
  if (rival.at !== world.id || !isForSale(world) || company.getBalance() < askingPrice(game, world)) return null;
  const result = purchaseWorld(game, company, world);
  return result.success
    ? { type: 'bought', companyName: company.name, worldId: world.id, cashChange: -result.quote.price }
    : null;
}

/**
 * Sell the world the ship is at to its people, or abandon it when they can pay nothing (M4.1c).
 * @param {Object} view - A strategy's view.
 * @param {Object} world - Stellar object.
 * @returns {Object|null} A `sold` event.
 * @example
 * sellWorld(view, world);
 */
function sellWorld({ game, rival, company }, world) {
  if (rival.at !== world.id) return null;
  const result = worldSale.sellWorld(game, company, world);
  return result.success
    ? { type: 'sold', companyName: company.name, worldId: world.id, price: result.quote.price,
      cashChange: result.cashChange }
    : null;
}

/**
 * Mothball a building, or reopen one, at a world the company owns and the ship is at (M3.3).
 * @param {Object} view - A strategy's view.
 * @param {Object} world - Stellar object.
 * @param {number} buildingId - A finished building.
 * @param {boolean} mothballed - True to mothball it, false to reopen it.
 * @returns {Object|null} A `mothballed` or `reopened` event.
 * @example
 * setMothballed(view, home, 1, true);
 */
function setMothballed({ rival, company }, world, buildingId, mothballed) {
  const building = world.buildings.get(buildingId);
  if (rival.at !== world.id || world.owner !== company.name || !building || Boolean(building.mothballed) === mothballed) return null;
  world.buildings.setMothballed(buildingId, mothballed);
  return { type: mothballed ? 'mothballed' : 'reopened', companyName: company.name, worldId: world.id, buildingId,
    buildingType: building.type, product: building.product, cashChange: 0 };
}

/**
 * Buy or sell company goods between the hold and the market the ship is at.
 * @param {Object} view - A strategy's view.
 * @param {Object} world - Stellar object with a market.
 * @param {string} goodName - Good id.
 * @param {number} units - Whole units wanted; fewer trade when stock, room or money runs out.
 * @param {'buy'|'sell'} side - The company's side.
 * @param {number} [budget] - Most credits to spend buying.
 * @returns {{units: number, credits: number}} What traded.
 * @example
 * tradeHere(view, haven, 'clothing', 30, 'sell');
 */
function tradeHere({ game, rival, company }, world, goodName, units, side, budget) {
  if (rival.at !== world.id || !world.marketState || !(units > 0)) return { units: 0, credits: 0 };
  return tradeWithMarket(world, goodName, units, side, company,
    side === 'buy' ? REASONS.TRADE_PURCHASE : REASONS.COMPANY_CARGO_SALE,
    { money: game.getMoney(), goodsData: game.getMarket().getGoodsData(), internals: game.getInternals() }, { budget });
}

/**
 * Whole units of a good the hold still has room for, up to a number.
 * @param {Object} view - A strategy's view.
 * @param {string} goodName - Good id.
 * @param {number} units - Whole units wanted.
 * @returns {number} Whole units.
 * @example
 * holdFits(view, 'wheat', 2000); // 1000
 */
function holdFits({ game, rival }, goodName, units) {
  const market = game.getMarket();
  return Math.min(units, unitsThatFit(market.getGoodsData()[goodName], market.cargoSpaceLeft(rival)));
}

/**
 * Buy goods for the company into the hold, from the market the ship is at.
 * @param {Object} view - A strategy's view.
 * @param {Object} world - Stellar object.
 * @param {string} goodName - Good id.
 * @param {number} units - Whole units, cut to what the hold takes.
 * @param {number} [budget] - Most credits to spend.
 * @returns {Object|null} A `bought_goods` event.
 * @example
 * buyGoods(view, home, 'clothing', 30, 4000);
 */
function buyGoods(view, world, goodName, units, budget) {
  const bought = tradeHere(view, world, goodName, holdFits(view, goodName, units), 'buy', budget);
  if (bought.units <= 0) return null;
  view.rival.addCompanyCargo(goodName, bought.units);
  return { type: 'bought_goods', companyName: view.company.name, worldId: world.id, goodName, units: bought.units,
    cashChange: -bought.credits };
}

/**
 * Sell the company's goods from the hold to the market the ship is at, the world paying the company (D-96).
 * @param {Object} view - A strategy's view.
 * @param {Object} world - Stellar object.
 * @param {string} goodName - Good id.
 * @param {number} units - Whole units, cut to what is aboard.
 * @returns {Object|null} A `sold_goods` event.
 * @example
 * sellGoods(view, haven, 'clothing', 30);
 */
function sellGoods(view, world, goodName, units) {
  const sold = tradeHere(view, world, goodName, Math.min(units, view.rival.getCompanyCargoQuantity(goodName)), 'sell');
  if (sold.units <= 0) return null;
  view.rival.removeCompanyCargo(goodName, sold.units);
  return { type: 'sold_goods', companyName: view.company.name, worldId: world.id, goodName, units: sold.units,
    cashChange: sold.credits };
}

/**
 * Move the company's goods from its stock at a world into the hold (D-67).
 * @param {Object} view - A strategy's view.
 * @param {Object} world - A world the company owns.
 * @param {string} goodName - Good id.
 * @param {number} units - Whole units, cut to what is stored and what the hold takes.
 * @returns {Object|null} A `loaded` event.
 * @example
 * loadStock(view, home, 'wheat', 60);
 */
function loadStock(view, world, goodName, units) {
  const { rival, company } = view;
  if (rival.at !== world.id || world.owner !== company.name) return null;
  const moved = holdFits(view, goodName, Math.min(units, company.getStock(world.id, goodName)));
  if (!(moved > 0)) return null;
  company.removeStock(world.id, goodName, moved);
  rival.addCompanyCargo(goodName, moved);
  return { type: 'loaded', companyName: company.name, worldId: world.id, goodName, units: moved, cashChange: 0 };
}

/**
 * Move the company's goods from the hold into its stock at a world, within its storage (D-67).
 * @param {Object} view - A strategy's view.
 * @param {Object} world - A world the company owns.
 * @param {string} goodName - Good id.
 * @param {number} units - Whole units, cut to what is aboard and what fits.
 * @returns {Object|null} An `unloaded` event.
 * @example
 * unloadStock(view, haven, 'flour', 200);
 */
function unloadStock(view, world, goodName, units) {
  const { game, rival, company } = view;
  if (rival.at !== world.id || world.owner !== company.name) return null;
  const goodsData = game.getMarket().getGoodsData();
  const moved = Math.min(units, rival.getCompanyCargoQuantity(goodName),
    unitsThatFit(goodsData[goodName], stockRoom(company, world, game.getBuildingsData(), goodsData)));
  if (!(moved > 0)) return null;
  rival.removeCompanyCargo(goodName, moved);
  company.addStock(world.id, goodName, moved);
  return { type: 'unloaded', companyName: company.name, worldId: world.id, goodName, units: moved, cashChange: 0 };
}

module.exports = { buildCost, build, borrow, repay, buyWorld, sellWorld, setMothballed, buyGoods, sellGoods, loadStock, unloadStock };
