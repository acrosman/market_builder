/**
 * The economy's daily steps, run in order by `src/time/dailyCycle.js`:
 * - `runWorldsStep`: every world's `runDay()` (production and sales, upkeep, consumption, drift)
 * - `runMoneyGrowthStep`: new money for the worlds that sold production today (`moneyGrowth.js`, D-54)
 * - `runRecirculationStep`: the galaxy's gap to its target, to or from world wallets (`recirculation.js`)
 * - `runInterestStep`: the week's interest on company credit lines (`src/bank.js`, M1.9)
 *
 * Each step takes the daily cycle's context `{ game, day, report, tuning }` and adds what happened to the
 * report: `report.worlds` (summaries of company-owned worlds), `report.player` (the player's companies'
 * totals, shown as one console line a day, D-52), `report.growth`, `report.recirculation` and `report.interest`.
 */

const { runRecirculation } = require('./recirculation');
const { runMoneyGrowth } = require('./moneyGrowth');
const { runInterest } = require('../bank');

/**
 * Run every world's day and record the totals for the player's companies.
 * @param {Object} context - Daily cycle context.
 * @param {Object} context.game - The game.
 * @param {Object} context.report - The day's report, added to here.
 * @returns {void}
 * @example
 * runWorldsStep({ game, day: 3, report, tuning });
 */
function runWorldsStep({ game, report }) {
  const shared = {
    money: game.getMoney(),
    galaxy: game.getGalaxy(),
    goodsData: game.getMarket().getGoodsData(),
    buildingsData: game.getBuildingsData(),
    recipes: game.getRecipes(),
    internals: game.getInternals()
  };
  const playerCompanies = new Set(game.getPlayer()?.getOwnedCorporations?.(game.getCorporations()) || []);
  const player = { revenue: 0, upkeep: 0, inputs: 0, net: 0, buildings: 0 };
  report.worlds = [];

  for (const world of game.getUniverse()?.stellarObjects || []) {
    // An Independent world has no company, so its buildings don't run (game.findCorporation finds none).
    const company = game.findCorporation(world.owner);
    const summary = world.runDay({ ...shared, company });
    if (!company) continue;
    report.worlds.push(summary);
    if (playerCompanies.has(company)) {
      player.revenue += summary.revenue;
      player.upkeep += summary.upkeep;
      player.inputs += summary.inputs || 0;
      player.buildings += summary.production.filter(({ mothballed }) => !mothballed).length;
    }
  }

  player.net = player.revenue - player.upkeep - player.inputs;
  report.player = player;
}

/**
 * Grow the money supply through the galaxy and pay it to the worlds whose buildings sold production today,
 * from the worlds step's summaries (`report.worlds`). Runs after the worlds step.
 * @param {Object} context - Daily cycle context.
 * @param {Object} context.game - The game.
 * @param {Object} context.report - The day's report, read from (`worlds`) and added to (`growth`).
 * @returns {void}
 * @example
 * runMoneyGrowthStep({ game, day: 3, report, tuning });
 */
function runMoneyGrowthStep({ game, report }) {
  const sales = (report.worlds || []).map((summary) => ({
    world: game.findStellarObject(summary.worldId),
    sales: summary.productionSales
  }));
  report.growth = runMoneyGrowth({ money: game.getMoney(), galaxy: game.getGalaxy(), sales,
    internals: game.getInternals() });
}

/**
 * Move a share of the galaxy's gap to its target to or from world wallets.
 * @param {Object} context - Daily cycle context.
 * @param {Object} context.game - The game.
 * @param {Object} context.report - The day's report, added to here.
 * @returns {void}
 * @example
 * runRecirculationStep({ game, day: 3, report, tuning });
 */
function runRecirculationStep({ game, report }) {
  report.recirculation = runRecirculation({
    money: game.getMoney(),
    galaxy: game.getGalaxy(),
    worlds: game.getUniverse()?.stellarObjects || [],
    internals: game.getInternals()
  });
}

/**
 * Count the day's debt and, when the week ends, take each company's interest. Runs after the worlds step, so a
 * week's last sales are in the cash that pays it.
 * @param {Object} context - Daily cycle context.
 * @param {Object} context.game - The game.
 * @param {Object} context.report - The day's report, read from (`weekEnded`) and added to: `interest`, one entry per
 *   company that paid, `isPlayer` marking the player's own.
 * @returns {void}
 * @example
 * runInterestStep({ game, day: 7, report, tuning });
 */
function runInterestStep({ game, report }) {
  const playerNames = new Set((game.getPlayer()?.getOwnedCorporations?.(game.getCorporations()) || [])
    .map(company => company.name));
  report.interest = runInterest(game, report.weekEnded)
    .map(entry => ({ ...entry, isPlayer: playerNames.has(entry.companyName) }));
}

module.exports = {
  runWorldsStep,
  runMoneyGrowthStep,
  runRecirculationStep,
  runInterestStep
};
