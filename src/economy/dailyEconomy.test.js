const { runWorldsStep, runMoneyGrowthStep, runRecirculationStep } = require('./dailyEconomy');
const { REASONS } = require('./money');
const { Corporation } = require('../corporation');
const { createTestGame } = require('../testFixtures');
const { grantBuilding } = require('../construction');

/**
 * A blank report, as runDailyCycle starts one.
 * @returns {Object} Report.
 */
function blankReport() {
  return { day: 1, dayOfWeek: 1, week: 1, weekEnded: false, events: [] };
}

describe('the economy\'s daily steps (M1.4)', () => {
  test('the worlds step runs every world and totals only the player\'s companies (D-52)', () => {
    const game = createTestGame();
    const rival = new Corporation('Rival Works', 'A rival', false);
    game.addCorporation(rival);
    const terra = game.findStellarObject(1);
    terra.setOwner('Rival Works');
    grantBuilding(terra, 'Farm', game.getBuildingsData());
    const report = blankReport();

    runWorldsStep({ game, day: 1, report });

    expect(report.worlds.map((summary) => summary.owner).sort()).toEqual(['Rival Works', game.getPlayer().corporation.name].sort());
    const home = report.worlds.find((summary) => summary.owner !== 'Rival Works');
    expect(report.player).toEqual({
      revenue: home.revenue,
      upkeep: home.upkeep,
      net: home.revenue - home.upkeep,
      buildings: 1
    });
    // The rival's Farm ran and paid the rival (who started with nothing), but isn't in the player's line.
    const rivalDay = report.worlds.find((summary) => summary.owner === 'Rival Works');
    expect(rivalDay.production).toEqual([expect.objectContaining({ buildingType: 'Farm', made: 42 })]);
    expect(rival.getBalance()).toBe(rivalDay.revenue - rivalDay.upkeep);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('a player with no worlds reports zeros', () => {
    const game = createTestGame();
    game.findStellarObject(game.getPlayer().corporation.getHomeWorldId()).setOwner('Independent');
    const report = blankReport();

    runWorldsStep({ game, day: 1, report });

    expect(report.worlds).toEqual([]);
    expect(report.player).toEqual({ revenue: 0, upkeep: 0, net: 0, buildings: 0 });
  });

  test('the growth step pays the worlds that sold today, from the worlds step\'s summaries (M1.6)', () => {
    const game = createTestGame({ moneyGrowth: { salesShare: 0.5, worldDailyCapShare: 0.05 } });
    const report = blankReport();
    runWorldsStep({ game, day: 1, report });
    const home = report.worlds[0];

    runMoneyGrowthStep({ game, day: 1, report });

    expect(home.revenue).toBeGreaterThan(0);
    expect(report.growth).toEqual(expect.objectContaining({ sales: home.revenue, growth: Math.floor(home.revenue / 2) }));
    expect(report.growth.worlds).toEqual([expect.objectContaining({ worldId: home.worldId })]);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('the growth step with no worlds step before it grows nothing', () => {
    const game = createTestGame();
    const report = blankReport();
    runMoneyGrowthStep({ game, day: 1, report });
    expect(report.growth).toEqual({ sales: 0, growth: 0, capped: 0, worlds: [] });
  });

  test('the recirculation step records what moved', () => {
    const game = createTestGame();
    game.getMoney().transfer(game.findStellarObject(1), game.getGalaxy(), 2000, REASONS.DRIFT);
    const report = blankReport();

    runRecirculationStep({ game, day: 1, report });

    expect(report.recirculation).toEqual({ paid: 200, collected: 0 });
    expect(game.auditMoney().balanced).toBe(true);
  });
});
