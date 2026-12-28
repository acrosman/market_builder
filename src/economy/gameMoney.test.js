const { Game } = require('../game');
const { Money } = require('./money');
const { createGameMoney, assertGameMoney, getMoneySaveData, restoreGameMoney } = require('./gameMoney');
const { createTestPlayerData, createTestSettings, createTestUniverse } = require('../testFixtures');

describe('game money state', () => {
  test('a new state has nothing endowed and empty reserves', () => {
    const state = createGameMoney();
    expect(state.money.getTotalEndowed()).toBe(0);
    expect(state.bank.name).toBe('bank');
    expect(state.galaxy.name).toBe('galaxy');
    expect(state.bank.getBalance() + state.galaxy.getBalance() + state.escrow.getBalance()).toBe(0);
  });

  test('save data round-trips into a state a game adopts', () => {
    const game = new Game(createTestUniverse(), createTestSettings());
    game.initializeGame(createTestPlayerData());

    const restored = restoreGameMoney(JSON.parse(JSON.stringify(getMoneySaveData(game))));

    expect(restored.money.getTotalEndowed()).toBe(game.getMoney().getTotalEndowed());
    expect(restored.bank.getBalance()).toBe(game.getBank().getBalance());
    expect(restored.galaxy.getBalance()).toBe(game.getGalaxy().getBalance());
    game.restoreMoney(restored);
    expect(game.getMoney()).toBe(restored.money);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test.each([
    [undefined],
    [{}],
    [{ money: new Money(), bank: {}, galaxy: {} }],
    [{ ...createGameMoney(), money: {} }],
    [{ ...createGameMoney(), escrow: undefined }]
  ])('refuses a state that is not a Money and three Reserves (%#)', (state) => {
    expect(() => assertGameMoney(state)).toThrow(TypeError);
    const game = new Game(createTestUniverse(), createTestSettings());
    expect(() => game.restoreMoney(state)).toThrow(TypeError);
  });
});
