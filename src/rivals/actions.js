/**
 * What a rival company can do, each under the rule the player follows: building and buying need the ship at the world
 * (D-136, D-137), borrowing and repaying work from anywhere (D-143). Strategies act only through these.
 *
 * Each returns an event for the day's report, `{ type, companyName, cashChange, ... }`, or null when nothing happened.
 * `cashChange` is what it did to the company's cash, which the harness's profit check adds up.
 */
const bank = require('../bank');
const { constructBuilding, quoteConstruction } = require('../construction');
const { createConstructionPayment } = require('../economy/companyFinance');
const { purchaseWorld, askingPrice } = require('../acquisition');
const { isForSale } = require('../ownership');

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

module.exports = { buildCost, build, borrow, repay, buyWorld };
