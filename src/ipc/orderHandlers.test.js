const { registerOrderHandlers } = require('./orderHandlers');
const { getLocalizedGameMessage } = require('../gameMessages');
const { createTestGame, TEST_DATA_DIRECTORY } = require('../testFixtures');

const CHANNELS = ['get-company-worlds', 'get-build-menu', 'get-build-quote', 'place-build-order', 'set-building-product'];

/**
 * Register the order handlers against a game (or none), with the real message file.
 * @param {Game|null} game - Active game, or null for none.
 * @returns {Object<string, Function>} Registered handlers by channel.
 * @example
 * const handlers = setup(createTestGame());
 */
function setup(game) {
  const handlers = {};
  registerOrderHandlers({
    ipcMain: { handle: (channel, handler) => { handlers[channel] = handler; } },
    getCurrentGame: () => game,
    findPlayerControlledCorporation: name => game?.findCorporation(name) ?? null,
    getMessageText: (key, vars, fallback) => getLocalizedGameMessage(TEST_DATA_DIRECTORY, key, vars, fallback)
  });
  return handlers;
}

describe('order handlers (M1.8)', () => {
  test('quote, confirm and list an order through the channels', () => {
    const handlers = setup(createTestGame());
    const request = { worldId: 3, buildingType: 'Farm', product: 'cotton' };

    const { total } = handlers['get-build-quote']({}, request);
    expect(handlers['place-build-order']({}, { ...request, agreedTotal: total })).toEqual(expect.objectContaining({ success: true, remote: true }));
    expect(handlers['set-building-product']({}, { worldId: 3, buildingId: 1, product: 'yeast' }).success).toBe(true);

    expect(handlers['get-build-menu']({}, { worldId: 3 }).world.orders).toHaveLength(2);
    const { worlds } = handlers['get-company-worlds']({}, { companyName: 'Test Corp' });
    expect(worlds.map(({ name, orders }) => [name, orders.length])).toEqual([['Harvest', 2]]);
    expect(handlers['get-company-worlds']({}, { companyName: 'Rival Co' })).toEqual({ success: true, worlds: [] });
  });

  test.each(CHANNELS)('%s without a game, a request or a working game is refused, not thrown', (channel) => {
    expect(setup(null)[channel]({}, {})).toEqual({ success: false, reason: 'No active game' });
    if (channel !== 'get-company-worlds') {
      expect(setup(createTestGame())[channel]({}).success).toBe(false);
    }
    const broken = createTestGame();
    broken.getUniverse = () => { throw new Error('boom'); };
    const result = setup(broken)[channel]({}, { worldId: 3, companyName: 'Test Corp' });
    expect(result.success).toBe(false);
    expect(result.reason).not.toBe('');
  });
});
