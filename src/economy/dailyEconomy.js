/**
 * The economy's daily steps, run in order by `src/time/dailyCycle.js`:
 * - `runWorldsStep`: every world's `runDay()` (production and sales, upkeep, consumption, drift)
 * - `runMoneyGrowthStep`: new money for the worlds that sold production today (`moneyGrowth.js`, D-54)
 * - `runRecirculationStep`: the galaxy's gap to its target, to or from world wallets (`recirculation.js`)
 *
 * Each step takes the daily cycle's context `{ game, day, report, tuning }` and adds what happened to the
 * report: `report.worlds` (summaries of company-owned worlds), `report.player` (the player's companies'
 * totals, shown as one console line a day, D-52), `report.growth` and `report.recirculation`.
 */

const { runRecirculation } = require('./recirculation');
const { runMoneyGrowth } = require('./moneyGrowth');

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
    internals: game.getInternals()
  };
  const playerCompanies = new Set(game.getPlayer()?.getOwnedCorporations?.(game.getCorporations()) || []);
  const player = { revenue: 0, upkeep: 0, net: 0, buildings: 0 };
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
      player.buildings += summary.production.length;
    }
  }

  player.net = player.revenue - player.upkeep;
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
    sales: summary.revenue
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

module.exports = {
  runWorldsStep,
  runMoneyGrowthStep,
  runRecirculationStep
};
