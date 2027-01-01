/**
 * The company dashboard (M1.10): what the company has, how its week is going, what each world and building earns a day,
 * and what needs attention. Read from the company's ledger (src/companyLedger.js); changes nothing.
 *
 * Figures a day are averages over the days recorded, up to a week, so a building that sells every other day still reads
 * sensibly. A building's net counts goods passed between the company's buildings (D-147); a world's and the company's
 * are actual credits.
 */
const { instanceRecipe } = require('./economy/factories');
const { companyFigures, attentionOn, totalDays } = require('./economy/companyReports');
const { administrationOf, describeCare, outposts } = require('./holdings');
const { getCompanyWorlds } = require('./companyWorlds');

/**
 * Average a value over some records, in whole credits.
 * @param {Object[]} records - Records.
 * @param {Function} pick - `(record) => number`.
 * @returns {number} Rounded mean, 0 for none.
 * @example
 * perDay([{ net: 10 }, { net: 15 }], ({ net }) => net); // 13
 */
function perDay(records, pick) {
  if (records.length === 0) return 0;
  return Math.round(records.reduce((sum, record) => sum + pick(record), 0) / records.length);
}

/**
 * Describe one building's recent days.
 * @param {Object} game - The game, for labels.
 * @param {Object} instance - The building.
 * @param {number} number - Its number among its type on the world, from 1.
 * @param {Object[]} records - Its records in the ledger, oldest first.
 * @returns {Object} `{ id, label, number, productLabel, mothballed, days, running, sales, upkeep, inputs, passedIn, passedOut, net }`.
 *   Amounts are credits a day; `running` is the percent of its capacity it made, null for a building that makes and
 *   sells nothing; `productLabel` is null for those and for Retail Centers.
 * @example
 * describeBuilding(game, instance, 1, records).running; // 45
 */
function describeBuilding(game, instance, number, records) {
  const goodsData = game.getMarket().getGoodsData();
  const made = instanceRecipe(instance, game.getRecipes()) || goodsData[instance.product];
  const capacity = records.reduce((sum, record) => sum + record.capacity, 0);
  const output = records.reduce((sum, record) => sum + record.made, 0);
  return {
    id: instance.id,
    label: game.getBuildingsData()[instance.type]?.label || instance.type,
    number,
    productLabel: instance.product ? made?.label || instance.product : null,
    mothballed: Boolean(instance.mothballed),
    days: records.length,
    running: capacity > 0 ? Math.round((output / capacity) * 100) : null,
    sales: perDay(records, ({ revenue }) => revenue),
    upkeep: perDay(records, ({ upkeep }) => upkeep),
    inputs: perDay(records, ({ inputs }) => inputs),
    passedIn: perDay(records, ({ passedIn }) => passedIn),
    passedOut: perDay(records, ({ passedOut }) => passedOut),
    net: perDay(records, ({ net }) => net)
  };
}

/**
 * Describe one of the company's worlds and its buildings.
 * @param {Object} game - The game.
 * @param {{id: number, name: string, systemName: string, isHome: boolean}} info - From `getCompanyWorlds()`.
 * @param {Object[]} days - The ledger's days.
 * @returns {Object} `{ id, name, systemName, isHome, care, days, sales, stockSales, upkeep, inputs, net, buildings }`,
 *   credits a day; `care` is from `describeCare()`.
 * @example
 * describeWorld(game, info, company.ledger.getDays()).net; // 375
 */
function describeWorld(game, { id, name, systemName, isHome }, days) {
  const world = game.findStellarObject(id);
  const records = days.map(day => day.worlds[id]).filter(Boolean);
  const numbers = {};
  return {
    id,
    name,
    systemName,
    isHome,
    care: describeCare(game, world),
    days: records.length,
    sales: perDay(records, ({ revenue }) => revenue),
    stockSales: perDay(records, ({ stockRevenue }) => stockRevenue),
    upkeep: perDay(records, ({ upkeep }) => upkeep),
    inputs: perDay(records, ({ inputs }) => inputs),
    net: perDay(records, ({ revenue, upkeep, inputs }) => revenue - upkeep - inputs),
    buildings: world.buildings.list().map((instance) => {
      numbers[instance.type] = (numbers[instance.type] || 0) + 1;
      return describeBuilding(game, instance, numbers[instance.type],
        records.map(({ buildings }) => buildings[instance.id]).filter(Boolean));
    })
  };
}

/**
 * Everything the dashboard shows for one of the player's companies.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation.
 * @returns {Object} `{ cash, debt, netWorth, administration, week, average, worlds, attention }`: `administration` is what its
 *   worlds beyond the home world cost a week now (`{ worlds, weekly }`), `week` is `{ cashChange,
 *   netWorthChange }` since it started, `average` is credits a day over the `days` recorded (`sales`, `inputs`, `upkeep`,
 *   `administration`, `interest`, `net`), `attention` as `attentionOn()` gives it for the last day.
 * @example
 * getCompanyDashboard(game, game.getPlayer().corporation).average.net; // 375
 */
function getCompanyDashboard(game, company) {
  const days = company.ledger.getDays();
  const { cash, netWorth } = companyFigures(game, company);
  const start = company.ledger.getWeekStart() || { cash, netWorth };
  const totals = totalDays(days);
  const average = Object.fromEntries(Object.entries(totals)
    .map(([key, total]) => [key, days.length > 0 ? Math.round(total / days.length) : 0]));
  const held = outposts(game, company);
  return {
    cash,
    administration: { worlds: held.length, weekly: administrationOf(held, game.getInternals()).total },
    debt: company.getOutstandingDebt(),
    netWorth,
    week: { cashChange: cash - start.cash, netWorthChange: netWorth - start.netWorth },
    average: { ...average, days: days.length },
    worlds: getCompanyWorlds(game, company).map(info => describeWorld(game, info, days)),
    attention: attentionOn(game, company, days.at(-1))
  };
}

module.exports = { getCompanyDashboard };
