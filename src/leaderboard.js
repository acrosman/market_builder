/**
 * The leaderboard window's contents (M4.2): every company by net worth (D-206, D-207), and the news the player may see.
 * Worked out when asked for, from the figures the company dashboard shows. Changes nothing.
 */
const { weekProgress } = require('./economy/companyReports');
const { getNews } = require('./news');
const { dayOfWeek, weekOfDay } = require('./time/calendar');

/**
 * The names of the companies the player controls.
 * @param {Object} game - The game.
 * @returns {Set<string>} Names.
 * @example
 * ownNames(game).has('Acme'); // true
 */
function ownNames(game) {
  return new Set((game.getPlayer()?.getOwnedCorporations(game.getCorporations()) || []).map(({ name }) => name));
}

/**
 * Every company by net worth, richest first. A rival's worlds, cash and debt are left out on purpose (D-207).
 * @param {Object} game - The game.
 * @returns {{rank: number, companyName: string, netWorth: number, change: number, isPlayer: boolean}[]} `change` is this week's,
 *   see `weekProgress()`. Companies worth the same share a rank.
 * @example
 * rankCompanies(game)[0]; // { rank: 1, companyName: 'Vega Works', netWorth: 331000, change: 12400, isPlayer: false }
 */
function rankCompanies(game) {
  const own = ownNames(game);
  const companies = game.getCorporations().map((company) => {
    const { netWorth, netWorthChange } = weekProgress(game, company);
    return { companyName: company.name, netWorth, change: netWorthChange, isPlayer: own.has(company.name) };
  }).sort((a, b) => b.netWorth - a.netWorth || a.companyName.localeCompare(b.companyName));
  return companies.map(company => ({
    rank: companies.findIndex(({ netWorth }) => netWorth === company.netWorth) + 1,
    ...company
  }));
}

/**
 * The news the player may see, newest first: what happened in systems they have explored (D-208), and every company that
 * closed (D-212).
 * @param {Object} game - The game.
 * @returns {Object[]} `{ type, companyName, isPlayer, worldName, systemName, dayOfWeek, week }`; both names are null for a
 *   company that closed.
 * @example
 * visibleNews(game)[0]; // { type: 'bought', companyName: 'Vega Works', worldName: 'Haven', systemName: 'Alpha', dayOfWeek: 3, week: 8, ... }
 */
function visibleNews(game) {
  const systems = new Map(game.getUniverse().systems.map(system => [system.id, system]));
  return getNews(game).reverse().flatMap(({ type, companyName, isPlayer, worldId, day }) => {
    const world = worldId === null ? null : game.findStellarObject(worldId);
    if (worldId !== null && !(world && game.hasExploredSystem(world.location))) return [];
    return [{
      type,
      companyName,
      isPlayer,
      worldName: world?.name ?? null,
      systemName: world ? systems.get(world.location)?.name ?? String(world.location) : null,
      dayOfWeek: dayOfWeek(day),
      week: weekOfDay(day)
    }];
  });
}

/**
 * Everything the leaderboard window shows.
 * @param {Object} game - The game.
 * @returns {{companies: Object[], news: Object[]}} From `rankCompanies()` and `visibleNews()`.
 * @example
 * getLeaderboard(game).companies.length; // 4
 */
function getLeaderboard(game) {
  return { companies: rankCompanies(game), news: visibleNews(game) };
}

module.exports = { rankCompanies, visibleNews, getLeaderboard };
