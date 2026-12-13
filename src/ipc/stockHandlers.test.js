const { registerStockHandlers } = require('./stockHandlers');
const { getLocalizedGameMessage } = require('../gameMessages');
const stockActions = require('../stockActions');
const { createTestGame, landPlayerAt, TEST_DATA_DIRECTORY } = require('../testFixtures');

/**
 * Register the stock handlers against a game (or none), with the real message file.
 * @param {Game|null} game - Active game, or null for none.
 * @returns {Object<string, Function>} Registered handlers by channel.
 * @example
 * const handlers = setup(createTestGame());
 */
function setup(game) {
  const handlers = {};
  registerStockHandlers({
    ipcMain: { handle: (channel, handler) => { handlers[channel] = handler; } },
    getCurrentGame: () => game,
    getMessageText: (key, vars, fallback) => getLocalizedGameMessage(TEST_DATA_DIRECTORY, key, vars, fallback)
  });
  return handlers;
}

describe('company stock handlers (M2.2)', () => {
  afterEach(() => jest.restoreAllMocks());

  test('hold, load and unload through the channels, then read the panel state', () => {
    const game = createTestGame();
    const world = landPlayerAt(game);
    const company = game.findCorporation(world.owner);
    company.addStock(world.id, 'wheat', 50);
    const handlers = setup(game);

    expect(handlers['set-stock-hold']({}, { goodName: 'wheat', held: true }).success).toBe(true);
    expect(handlers['load-company-stock']({}, { goodName: 'wheat', quantity: 20 }).success).toBe(true);
    expect(handlers['unload-to-company-stock']({}, { goodName: 'wheat', quantity: 5 }).success).toBe(true);

    const state = handlers['get-company-stock']({});
    expect(state.success).toBe(true);
    expect(state.goods.find(good => good.goodName === 'wheat'))
      .toEqual(expect.objectContaining({ stock: 35, held: true, companyCargo: 15 }));
  });

  test('unload with source player puts the player\'s own goods in; anything else means company cargo', () => {
    const game = createTestGame();
    const world = landPlayerAt(game);
    const company = game.findCorporation(world.owner);
    game.getPlayer().addCargo('chemicals', 3);
    const handlers = setup(game);

    expect(handlers['unload-to-company-stock']({}, { goodName: 'chemicals', quantity: 3, source: 'player' }).success).toBe(true);
    expect(company.getStock(world.id, 'chemicals')).toBe(3);
    expect(handlers['unload-to-company-stock']({}, { goodName: 'chemicals', quantity: 1, source: 'bogus' }))
      .toEqual({ success: false, reason: 'You have only 0 units in the hold' });
  });

  test('a missing request is refused, not thrown', () => {
    const game = createTestGame();
    landPlayerAt(game);
    expect(setup(game)['load-company-stock']({}).success).toBe(false);
  });

  test('every channel refuses without a game', () => {
    const handlers = setup(null);
    for (const channel of Object.keys(handlers)) {
      expect(handlers[channel]({}, {})).toEqual({ success: false, reason: 'No active game' });
    }
    expect(Object.keys(handlers).sort())
      .toEqual(['get-company-stock', 'load-company-stock', 'set-stock-hold', 'unload-to-company-stock']);
  });

  test('an unexpected error becomes a localized refusal', () => {
    const game = createTestGame();
    jest.spyOn(stockActions, 'getCompanyStockState').mockImplementation(() => { throw new Error('boom'); });
    jest.spyOn(stockActions, 'loadCompanyStock').mockImplementation(() => { throw new Error('boom'); });
    const handlers = setup(game);
    expect(handlers['get-company-stock']({})).toEqual({ success: false, reason: 'Unable to load company stock' });
    expect(handlers['load-company-stock']({}, {})).toEqual({ success: false, reason: 'Unable to update company stock' });
  });
});
