const { DEFAULT_GROWTH_TUNING, getGrowthTuning, worldGrowth, runMoneyGrowth } = require('./moneyGrowth');
const { REASONS } = require('./money');
const { healthyWallet } = require('./wallets');
const { createTestGame } = require('../testFixtures');
const { loadInternals } = require('../internals');

describe('money growth (M1.6, D-54, D-74, D-76)', () => {
  test('tuning: the shipped file matches the defaults, and bad values fall back key by key', () => {
    expect(getGrowthTuning(loadInternals())).toEqual(DEFAULT_GROWTH_TUNING);
    expect(getGrowthTuning({})).toEqual(DEFAULT_GROWTH_TUNING);
    expect(getGrowthTuning({ moneyGrowth: { salesShare: -1, worldDailyCapShare: 0 } }))
      .toEqual({ salesShare: DEFAULT_GROWTH_TUNING.salesShare, worldDailyCapShare: 0 });
    expect(getGrowthTuning({ moneyGrowth: { salesShare: 0.5, worldDailyCapShare: 'a lot' } }))
      .toEqual({ salesShare: 0.5, worldDailyCapShare: DEFAULT_GROWTH_TUNING.worldDailyCapShare });
  });

  test('a world earns its sales share, rounded down, up to its daily cap', () => {
    const game = createTestGame();
    const harvest = game.findStellarObject(3);
    const internals = { ...game.getInternals(), moneyGrowth: { salesShare: 0.25, worldDailyCapShare: 0.02 } };
    const cap = Math.floor(healthyWallet(harvest, internals) * 0.02);

    expect(worldGrowth(harvest, 217, internals)).toEqual({ earned: 54, cap, paid: 54 });
    expect(worldGrowth(harvest, 1e7, internals)).toEqual({ earned: 2500000, cap, paid: cap });
    expect(worldGrowth(harvest, 0, internals).paid).toBe(0);
    expect(worldGrowth(harvest, Number.NaN, internals).paid).toBe(0);
  });

  test('pays each selling world in proportion to its own sales, through the galaxy (D-76)', () => {
    const game = createTestGame({ moneyGrowth: { salesShare: 0.5, worldDailyCapShare: 0.05 } });
    const money = game.getMoney();
    const galaxy = game.getGalaxy();
    const terra = game.findStellarObject(1);
    const harvest = game.findStellarObject(3);
    const endowedBefore = money.getTotalEndowed();
    const galaxyBefore = galaxy.getBalance();
    const terraBefore = terra.getBalance();
    const harvestBefore = harvest.getBalance();

    const result = runMoneyGrowth({
      money,
      galaxy,
      sales: [{ world: terra, sales: 100 }, { world: harvest, sales: 300 }],
      internals: game.getInternals()
    });

    expect(result).toEqual({
      sales: 400,
      growth: 200,
      capped: 0,
      worlds: [
        { worldId: 1, sales: 100, paid: 50, capped: 0 },
        { worldId: 3, sales: 300, paid: 150, capped: 0 }
      ]
    });
    expect(terra.getBalance()).toBe(terraBefore + 50);
    expect(harvest.getBalance()).toBe(harvestBefore + 150);
    expect(money.getTotalEndowed()).toBe(endowedBefore + 200);
    // The galaxy was endowed the day's total and paid it all on, so its own balance didn't change.
    expect(money.endowedByReason[REASONS.MONEY_GROWTH]).toBe(200);
    expect(money.transferredByReason[REASONS.MONEY_GROWTH]).toBe(200);
    expect(galaxy.getBalance()).toBe(galaxyBefore);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('a capped world gets its cap, and the rest is never created', () => {
    const game = createTestGame({ moneyGrowth: { salesShare: 1, worldDailyCapShare: 0.001 } });
    const harvest = game.findStellarObject(3);
    const cap = Math.floor(healthyWallet(harvest, game.getInternals()) * 0.001);
    const endowedBefore = game.getMoney().getTotalEndowed();

    const result = runMoneyGrowth({ money: game.getMoney(), galaxy: game.getGalaxy(),
      sales: [{ world: harvest, sales: 5000 }], internals: game.getInternals() });

    expect(result.growth).toBe(cap);
    expect(result.capped).toBe(5000 - cap);
    expect(game.getMoney().getTotalEndowed()).toBe(endowedBefore + cap);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('no sales, no world, or a zero share creates nothing', () => {
    const game = createTestGame({ moneyGrowth: { salesShare: 0, worldDailyCapShare: 0.02 } });
    const harvest = game.findStellarObject(3);
    const endowedBefore = game.getMoney().getTotalEndowed();
    const galaxyBefore = game.getGalaxy().getBalance();
    const options = { money: game.getMoney(), galaxy: game.getGalaxy(), internals: game.getInternals() };

    expect(runMoneyGrowth({ ...options, sales: [] })).toEqual({ sales: 0, growth: 0, capped: 0, worlds: [] });
    expect(runMoneyGrowth({ ...options, sales: undefined }).growth).toBe(0);
    expect(runMoneyGrowth({ ...options, sales: [{ world: null, sales: 100 }, { world: harvest, sales: 0 }] }))
      .toEqual({ sales: 0, growth: 0, capped: 0, worlds: [] });
    expect(runMoneyGrowth({ ...options, sales: [{ world: harvest, sales: 100 }] }).worlds)
      .toEqual([{ worldId: 3, sales: 100, paid: 0, capped: 0 }]);
    expect(game.getMoney().getTotalEndowed()).toBe(endowedBefore);
    expect(game.getMoney().transferredByReason[REASONS.MONEY_GROWTH]).toBeUndefined();
    expect(game.getGalaxy().getBalance()).toBe(galaxyBefore);
  });

  test('the daily cycle grows money from the day\'s production sales on the home world', () => {
    const game = createTestGame();
    const endowedBefore = game.getMoney().getTotalEndowed();

    const report = game.advanceTicks(10, 'test').days[0];

    const homeSales = report.worlds.reduce((sum, summary) => sum + summary.revenue, 0);
    expect(homeSales).toBeGreaterThan(0);
    expect(report.growth.sales).toBe(homeSales);
    expect(report.growth.growth).toBe(Math.floor(homeSales * DEFAULT_GROWTH_TUNING.salesShare));
    expect(game.getMoney().getTotalEndowed()).toBe(endowedBefore + report.growth.growth);
    expect(game.auditMoney().balanced).toBe(true);
  });
});
