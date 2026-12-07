const { Game } = require('../game');
const { healthyWallet } = require('./wallets');
const { createTestPlayerData, createTestSettings, createTestUniverse } = require('../testFixtures');

/**
 * A new game on the shared test universe.
 * @returns {Game} Initialized game.
 * @example
 * const game = createNewGame();
 */
function createNewGame() {
  const game = new Game(createTestUniverse(), createTestSettings());
  game.initializeGame(createTestPlayerData());
  return game;
}

describe('a new game opens its books', () => {
  test('every opening balance is endowed, so the audit balances from the start', () => {
    const game = createNewGame();
    const audit = game.auditMoney();
    expect(audit.balanced).toBe(true);
    expect(audit.totalEndowed).toBeGreaterThan(0);
  });

  test("each world's wallet starts at its healthy size", () => {
    const game = createNewGame();
    game.getUniverse().stellarObjects.forEach(world => {
      expect(world.getBalance()).toBe(healthyWallet(world, game.getInternals()));
    });
    expect(game.findStellarObject(3).getBalance()).toBeGreaterThan(0); // the Farm World
  });

  test('the bank, the galaxy, the company, the player and the NPCs hold their starting money', () => {
    const game = createNewGame();
    const { money, start } = game.getInternals();
    const byGroup = game.auditMoney().byGroup;

    expect(game.getBank().getBalance()).toBe(money.bankReserves);
    expect(game.getGalaxy().getBalance()).toBe(money.galaxyReserves);
    expect(byGroup.companies).toBe(start.companyCash);
    expect(byGroup.player).toBe(game.getSettings().starting_credits);
    expect(byGroup.npcs).toBe(game.getNPCs().reduce((sum, npc) => sum + npc.getBalance(), 0));
  });

  test('tuning with no bank or galaxy reserves endows nothing there', () => {
    const internals = { ...require('../internals').loadInternals(), money: { bankReserves: 0, galaxyReserves: 0 } };
    const game = new Game(createTestUniverse(), createTestSettings(), internals);
    game.initializeGame(createTestPlayerData());
    expect(game.getBank().getBalance()).toBe(0);
    expect(game.getGalaxy().getBalance()).toBe(0);
    expect(game.auditMoney().balanced).toBe(true);
  });
});
