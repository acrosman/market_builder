/**
 * The daily cycle's last step (M1.10): writes each company's day into its ledger (src/companyLedger.js), warns the
 * player about what needs attention (D-144), and sums up the week when it ends (D-145).
 *
 * Adds to the day's report: `report.alerts`, the player's new warnings, and on the last day of a week
 * `report.weekly`, one summary for each of the player's companies.
 */
const { DAYS_PER_WEEK, daysPassed } = require('../time/calendar');
const { createBuildingPricer } = require('../companyValue');
const { describeCare } = require('../holdings');

/**
 * What a company can be warned about. Each has a `time.alerts.*` and a `time.stop_reasons.*` message; the interface
 * gathers a world's warnings into one line (`describeAlerts()`, app/gameHelpers.js).
 * @type {Readonly<Object<string, string>>}
 */
const ALERT_TYPES = Object.freeze({
  LOW_CASH: 'low_cash',
  CASH_RESERVE: 'cash_reserve',
  MARKET_FULL: 'market_full',
  NEGLECTED: 'neglected'
});

/** Days of upkeep a company's cash must cover before it counts as low. */
const LOW_CASH_DAYS = 7;

/**
 * A company's cash and net worth now.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation.
 * @returns {{cash: number, netWorth: number}} Whole credits.
 * @example
 * companyFigures(game, company); // { cash: 10000, netWorth: 58000 }
 */
function companyFigures(game, company) {
  return {
    cash: company.getBalance(),
    netWorth: Math.round(company.calculateTotalValue(game.getUniverse(), {}, game.getStockPricer(),
      createBuildingPricer(game)))
  };
}

/**
 * A company's figures now and how they changed this week. Until a new week's first day has passed, that is the week that
 * just ended, as in its summary; otherwise a player who waits week by week would always read 0.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation.
 * @returns {{cash: number, netWorth: number, cashChange: number, netWorthChange: number}} Whole credits.
 * @example
 * weekProgress(game, company).netWorthChange; // 2310
 */
function weekProgress(game, company) {
  const { cash, netWorth } = companyFigures(game, company);
  const justEnded = daysPassed(game) % DAYS_PER_WEEK === 0;
  const start = (justEnded && company.ledger.getLastWeekStart()) || company.ledger.getWeekStart() || { cash, netWorth };
  return { cash, netWorth, cashChange: cash - start.cash, netWorthChange: netWorth - start.netWorth };
}

/**
 * Open every company's first week at its opening figures, so the first summary can say what changed. Called once, when
 * a game starts.
 * @param {Object} game - The game.
 * @returns {void}
 * @example
 * openLedgers(game);
 */
function openLedgers(game) {
  game.getCorporations().forEach(company => company.ledger.startWeek(companyFigures(game, company)));
}

/**
 * The part of a building's day the ledger keeps.
 * @param {Object} entry - A production entry from `runWorldDay()`.
 * @returns {{product: (string|null), made: number, capacity: number, revenue: number, upkeep: number, inputs: number,
 *   passedIn: number, passedOut: number, net: number, fullGood: (string|null), cashShort: boolean}} The record. `fullGood` is
 *   the good whose full market held output back: a market can be full of a good the company's own buildings take.
 * @example
 * recordOfBuilding(summary.production[0]).net; // -28
 */
function recordOfBuilding(entry) {
  const { product, made, capacity, revenue, upkeep, inputs, passedIn, passedOut, net, full, fullGood, cashShort } = entry;
  return { product, made, capacity, revenue, upkeep, inputs, passedIn, passedOut, net,
    fullGood: full && made < capacity ? fullGood : null, cashShort };
}

/**
 * A company's record of the day, from the day's report.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation.
 * @param {Object} report - The day's report (`day`, `worlds`, `holdings`, `interest`).
 * @returns {Object} The day, as src/companyLedger.js describes it.
 * @example
 * company.ledger.recordDay(dayRecord(game, company, report));
 */
function dayRecord(game, company, report) {
  const worlds = {};
  for (const summary of (report.worlds || []).filter(({ owner }) => owner === company.name)) {
    worlds[summary.worldId] = {
      revenue: summary.revenue,
      stockRevenue: summary.stockRevenue || 0,
      upkeep: summary.upkeep,
      inputs: summary.inputs || 0,
      buildings: Object.fromEntries(summary.production.map(entry => [entry.buildingId, recordOfBuilding(entry)]))
    };
  }
  const paid = entries => (entries || []).filter(({ companyName }) => companyName === company.name)
    .reduce((sum, { amount }) => sum + amount, 0);
  return { day: report.day, ...companyFigures(game, company), interest: paid(report.interest),
    administration: paid(report.holdings), worlds };
}

/**
 * What needs attention on a day: cash below a week's upkeep, factories and Retail Centers the cash reserve kept from
 * buying, buildings making less because the market is full, and worlds that are neglected (M4.1c).
 * @param {Object} game - The game, for names.
 * @param {Object} company - Corporation.
 * @param {Object} record - A day from its ledger.
 * @returns {Object[]} `{ key, type, companyName, ... }` with what else each message names: `cash` and `upkeep`
 *   (formatted), or `worldName` with `buildingLabel` or `goodLabel`. One a world for each good and building type.
 * @example
 * attentionOn(game, company, company.ledger.getDays().at(-1));
 * // [{ type: 'market_full', companyName: 'Acme', worldName: 'Vivant', goodLabel: 'Wheat', ... }]
 */
function attentionOn(game, company, record) {
  if (!record) return [];
  const buildingsData = game.getBuildingsData();
  const goodsData = game.getMarket().getGoodsData();
  const found = new Map();
  const add = (alert) => found.set(alert.key, { ...alert, companyName: company.name });

  const upkeep = Object.values(record.worlds).reduce((sum, world) => sum + world.upkeep, 0);
  if (upkeep > 0 && record.cash < upkeep * LOW_CASH_DAYS) {
    add({ key: ALERT_TYPES.LOW_CASH, type: ALERT_TYPES.LOW_CASH, cash: record.cash.toLocaleString(),
      upkeep: upkeep.toLocaleString(), days: LOW_CASH_DAYS });
  }
  for (const [worldId, day] of Object.entries(record.worlds)) {
    const world = game.findStellarObject(Number(worldId));
    for (const [buildingId, building] of Object.entries(day.buildings)) {
      const type = world?.buildings.get(Number(buildingId))?.type;
      const where = { worldId: Number(worldId), worldName: world?.name || worldId };
      if (building.cashShort) {
        add({ ...where, key: `${ALERT_TYPES.CASH_RESERVE}:${worldId}:${type}`, type: ALERT_TYPES.CASH_RESERVE,
          buildingLabel: buildingsData[type]?.label || type });
      }
      if (building.fullGood) {
        add({ ...where, key: `${ALERT_TYPES.MARKET_FULL}:${worldId}:${building.fullGood}`,
          type: ALERT_TYPES.MARKET_FULL, goodLabel: goodsData[building.fullGood]?.label || building.fullGood });
      }
    }
  }
  for (const world of company.stellarObjects.map(id => game.findStellarObject(id)).filter(Boolean)) {
    const { status, running, required } = describeCare(game, world);
    if (status === 'neglected') {
      add({ key: `${ALERT_TYPES.NEGLECTED}:${world.id}`, type: ALERT_TYPES.NEGLECTED, worldId: world.id, worldName: world.name,
        running, required });
    }
  }
  return [...found.values()];
}

/**
 * Add up a company's recorded days: what its worlds sold, what they cost, and the administration and interest it paid.
 * @param {Object[]} days - Days from the ledger.
 * @returns {{sales: number, inputs: number, upkeep: number, administration: number, interest: number, net: number}} Whole credits.
 * @example
 * totalDays(company.ledger.getDays()).net; // 2625
 */
function totalDays(days) {
  const total = { sales: 0, inputs: 0, upkeep: 0, administration: 0, interest: 0, net: 0 };
  for (const { worlds, interest, administration = 0 } of days) { // none in days saved before M4.1c
    total.interest += interest;
    total.administration += administration;
    for (const world of Object.values(worlds)) {
      total.sales += world.revenue;
      total.inputs += world.inputs;
      total.upkeep += world.upkeep;
    }
  }
  total.net = total.sales - total.inputs - total.upkeep - total.administration - total.interest;
  return total;
}

/**
 * Sum up the week that just ended for a company.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation, with the week's last day recorded.
 * @param {number} week - Week number.
 * @returns {Object} `{ companyName, week, sales, inputs, upkeep, administration, interest, net, cash, cashChange, netWorth,
 *   netWorthChange, attention }`. `net` is what its worlds earned less administration and interest; the change in cash also counts
 *   building, borrowing, investing and cargo sales. `attention` is what needs it as the week ends.
 * @example
 * summarizeWeek(game, company, 3).cashChange; // 2310
 */
function summarizeWeek(game, company, week) {
  const days = company.ledger.getDays().filter(({ day }) => day > (week - 1) * DAYS_PER_WEEK);
  const { cash, netWorth } = days.at(-1);
  const start = company.ledger.getWeekStart();
  return {
    companyName: company.name,
    week,
    ...totalDays(days),
    cash,
    cashChange: cash - start.cash,
    netWorth,
    netWorthChange: netWorth - start.netWorth,
    attention: attentionOn(game, company, days.at(-1))
  };
}

/**
 * Record the day for every company, collect the player's new warnings and, when a week ends, sum it up and open the
 * next. Runs last, so everything the day did is counted.
 * @param {Object} context - Daily cycle context.
 * @param {Object} context.game - The game.
 * @param {Object} context.report - The day's report, read from and added to (`alerts`, `weekly`).
 * @returns {void}
 * @example
 * runSummariesStep({ game, day: 7, report, tuning });
 */
function runSummariesStep({ game, report }) {
  const playerCompanies = new Set(game.getPlayer()?.getOwnedCorporations?.(game.getCorporations()) || []);
  report.alerts = [];
  report.weekly = [];
  for (const company of game.getCorporations()) {
    const record = dayRecord(game, company, report);
    company.ledger.recordDay(record);
    const attention = attentionOn(game, company, record);
    const fresh = new Set(company.ledger.noteAlerts(report.day, attention.map(({ key }) => key)));
    if (playerCompanies.has(company)) {
      report.alerts.push(...attention.filter(({ key }) => fresh.has(key)));
      if (report.weekEnded) {
        report.weekly.push(summarizeWeek(game, company, report.week));
      }
    }
    if (report.weekEnded) {
      company.ledger.startWeek(record);
    }
  }
}

module.exports = {
  ALERT_TYPES,
  LOW_CASH_DAYS,
  companyFigures,
  weekProgress,
  openLedgers,
  attentionOn,
  totalDays,
  summarizeWeek,
  runSummariesStep
};
