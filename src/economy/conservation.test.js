/**
 * End to end: every way money moves in a real game today, with the audit checked after each step.
 * When this fails, the audit's byGroup names the kind of holder that gained or lost credits.
 */
const { Game } = require('../game');
const { transferToCompany, takeCompanyLoan, repayCompanyLoan } = require('./companyFinance');
const { createTestPlayerData, createTestSettings, createTestUniverse, createTestGame } = require('../testFixtures');

describe('money is conserved across a session (M1.2)', () => {
  test('trades, investment, a loan, construction with imports, and a repayment all balance', () => {
    const game = new Game(createTestUniverse(), createTestSettings());
    game.initializeGame(createTestPlayerData());
    const player = game.getPlayer();
    const company = player.corporation;
    const money = game.getMoney();
    const expectBalanced = () => expect(game.auditMoney()).toEqual(expect.objectContaining({ balanced: true }));
    expectBalanced();
    const totalAtStart = money.getTotalEndowed();

    // Trade at Terra in System 1, where the player starts.
    player.landedOn = 1;
    const terra = game.findStellarObject(1);
    const goodName = Object.keys(terra.marketState.inventory)[0];
    expect(game.getMarket().buyGood(player, 1, goodName, 1).success).toBe(true);
    expectBalanced();
    expect(game.getMarket().sellGood(player, 1, goodName, 1).success).toBe(true);
    expectBalanced();

    // Invest, borrow, build a Mine on the home world (Harvest, system 3), then repay.
    expect(transferToCompany(money, player, company, 500).success).toBe(true);
    expectBalanced();
    const { loan } = takeCompanyLoan(money, game.getBank(), company, 3000);
    expectBalanced();

    player.location = 3;
    player.landedOn = 3;
    const harvest = game.findStellarObject(3);
    const walletBefore = harvest.getBalance();
    const galaxyBefore = game.getGalaxy().getBalance();
    const built = game.buildBuildingAtCurrentObject('Mine');
    expect(built.success).toBe(true);
    expect(harvest.getBalance() + game.getGalaxy().getBalance() - walletBefore - galaxyBefore).toBe(built.totalCost);
    expectBalanced();

    expect(repayCompanyLoan(money, game.getBank(), company, loan.id, 1000).success).toBe(true);
    expectBalanced();

    // Nothing was created after the books opened.
    expect(money.getTotalEndowed()).toBe(totalAtStart);
  });

  test('180 days of production, upkeep, consumption, drift and recirculation balance every day (M1.4)', () => {
    const game = createTestGame();
    const money = game.getMoney();
    const company = game.getPlayer().corporation;
    const totalAtStart = money.getTotalEndowed();
    const cashAtStart = company.getBalance();
    let earned = 0;
    let sold = 0;
    let grown = 0;

    for (let day = 1; day <= 180; day++) {
      const result = game.advanceTicks(10, 'test');
      const report = result.days[0];
      earned += report.player.net;
      sold += report.player.revenue;
      grown += report.growth.growth;
      const audit = game.auditMoney();
      if (!audit.balanced) {
        throw new Error(`Day ${day}: money out of balance by ${audit.difference} (${JSON.stringify(audit.byGroup)})`);
      }
    }

    // The only new money is growth from production sales (D-54).
    expect(grown).toBeGreaterThan(0);
    expect(money.getTotalEndowed()).toBe(totalAtStart + grown);
    // The company's cash changed by exactly what the daily reports said it earned.
    expect(company.getBalance()).toBe(cashAtStart + earned);
    // Production sold, so money moved. (Net can be negative: once the home market reaches its stock cap the
    // Farm makes nothing but still pays upkeep, D-78/D-79.)
    expect(sold).toBeGreaterThan(0);
    // No market went negative or stopped being a number, and every world kept some money.
    for (const world of game.getUniverse().stellarObjects) {
      expect(Number.isSafeInteger(world.getBalance())).toBe(true);
      for (const stock of Object.values(world.marketState?.inventory || {})) {
        expect(Number.isFinite(stock)).toBe(true);
        expect(stock).toBeGreaterThanOrEqual(0);
      }
    }
    const homeWorld = game.findStellarObject(company.getHomeWorldId());
    expect(homeWorld.getBalance()).toBeGreaterThan(0);
  });
});
