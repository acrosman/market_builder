/**
 * The balance harness's daily checks. Each returns a list of failures (empty when all is well), so a run can
 * report every problem it finds rather than stopping at the first:
 * - money is conserved (`game.auditMoney()`)
 * - every balance is a whole number; only companies may be below zero
 * - every market stock is a finite number, 0 or more
 * - every company's stock at a world is whole units, 0 or more, and within its storage there in tons (M2.2, D-101)
 * - every galaxy price level is within its bounds (M2.5)
 * - each company's cash changed by exactly what the day's world summaries say it earned (its P&L reconciles)
 */
const { getPriceIndexTuning } = require('../economy/priceIndex');
const { storageCapacity, stockMass } = require('../economy/companyStock');

/**
 * A failure found by a check.
 * @typedef {{day: number, check: string, detail: string}} SimFailure
 */

/**
 * Each company's cash, by name, to compare after the day.
 * @param {Object} game - The game.
 * @returns {Map<string, number>} Balance by company name.
 * @example
 * const before = snapshotCash(game);
 */
function snapshotCash(game) {
  return new Map(game.getCorporations().map((company) => [company.name, company.getBalance()]));
}

/**
 * Money conservation.
 * @param {Object} game - The game.
 * @param {number} day - Day checked.
 * @returns {SimFailure[]} One failure when the audit is out, with each kind of holder's total.
 * @example
 * checkConservation(game, 3); // []
 */
function checkConservation(game, day) {
  const audit = game.auditMoney();
  if (audit.balanced) return [];
  return [{
    day,
    check: 'conservation',
    detail: `money out of balance by ${audit.difference} (${JSON.stringify(audit.byGroup)})`
  }];
}

/**
 * Balances are whole credits, and none but a company's is negative.
 * @param {Object} game - The game.
 * @param {number} day - Day checked.
 * @returns {SimFailure[]} One failure per bad balance.
 * @example
 * checkBalances(game, 3); // []
 */
function checkBalances(game, day) {
  const failures = [];
  for (const [group, holders] of Object.entries(game.getMoneyHolders())) {
    holders.forEach((holder, index) => {
      const balance = holder.getBalance();
      const name = holder.name || holder.id || `${group}[${index}]`;
      if (!Number.isSafeInteger(balance)) {
        failures.push({ day, check: 'balance', detail: `${group} ${name} balance is ${balance}` });
      } else if (balance < 0 && group !== 'companies') {
        failures.push({ day, check: 'balance', detail: `${group} ${name} balance is negative (${balance})` });
      }
    });
  }
  return failures;
}

/**
 * Market stock is a finite number, 0 or more, everywhere.
 * @param {Object} game - The game.
 * @param {number} day - Day checked.
 * @returns {SimFailure[]} One failure per bad stock level.
 * @example
 * checkStock(game, 3); // []
 */
function checkStock(game, day) {
  const failures = [];
  for (const world of game.getUniverse().stellarObjects) {
    for (const [goodName, stock] of Object.entries(world.marketState?.inventory || {})) {
      if (!Number.isFinite(stock) || stock < 0) {
        failures.push({ day, check: 'stock', detail: `${world.name} ${goodName} stock is ${stock}` });
      }
    }
  }
  return failures;
}

/**
 * Company stock (M2.2) is whole units, 0 or more, and no more than the world's storage holds. Mothballed buildings
 * count as storage here: what they held stays until the market has bought it (M3.3, D-173).
 * @param {Object} game - The game.
 * @param {number} day - Day checked.
 * @returns {SimFailure[]} One failure per bad stock level or overfull world.
 * @example
 * checkCompanyStock(game, 3); // []
 */
function checkCompanyStock(game, day) {
  const failures = [];
  const buildingsData = game.getBuildingsData();
  for (const company of game.getCorporations()) {
    for (const worldId of company.getStockWorldIds()) {
      const world = game.findStellarObject(worldId);
      const worldName = world?.name || worldId;
      for (const [goodName, units] of Object.entries(company.getStockAt(worldId))) {
        if (!Number.isSafeInteger(units) || units < 0) {
          failures.push({ day, check: 'company-stock', detail: `${company.name} ${goodName} at ${worldName} is ${units}` });
        }
      }
      const capacity = world ? storageCapacity(world, buildingsData, world.buildings.list()) : 0;
      const used = stockMass(company, worldId, game.getMarket().getGoodsData());
      if (used > capacity + 1e-9) {
        failures.push({ day, check: 'company-stock', detail: `${company.name} holds ${used} t at ${worldName}, storage ${capacity} t` });
      }
    }
  }
  return failures;
}

/**
 * Every good's galaxy price level (M2.5) is a number within the tuning's bounds.
 * @param {Object} game - The game.
 * @param {number} day - Day checked.
 * @returns {SimFailure[]} One failure per bad level.
 * @example
 * checkPriceIndex(game, 3); // []
 */
function checkPriceIndex(game, day) {
  const { min, max } = getPriceIndexTuning(game.getInternals());
  return Object.keys(game.getMarket().getGoodsData())
    .map(goodName => [goodName, game.getPriceIndex().getLevel(goodName)])
    .filter(([, level]) => !(level >= min && level <= max))
    .map(([goodName, level]) => ({ day, check: 'price-index', detail: `${goodName} level is ${level}` }));
}

/**
 * Each company's cash changed by its worlds' revenue less upkeep and factory inputs (M2.3) for the day, less any
 * interest it paid the bank (M1.9) and administration for its worlds (M4.1c), what rivals built, bought, borrowed and repaid (M4.1), and with what the bank lent, took or paid back at a week's end (M3.2), and the numbers are finite.
 * Construction and borrowing happen before day 1, so nothing else moves a company's cash during a run.
 * @param {Object} game - The game.
 * @param {Object} report - The day's report from the daily cycle.
 * @param {Map<string, number>} cashBefore - From `snapshotCash()` before the day.
 * @returns {SimFailure[]} One failure per company whose cash doesn't reconcile.
 * @example
 * checkProfitAndLoss(game, report, before); // []
 */
function checkProfitAndLoss(game, report, cashBefore) {
  const failures = [];
  const netByOwner = new Map();
  for (const summary of report.worlds || []) {
    const net = summary.revenue - summary.upkeep - (summary.inputs || 0);
    if (!Number.isFinite(net)) {
      failures.push({ day: report.day, check: 'pnl', detail: `${summary.worldName} net is ${net}` });
      continue;
    }
    netByOwner.set(summary.owner, (netByOwner.get(summary.owner) || 0) + net);
  }
  for (const { companyName, amount } of [...(report.interest || []), ...(report.holdings || [])]) {
    netByOwner.set(companyName, (netByOwner.get(companyName) || 0) - amount);
  }
  for (const { companyName, cashChange } of [...(report.solvency || []), ...(report.rivals || [])]) {
    netByOwner.set(companyName, (netByOwner.get(companyName) || 0) + cashChange);
  }
  for (const company of game.getCorporations()) {
    const change = company.getBalance() - (cashBefore.get(company.name) ?? 0);
    const reported = netByOwner.get(company.name) || 0;
    if (change !== reported) {
      failures.push({
        day: report.day,
        check: 'pnl',
        detail: `${company.name} cash changed by ${change}, the day's reports say ${reported}`
      });
    }
  }
  return failures;
}

/**
 * Every daily check, in order.
 * @param {Object} game - The game, after the day.
 * @param {Object} report - The day's report.
 * @param {Map<string, number>} cashBefore - From `snapshotCash()` before the day.
 * @returns {SimFailure[]} Every failure found.
 * @example
 * const failures = checkDay(game, report, before);
 */
function checkDay(game, report, cashBefore) {
  return [
    ...checkConservation(game, report.day),
    ...checkBalances(game, report.day),
    ...checkStock(game, report.day),
    ...checkCompanyStock(game, report.day),
    ...checkPriceIndex(game, report.day),
    ...checkProfitAndLoss(game, report, cashBefore)
  ];
}

module.exports = {
  snapshotCash,
  checkConservation,
  checkBalances,
  checkStock,
  checkCompanyStock,
  checkPriceIndex,
  checkProfitAndLoss,
  checkDay
};
