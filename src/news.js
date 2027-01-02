/**
 * The news (M4.2): which company took, gave up or lost which world, and which companies closed. The leaderboard window
 * lists it (src/leaderboard.js); nothing in the console does (D-209). Kept on `game.news`, oldest first, the way
 * src/rivals/state.js keeps the rivals, and saved with the game.
 *
 * Every item is kept, wherever it happened: the window leaves out systems the player hasn't explored, so reaching one shows
 * what happened there before (D-208, D-210). An item is `{ type, day, companyName, isPlayer, worldId }`, `worldId` null for a
 * company that closed.
 */
const { daysPassed } = require('./time/calendar');

/**
 * What makes the news. Each has a `leaderboard.news.*` message. `world_seized` and `company_dissolved` are the bank's own
 * names for them (`SOLVENCY_EVENTS`, src/solvency.js).
 * @type {Readonly<Object<string, string>>}
 */
const NEWS_TYPES = Object.freeze({
  BOUGHT: 'bought',
  SOLD: 'sold',
  ABANDONED: 'abandoned',
  SEIZED: 'world_seized',
  DISSOLVED: 'company_dissolved'
});

/** The most items kept, so a long game's save doesn't grow without end. Rivals make about 15-25 a year. */
const MAX_NEWS = 500;

/**
 * The game's news, oldest first.
 * @param {Object} game - The game.
 * @returns {Object[]} Copies of the items.
 * @example
 * getNews(game).at(-1); // { type: 'bought', day: 52, companyName: 'Vega Works', isPlayer: false, worldId: 7 }
 */
function getNews(game) {
  return (game.news || []).map(item => ({ ...item }));
}

/**
 * Add an item, dropping the oldest beyond `MAX_NEWS`.
 * @param {Object} game - The game.
 * @param {Object} item - What happened.
 * @param {string} item.type - One of `NEWS_TYPES`.
 * @param {string} item.companyName - The company it happened to.
 * @param {boolean} [item.isPlayer=false] - Whether the player controls that company.
 * @param {number|null} [item.worldId=null] - The world.
 * @param {number} [item.day] - 1-based day; today when left out.
 * @returns {void}
 * @example
 * recordNews(game, { type: NEWS_TYPES.BOUGHT, companyName: 'Acme', isPlayer: true, worldId: 7 });
 */
function recordNews(game, { type, companyName, isPlayer = false, worldId = null, day = daysPassed(game) + 1 }) {
  game.news = [...(game.news || []), { type, day, companyName, isPlayer, worldId }].slice(-MAX_NEWS);
}

/**
 * Which news giving up a world is: sold to its people, or abandoned when they paid nothing (D-202).
 * @param {number} price - What they paid.
 * @returns {string} One of `NEWS_TYPES`.
 * @example
 * saleType(0); // 'abandoned'
 */
function saleType(price) {
  return price > 0 ? NEWS_TYPES.SOLD : NEWS_TYPES.ABANDONED;
}

/**
 * The daily cycle's news step: keep what the bank and the rivals did today that makes the news. What the player buys and
 * sells is recorded when they do it (src/acquisition.js, src/worldSale.js).
 * @param {Object} context - Daily cycle context.
 * @param {Object} context.game - The game.
 * @param {number} context.day - The day that just ended.
 * @param {Object} context.report - The day's report: `solvency` and `rivals` are read.
 * @returns {void}
 * @example
 * runNewsStep({ game, day: 7, report });
 */
function runNewsStep({ game, day, report }) {
  const types = Object.values(NEWS_TYPES);
  for (const event of [...(report.solvency || []), ...(report.rivals || [])]) {
    const type = event.type === NEWS_TYPES.SOLD ? saleType(event.price) : event.type;
    if (types.includes(type)) {
      recordNews(game, { ...event, type, day });
    }
  }
}

/**
 * Give the player's company its new name in the news, after it was renamed. Another company that once had the old name
 * keeps it.
 * @param {Object} game - The game.
 * @param {string} previousName - Old name.
 * @param {string} name - New name.
 * @returns {void}
 * @example
 * renameInNews(game, 'Acme', 'Acme Hauling');
 */
function renameInNews(game, previousName, name) {
  game.news = getNews(game).map(item =>
    (item.isPlayer && item.companyName === previousName ? { ...item, companyName: name } : item));
}

/**
 * Restore the news from a save. Saves from before M4.2 have none.
 * @param {Object} game - The game being loaded.
 * @param {Object[]} [news] - `news` from the save.
 * @returns {void}
 * @example
 * restoreNews(game, saveData.news);
 */
function restoreNews(game, news) {
  game.news = (Array.isArray(news) ? news : []).map(item => ({ ...item }));
}

module.exports = { NEWS_TYPES, MAX_NEWS, getNews, recordNews, saleType, runNewsStep, renameInNews, restoreNews };
