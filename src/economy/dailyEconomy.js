/**
 * The economy's daily steps, run in order by `src/time/dailyCycle.js`:
 * - `runWorldsStep`: every world's `runDay()` (production and sales, upkeep, consumption, drift)
 * - `runRecirculationStep`: the galaxy's growth and recirculation (`recirculation.js`)
 *
 * Each step takes the daily cycle's context `{ game, day, report, tuning }` and adds what happened to the
 * report: `report.worlds` (summaries of company-owned worlds), `report.player` (the player's companies'
 * totals, shown as one console line a day, D-52) and `report.recirculation`.
 */

const { runRecirculation } = require('./recirculation');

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
 * Grow the galaxy's reserves and recirculate them to or from world wallets.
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
  runRecirculationStep
};
