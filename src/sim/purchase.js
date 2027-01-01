/**
 * Buying a world during a harness run (M3.1), by the game's own rules (`purchaseWorld()`): on the first day the company's
 * cash, the player's credits and the bank cover the price and every building waiting for the world, it buys, borrows
 * what is missing for the buildings, and builds them. The harness has no ship, so nobody has to be there.
 */
const bank = require('../bank');
const { quoteWorld, purchaseWorld } = require('../acquisition');
const { companyCashReserve } = require('../economy/factoryTuning');
const { isForSale } = require('../ownership');
const { estimateBuildCost, placeBuilds } = require('./scenario');

/**
 * Set up the purchase a run is to make.
 * @param {Object} scenario - From `createScenario()`; what is built is added to its `buildings`.
 * @param {string|null} className - Class of the world to buy, or null for none.
 * @returns {{beforeDay: Function, getPurchase: Function}} `beforeDay(day)` buys when it can; `getPurchase()` is
 *   `{ day, worldName, price, buildCost, borrowed }`, or null while nothing was bought.
 * @throws {Error} When the galaxy has no world of the class for sale.
 * @example
 * const buyer = createBuyer(scenario, 'Earth-like');
 * buyer.beforeDay(1);
 */
function createBuyer(scenario, className) {
  const { game, company, homeWorld, waiting } = scenario;
  let purchase = null;
  if (!className) {
    return { beforeDay: () => {}, getPurchase: () => null };
  }
  const world = game.getUniverse().stellarObjects.find((candidate) => candidate.className === className && isForSale(candidate));
  if (!world) {
    throw new Error(`No ${className} for sale in this galaxy`);
  }

  const beforeDay = (day) => {
    if (purchase || !game.findCorporation(company.name)) return; // the bank may have dissolved it (M3.2)
    const player = game.getPlayer();
    const { price } = quoteWorld(game, company, world, player);
    // Material prices move as the builds buy them, so allow a tenth more than each costs alone.
    const buildCost = Math.ceil(waiting.reduce((sum, { type }) => sum + estimateBuildCost(game, world, type), 0) * 1.1);
    const reserve = companyCashReserve(company, game.getInternals());
    const { available } = bank.describeCredit(game, company, price);
    const funds = Math.max(0, company.getBalance()) + player.getBalance() + available;
    if (funds < price + buildCost + reserve) return;

    const debtBefore = company.getOutstandingDebt();
    const result = purchaseWorld(game, company, world, player);
    if (!result.success) return;
    const missing = buildCost + reserve - company.getBalance();
    if (missing > 0) {
      bank.borrow(game, company, Math.min(missing, bank.describeCredit(game, company).available));
    }
    const placed = placeBuilds(game, company, homeWorld, waiting, new Map([[className, world]]));
    scenario.buildings.push(...placed.map((entry) => ({ ...entry, granted: false })));
    purchase = {
      day,
      worldName: world.name,
      price,
      buildCost: placed.reduce((sum, { cost }) => sum + cost, 0),
      borrowed: company.getOutstandingDebt() - debtBefore
    };
  };
  return { beforeDay, getPurchase: () => purchase };
}

/**
 * Set up paying the company's loan down during the run, as a sensible player would: each day, all cash beyond twice the
 * reserve its Factories keep (M3.4). Without it a loan stays as large as it was drawn, and its interest with it.
 * @param {{game: Object, company: Object}} scenario - From `createScenario()`.
 * @param {boolean} repays - Whether the run repays at all.
 * @returns {{beforeDay: Function}} `beforeDay()` repays what the company can spare.
 * @example
 * createRepayer(scenario, true).beforeDay();
 */
function createRepayer({ game, company }, repays) {
  const beforeDay = () => {
    const spare = company.getBalance() - 2 * companyCashReserve(company, game.getInternals());
    if (repays && spare > 0 && company.getOutstandingDebt() > 0) {
      bank.repay(game, company, spare);
    }
  };
  return { beforeDay };
}

module.exports = { createBuyer, createRepayer };
