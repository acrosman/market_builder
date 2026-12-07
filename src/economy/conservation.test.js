/**
 * End to end: every way money moves in a real game today, with the audit checked after each step.
 * When this fails, the audit's byGroup names the kind of holder that gained or lost credits.
 */
const { Game } = require('../game');
const { transferToCompany, takeCompanyLoan, repayCompanyLoan } = require('./companyFinance');
const { createTestPlayerData, createTestSettings, createTestUniverse } = require('../testFixtures');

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
});
