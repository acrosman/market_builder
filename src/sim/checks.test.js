const {
  snapshotCash, checkConservation, checkBalances, checkStock, checkCompanyStock, checkPriceIndex,
  checkProfitAndLoss, checkDay
} = require('./checks');
const { createTestGame } = require('../testFixtures');
const { SET_BALANCE } = require('../economy/balance');

/**
 * Run one day on a test game and return what the checks need.
 * @returns {{game: Object, report: Object, cashBefore: Map}} The day.
 */
function oneDay() {
  const game = createTestGame();
  const cashBefore = snapshotCash(game);
  const report = game.advanceTicks(10, 'test').days[0];
  return { game, report, cashBefore };
}

describe('harness checks (M1.6)', () => {
  test('a real day passes every check', () => {
    const { game, report, cashBefore } = oneDay();
    expect(checkDay(game, report, cashBefore)).toEqual([]);
  });

  test('money created outside money.js fails conservation and names the kinds of holder', () => {
    const { game } = oneDay();
    const world = game.findStellarObject(1);
    world[SET_BALANCE](world.getBalance() + 7);
    expect(checkConservation(game, 2)).toEqual([
      expect.objectContaining({ day: 2, check: 'conservation', detail: expect.stringContaining('by 7') })
    ]);
  });

  test('a fractional balance, or a negative one outside companies, fails; an overdrawn company passes', () => {
    const { game } = oneDay();
    game.findStellarObject(1)[SET_BALANCE](10.5);
    game.getBank()[SET_BALANCE](-1);
    game.getPlayer().corporation[SET_BALANCE](-500);
    const failures = checkBalances(game, 4);
    expect(failures).toHaveLength(2);
    expect(failures.map((failure) => failure.detail).join(' ')).toMatch(/10\.5.*negative \(-1\)/);
  });

  test('negative or non-numeric stock fails', () => {
    const { game } = oneDay();
    const world = game.findStellarObject(3);
    world.marketState.inventory.wheat = -2;
    world.marketState.inventory.water = Number.NaN;
    expect(checkStock(game, 5).map((failure) => failure.detail)).toEqual([
      expect.stringContaining('wheat stock is -2'),
      expect.stringContaining('water stock is NaN')
    ]);
  });

  test('company stock that is not whole, negative or over storage fails (M2.2)', () => {
    const { game } = oneDay();
    const company = game.getPlayer().corporation;
    const worldId = company.getHomeWorldId();
    company.setHeld(worldId, 'wheat', true);
    company.addStock(worldId, 'wheat', 300);
    expect(checkCompanyStock(game, 5)).toEqual([]);

    company.stockRecord(worldId).goods.cotton = 1.5;
    company.stockRecord(worldId).goods.wood = -1;
    expect(checkCompanyStock(game, 5).map((failure) => failure.detail)).toEqual([
      expect.stringContaining('cotton at'),
      expect.stringContaining('wood at'),
      expect.stringContaining('storage 300')
    ]);
  });

  test('a galaxy price level that is out of bounds or not a number fails (M2.5)', () => {
    const { game } = oneDay();
    expect(checkPriceIndex(game, 5)).toEqual([]);
    game.getPriceIndex().levels.bread = 2.5;
    game.getPriceIndex().levels.wheat = NaN;
    expect(checkPriceIndex(game, 5).map(({ day, check, detail }) => `${day} ${check} ${detail}`).sort())
      .toEqual(['5 price-index bread level is 2.5', '5 price-index wheat level is NaN']);
  });

  test('cash that moved without a report, or a report that is not a number, fails the P&L', () => {
    const { game, report, cashBefore } = oneDay();
    const company = game.getPlayer().corporation;
    const shifted = new Map(cashBefore);
    shifted.set(company.name, cashBefore.get(company.name) + 3);
    expect(checkProfitAndLoss(game, report, shifted)).toEqual([
      expect.objectContaining({ check: 'pnl', detail: expect.stringContaining('the day\'s reports say') })
    ]);

    const broken = { ...report, worlds: [{ ...report.worlds[0], revenue: Number.NaN }] };
    const failures = checkProfitAndLoss(game, broken, cashBefore);
    expect(failures[0].detail).toContain('net is NaN');
    expect(failures).toHaveLength(2);
  });

  test('a report with no worlds expects no change in any company\'s cash', () => {
    const game = createTestGame();
    expect(checkProfitAndLoss(game, { day: 1 }, snapshotCash(game))).toEqual([]);
  });
});
