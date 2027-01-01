const { attentionOn, totalDays, LOW_CASH_DAYS } = require('./companyReports');
const { getCompanyDashboard } = require('../companyDashboard');
const { grantBuilding } = require('../construction');
const { getSaveData, loadGame } = require('../persistence');
const { borrow } = require('../bank');
const { REASONS } = require('./money');
const { createTestGame, giveCredits, setMarketStock } = require('../testFixtures');

/**
 * A started game, with more buildings on the home world.
 * @param {string[][]} [buildings=[]] - `[type, product]` of each.
 * @returns {{game: Object, world: Object, company: Object}} The parts.
 * @example
 * const { game, company } = start([['Factory', 'flour']]);
 */
function start(buildings = []) {
  const game = createTestGame();
  const world = game.findStellarObject(3);
  for (const [type, product] of buildings) {
    grantBuilding(world, type, game.getBuildingsData(), game.getRecipes());
    if (product) world.buildings.setProduct(world.buildings.list().at(-1).id, product);
  }
  return { game, world, company: game.getPlayer().corporation };
}

/**
 * Pass days, one report each.
 * @param {Object} game - The game.
 * @param {number} days - How many.
 * @returns {Object[]} Day reports.
 * @example
 * const [report] = pass(game, 1);
 */
function pass(game, days) {
  return game.advanceTime({ mode: 'days', days }).days;
}

/**
 * Take most of the company's cash away, to the player, leaving the books balanced.
 * @param {Object} parts - `{ game, company }`.
 * @param {number} left - Cash to leave.
 * @returns {void}
 * @example
 * leaveCash({ game, company }, 100);
 */
function leaveCash({ game, company }, left) {
  game.getMoney().transfer(company, game.getPlayer(), company.getBalance() - left, REASONS.OWNER_INVESTMENT);
}

describe('daily warnings (M1.10, D-144)', () => {
  const typesOf = report => report.alerts.map(({ type }) => type);

  test('low cash warns on the day it falls below a week of upkeep, once', () => {
    const parts = start([['Factory', 'flour'], ['Factory', 'bread']]);
    expect(typesOf(pass(parts.game, 1)[0])).not.toContain('low_cash');
    leaveCash(parts, 50);
    const [report] = pass(parts.game, 1);
    const warning = report.alerts.find(({ type }) => type === 'low_cash');
    expect(warning).toEqual(expect.objectContaining({ companyName: 'Test Corp', days: LOW_CASH_DAYS }));
    expect(typesOf(pass(parts.game, 1)[0])).not.toContain('low_cash');
    expect(getCompanyDashboard(parts.game, parts.company).attention.map(({ type }) => type)).toContain('low_cash');
  });

  test('a Factory and a Retail Center kept from buying by the reserve warn; an empty market does not', () => {
    const parts = start([['Factory', 'lumber'], ['Retail Center', null]]);
    giveCredits(parts.company, 50000, parts.game.getMoney());
    setMarketStock(parts.world, 'wood', 5000);
    setMarketStock(parts.world, 'bread', 5000);
    parts.company.setFactoryCashReserve(1e9);
    const [report] = pass(parts.game, 1);
    expect(report.alerts.filter(({ type }) => type === 'cash_reserve').map(({ buildingLabel, worldName }) => [buildingLabel, worldName]))
      .toEqual(expect.arrayContaining([['Factory', 'Harvest'], ['Retail Center', 'Harvest']]));

    const empty = start([['Factory', 'lumber']]);
    giveCredits(empty.company, 50000, empty.game.getMoney());
    setMarketStock(empty.world, 'wood', 0);
    expect(typesOf(pass(empty.game, 1)[0])).not.toContain('cash_reserve');
  });

  test('a market that holds output back warns with the good; one that is full of nothing made there does not', () => {
    const { game, world } = start();
    setMarketStock(world, 'wheat', 1000000);
    setMarketStock(world, 'cotton', 1000000);
    const [report] = pass(game, 1);
    expect(report.alerts).toEqual([expect.objectContaining({ type: 'market_full', key: 'market_full:3:wheat', goodLabel: 'Wheat' })]);
  });

  test('nothing is said about a rival, or before a day has passed', () => {
    const { game, company } = start();
    expect(attentionOn(game, company, undefined)).toEqual([]);
    jest.spyOn(game.getPlayer(), 'getOwnedCorporations').mockReturnValue([]);
    leaveCash({ game, company }, 0);
    const reports = pass(game, 7);
    expect(reports.flatMap(({ alerts }) => alerts)).toEqual([]);
    expect(reports.flatMap(({ weekly }) => weekly)).toEqual([]);
  });

  test.each([['low_cash'], ['market_full'], ['cash_reserve']])('"until something happens" stops for %s', (reason) => {
    const parts = start([['Factory', 'lumber']]);
    giveCredits(parts.company, 50000, parts.game.getMoney());
    setMarketStock(parts.world, 'wood', 5000);
    if (reason === 'low_cash') leaveCash(parts, 50);
    if (reason === 'market_full') setMarketStock(parts.world, 'wheat', 1000000);
    if (reason === 'cash_reserve') parts.company.setFactoryCashReserve(1e9);
    expect(parts.game.advanceTime({ mode: 'until' })).toEqual(expect.objectContaining({ stopReason: reason, daysAdvanced: 1 }));
  });
});

describe('weekly summary (M1.10, D-145)', () => {
  test('comes at the week\'s end, sums the week\'s days, and explains the change in cash', () => {
    const { game, company } = start([['Factory', 'flour'], ['Factory', 'bread']]);
    pass(game, 7);
    const cash = company.getBalance();
    expect(borrow(game, company, 5000).success).toBe(true);
    const reports = pass(game, 7);
    expect(reports.slice(0, 6).every(({ weekly }) => weekly.length === 0)).toBe(true);

    const [summary] = reports[6].weekly;
    const sum = field => reports.reduce((total, { player }) => total + player[field], 0);
    expect(summary).toEqual(expect.objectContaining({
      companyName: 'Test Corp', week: 2, sales: sum('revenue'), upkeep: sum('upkeep'), inputs: sum('inputs')
    }));
    expect(summary.interest).toBeGreaterThan(0);
    expect(summary.net).toBe(summary.sales - summary.upkeep - summary.inputs - summary.interest);
    expect(summary.cashChange).toBe(summary.net + 5000);
    expect(summary.cash).toBe(cash + summary.cashChange);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('a save in the middle of a week changes nothing in its summary', () => {
    const { game } = start();
    pass(game, 10);
    const loaded = loadGame(JSON.parse(JSON.stringify(getSaveData(game))));
    expect(pass(loaded, 4)[3].weekly).toEqual(pass(game, 4)[3].weekly);
  });

  test('an older save without a ledger loads, and its first summary covers the days it has', () => {
    const { game } = start();
    pass(game, 10);
    const data = JSON.parse(JSON.stringify(getSaveData(game)));
    data.corporations.forEach((corporation) => { delete corporation.ledger; });
    const reports = pass(loadGame(data), 4);
    const [summary] = reports[3].weekly;
    expect(summary.sales).toBe(reports.reduce((total, { player }) => total + player.revenue, 0));
  });

  test('no days add up to nothing', () => {
    expect(totalDays([])).toEqual({ sales: 0, inputs: 0, upkeep: 0, administration: 0, interest: 0, net: 0 });
  });
});
