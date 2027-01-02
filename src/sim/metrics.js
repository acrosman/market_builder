/**
 * What the balance harness measures, day by day, and the summary it reports:
 * - payback per building: each instance's cost against its average daily net (revenue less upkeep), with its
 *   copy number among buildings of its type on its world, so second and third copies can be compared, and
 *   the days its market ended full (the stock cap, D-79), when it could sell no more
 * - income per company-owned world: revenue, upkeep, net, wallet, and the new money it was paid
 * - prices of the basket goods and the scenario's products: on the home world, and the mean across markets
 * - galaxy price levels (M2.5), for every good that moved
 * - money by kind of holder (player, companies, worlds, bank, galaxy): start, end, low and high
 * - credit: what each company owes at the end and the interest it paid (M1.9)
 * - solvency: overdrafts covered, warnings, seizures and dissolutions, with their day (M3.2)
 * - rivals: every company's worlds, buildings and worth at the end, and when it bought worlds (M4.1)
 * - the money supply: growth paid and held back by caps, recirculation paid and collected
 */

const { quote } = require('../pricing');
const { getDemandTuning } = require('../economy/demand');
const { experienceDays } = require('../economy/factoryExperience');
const { storageCapacity, stockMass } = require('../economy/companyStock');
const { describeCredit } = require('../bank');
const { describeBankEvent } = require('../../shared/messageUtils');
const { describeSolvency } = require('../solvency');
const { companyFigures } = require('../economy/companyReports');
const { getRivalState } = require('../rivals/state');

/** Days at the end of a run averaged for each building's late daily net, once prices have settled. */
const LATE_WINDOW_DAYS = 30;

/**
 * A good's unit buy price on one world, or null when it has no market for the good.
 * @param {Object} world - Stellar object.
 * @param {string} goodName - Good id.
 * @param {Object} game - The game.
 * @returns {number|null} Credits per unit a trader pays.
 * @example
 * buyPrice(homeWorld, 'wheat', game); // 7
 */
function buyPrice(world, goodName, game) {
  if (!world.marketState || !(goodName in (world.marketState.inventory || {}))) return null;
  const offer = quote(world, goodName, 1, 'buy', game.getMarket().getGoodsData(), game.getInternals());
  return offer.success ? offer.unitPrice : null;
}

/**
 * The mean unit buy price of a good across every market that trades it.
 * @param {string} goodName - Good id.
 * @param {Object} game - The game.
 * @returns {number|null} Mean credits per unit, rounded to 0.1, or null when no market trades it.
 * @example
 * meanBuyPrice('wheat', game); // 11.4
 */
function meanBuyPrice(goodName, game) {
  const prices = game.getUniverse().stellarObjects
    .map((world) => buyPrice(world, goodName, game))
    .filter((price) => price !== null);
  if (prices.length === 0) return null;
  return Math.round((prices.reduce((sum, price) => sum + price, 0) / prices.length) * 10) / 10;
}

/**
 * A running low, high and last value.
 * @param {Object|null} range - The range so far, or null to start one.
 * @param {number|null} value - Today's value; null leaves the range as it was.
 * @returns {Object|null} `{ start, end, min, max }`.
 * @example
 * let range = null; range = extendRange(range, 5); range = extendRange(range, 3); // { start: 5, end: 3, min: 3, max: 5 }
 */
function extendRange(range, value) {
  if (value === null || value === undefined) return range;
  if (!range) return { start: value, end: value, min: value, max: value };
  return { start: range.start, end: value, min: Math.min(range.min, value), max: Math.max(range.max, value) };
}

/**
 * Average a list of numbers, or 0 for none.
 * @param {number[]} values - Numbers.
 * @returns {number} Mean, rounded to 0.1.
 * @example
 * mean([1, 2]); // 1.5
 */
function mean(values) {
  if (values.length === 0) return 0;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;
}

/**
 * Start tracking a scenario's run.
 * @param {{game: Object, homeWorld: Object, buildings: Object[]}} scenario - From `createScenario()`.
 * @returns {{recordDay: Function, summarize: Function}} `recordDay(report)` after each day; `summarize()` at
 *   the end.
 * @example
 * const tracker = createTracker(scenario);
 * tracker.recordDay(report);
 * const summary = tracker.summarize();
 */
function createTracker(scenario) {
  const { game, homeWorld } = scenario;
  const goods = [...new Set([
    ...Object.keys(getDemandTuning(game.getInternals()).basket),
    ...scenario.buildings.map((entry) => entry.product).filter(Boolean)
  ])];
  const buildings = new Map();
  const worlds = new Map();
  const money = {};
  const prices = Object.fromEntries(goods.map((goodName) => [goodName, {
    home: extendRange(null, buyPrice(homeWorld, goodName, game)),
    galaxyStart: meanBuyPrice(goodName, game)
  }]));
  const levels = Object.fromEntries(Object.keys(game.getMarket().getGoodsData())
    .map((goodName) => [goodName, extendRange(null, game.getPriceIndex().getLevel(goodName))]));
  const supply = { growth: 0, capped: 0, recirculationPaid: 0, recirculationCollected: 0, endowedAtStart: 0 };
  const interestPaid = new Map();
  const solvency = [];
  const worldsBought = new Map(); // Days each rival bought a world on, by company (M4.1)
  const worldsSold = new Map(); // and sold one on (M4.1c)
  const administrationPaid = new Map(); // By company (M4.1c)
  const creditWeeks = [];
  let weekInterest = 0;
  supply.endowedAtStart = game.getMoney().getTotalEndowed();
  let days = 0;

  const recordMoney = () => {
    for (const [group, total] of Object.entries(game.auditMoney().byGroup)) {
      money[group] = extendRange(money[group] || null, total);
    }
  };
  recordMoney();

  const recordBuildings = (summary) => {
    for (const entry of summary.production) {
      const key = `${summary.worldId}:${entry.buildingId}`;
      if (!buildings.has(key)) {
        buildings.set(key, { worldId: summary.worldId, worldName: summary.worldName, buildingId: entry.buildingId,
          type: entry.buildingType, products: new Set(), revenue: 0, upkeep: 0, inputs: 0, made: 0, capacity: 0, fullDays: 0,
          producer: false, nets: [] });
      }
      const record = buildings.get(key);
      if (entry.product) {
        record.products.add(entry.product);
        record.producer = true;
      }
      if (entry.full) record.fullDays += 1;
      record.revenue += entry.revenue;
      record.upkeep += entry.upkeep;
      record.inputs += entry.inputs || 0;
      record.made += entry.made;
      record.capacity += entry.capacity;
      record.nets.push(entry.revenue - entry.upkeep - (entry.inputs || 0));
    }
  };

  const startWorld = (world) => {
    worlds.set(world.id, { worldId: world.id, worldName: world.name, owner: world.owner, revenue: 0, upkeep: 0,
      inputs: 0, growth: 0, walletRange: extendRange(null, world.getBalance()) });
  };
  // Worlds a company owns before day 1 start their wallet range from today's balance.
  game.getUniverse().stellarObjects
    .filter((world) => game.findCorporation(world.owner))
    .forEach(startWorld);

  const recordWorld = (summary, growthPaid) => {
    if (!worlds.has(summary.worldId)) {
      startWorld(game.findStellarObject(summary.worldId));
    }
    const record = worlds.get(summary.worldId);
    record.owner = summary.owner;
    record.revenue += summary.revenue;
    record.upkeep += summary.upkeep;
    record.inputs += summary.inputs || 0;
    record.growth += growthPaid;
    record.walletRange = extendRange(record.walletRange, game.findStellarObject(summary.worldId).getBalance());
  };

  /**
   * Record one day's report.
   * @param {Object} report - From the daily cycle.
   * @returns {void}
   */
  const recordDay = (report) => {
    days += 1;
    const paidByWorld = new Map((report.growth?.worlds || []).map((entry) => [entry.worldId, entry.paid]));
    for (const summary of report.worlds || []) {
      recordBuildings(summary);
      recordWorld(summary, paidByWorld.get(summary.worldId) || 0);
    }
    supply.growth += report.growth?.growth || 0;
    supply.capped += report.growth?.capped || 0;
    supply.recirculationPaid += report.recirculation?.paid || 0;
    supply.recirculationCollected += report.recirculation?.collected || 0;
    for (const { companyName, amount } of report.interest || []) {
      interestPaid.set(companyName, (interestPaid.get(companyName) || 0) + amount);
    }
    for (const { companyName, amount } of report.holdings || []) {
      administrationPaid.set(companyName, (administrationPaid.get(companyName) || 0) + amount);
    }
    recordCredit(report);
    solvency.push(...(report.solvency || []).map((event) => ({ day: report.day, ...event })));
    for (const { type, companyName } of report.rivals || []) {
      if (type === 'bought') worldsBought.set(companyName, [...(worldsBought.get(companyName) || []), report.day]);
      if (type === 'sold') worldsSold.set(companyName, [...(worldsSold.get(companyName) || []), report.day]);
    }
    for (const goodName of goods) {
      prices[goodName].home = extendRange(prices[goodName].home, buyPrice(homeWorld, goodName, game));
    }
    for (const goodName of Object.keys(levels)) {
      levels[goodName] = extendRange(levels[goodName], game.getPriceIndex().getLevel(goodName));
    }
    recordMoney();
  };

  /**
   * At a week's end, how the company stands with the bank (M3.4) and what the player was told about it.
   * @param {Object} report - The day's report.
   * @returns {void}
   */
  function recordCredit(report) {
    const { company } = scenario;
    const own = list => (list || []).filter(({ companyName }) => companyName === company.name);
    weekInterest += own(report.interest).reduce((sum, { amount }) => sum + amount, 0);
    const events = own(report.solvency);
    // A company the bank dissolved has one last line, the week it ended.
    if (!report.weekEnded || (events.length === 0 && !game.findCorporation(company.name))) return;
    const { debt, limit, rating, weeklyRate, owedShare } = describeCredit(game, company);
    creditWeeks.push({
      week: report.week,
      cash: company.getBalance(),
      debt,
      limit,
      owedShare,
      rating,
      weeklyRate,
      interest: weekInterest,
      assetShare: describeSolvency(game, company).share,
      worlds: company.stellarObjects.length,
      events: events.map(({ type }) => type),
      messages: events.map((event) => {
        const { messageKey, vars } = describeBankEvent(event);
        return game.getMessage(messageKey, vars, event.type);
      })
    });
    weekInterest = 0;
  }

  /**
   * Each company's stock at each world, where it holds goods or has hold settings.
   * @returns {{company: string, worldName: string, used: number, capacity: number, goods: Object<string, number>}[]}
   *   One row per company and world.
   */
  const stockAtEnd = () => game.getCorporations().flatMap((company) => company.getStockWorldIds().map((worldId) => {
    const world = game.findStellarObject(worldId);
    return {
      company: company.name,
      worldName: world?.name || String(worldId),
      used: Math.round(stockMass(company, worldId, game.getMarket().getGoodsData()) * 100) / 100,
      capacity: world ? storageCapacity(world, game.getBuildingsData()) : 0,
      goods: company.getStockAt(worldId)
    };
  }));

  /**
   * What each company owes at the end, its credit line, and the interest it paid over the run (M1.9).
   * @returns {{company: string, debt: number, limit: number, rating: string, weeklyRate: number, interest: number}[]}
   *   One row per company that owes or has paid something.
   */
  const creditAtEnd = () => game.getCorporations()
    .filter((company) => company.getOutstandingDebt() > 0 || interestPaid.has(company.name))
    .map((company) => {
      const { debt, limit, rating, weeklyRate } = describeCredit(game, company);
      return { company: company.name, debt, limit, rating, weeklyRate, interest: interestPaid.get(company.name) || 0 };
    });

  /**
   * Every company at the end of a run with rivals, the harness's own first (M4.1).
   * @returns {Object[]} `{ company, worlds, buildings, netWorth, cash, debt, explored, boughtOnDays }`; empty without rivals.
   */
  const rivalsAtEnd = () => {
    const known = new Map(getRivalState(game).rivals.map(rival => [rival.companyName, rival.exploredSystems.length]));
    if (known.size === 0) return [];
    return game.getCorporations().map(company => ({
      company: company.name,
      worlds: company.stellarObjects.length,
      buildings: company.stellarObjects.reduce((sum, id) => sum + (game.findStellarObject(id)?.buildings.total() || 0), 0),
      ...companyFigures(game, company),
      debt: company.getOutstandingDebt(),
      explored: known.get(company.name) ?? game.getExploredSystems().length,
      administration: administrationPaid.get(company.name) || 0,
      boughtOnDays: worldsBought.get(company.name) || [],
      soldOnDays: worldsSold.get(company.name) || []
    }));
  };

  /**
   * The run's summary.
   * @returns {Object} `{ days, buildings, worlds, prices, priceIndex, money, supply, stock, credit, creditWeeks, solvency }`, with `priceIndex` the
   *   galaxy price level range of each good that moved (M2.5), `stock` each company's
   *   goods at each world at the end (M2.2) and `credit` its debt and interest (M1.9);
   *   `creditWeeks` is the player's company's standing with the bank at each week's end (M3.4);
   *   `solvency` is every event of src/solvency.js with its `day` (M3.2).
   */
  const summarize = () => {
    const copiesSeen = new Map();
    // Read at the end: a world bought during the run adds its buildings then (M3.1).
    const costs = new Map(scenario.buildings.map((entry) => [`${entry.worldId}:${entry.buildingId}`, entry]));
    const buildingRows = [...buildings.values()]
      .sort((a, b) => a.worldId - b.worldId || a.buildingId - b.buildingId)
      .map((record) => {
        const copyKey = `${record.worldId}:${record.type}`;
        copiesSeen.set(copyKey, (copiesSeen.get(copyKey) || 0) + 1);
        const placed = costs.get(`${record.worldId}:${record.buildingId}`);
        const dailyNet = mean(record.nets);
        const cost = placed?.cost ?? null;
        return {
          worldName: record.worldName,
          buildingId: record.buildingId,
          type: record.type,
          copy: copiesSeen.get(copyKey),
          products: [...record.products],
          daysRun: record.nets.length,
          cost,
          granted: Boolean(placed?.granted),
          revenue: record.revenue,
          upkeep: record.upkeep,
          inputs: record.inputs,
          net: record.revenue - record.upkeep - record.inputs,
          sellThrough: record.capacity > 0 ? Math.round((record.made / record.capacity) * 100) / 100 : null,
          fullDays: record.producer ? record.fullDays : null,
          dailyNet,
          lateDailyNet: mean(record.nets.slice(-LATE_WINDOW_DAYS)),
          experienceDays: record.type === 'Factory'
            ? experienceDays(game.findStellarObject(record.worldId)?.buildings.get(record.buildingId)) : null,
          paybackDays: cost !== null && dailyNet > 0 ? Math.round(cost / dailyNet) : null
        };
      });
    const worldRows = [...worlds.values()].map((record) => ({
      ...record,
      net: record.revenue - record.upkeep - record.inputs,
      dailyNet: days > 0 ? Math.round(((record.revenue - record.upkeep - record.inputs) / days) * 10) / 10 : 0
    }));
    const priceRows = Object.fromEntries(goods.map((goodName) => [goodName, {
      home: prices[goodName].home,
      galaxyStart: prices[goodName].galaxyStart,
      galaxyEnd: meanBuyPrice(goodName, game)
    }]));
    return {
      days,
      buildings: buildingRows,
      worlds: worldRows,
      prices: priceRows,
      priceIndex: Object.fromEntries(Object.entries(levels).filter(([, { min, max }]) => max - min >= 0.005)),
      money,
      supply: { ...supply, endowedAtEnd: game.getMoney().getTotalEndowed() },
      stock: stockAtEnd(),
      credit: creditAtEnd(),
      creditWeeks,
      solvency,
      administration: [...administrationPaid].map(([company, paid]) => ({ company, paid })),
      rivals: rivalsAtEnd()
    };
  };

  return { recordDay, summarize };
}

module.exports = {
  LATE_WINDOW_DAYS,
  buyPrice,
  meanBuyPrice,
  extendRange,
  mean,
  createTracker
};
