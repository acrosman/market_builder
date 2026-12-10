const { registerTimeHandlers } = require('./timeHandlers');
const { getLocalizedGameMessage } = require('../gameMessages');
const { createTestGame, TEST_DATA_DIRECTORY } = require('../testFixtures');

/**
 * Register the time handlers against a game (or none), with the real message file.
 * @param {Game|null} game - Active game, or null for none.
 * @returns {Object<string, Function>} Registered handlers by channel.
 * @example
 * const handlers = setup(createTestGame());
 */
function setup(game) {
  const handlers = {};
  registerTimeHandlers({
    ipcMain: { handle: (channel, handler) => { handlers[channel] = handler; } },
    getCurrentGame: () => game,
    getMessageText: (key, vars, fallback) => getLocalizedGameMessage(TEST_DATA_DIRECTORY, key, vars, fallback)
  });
  return handlers;
}

describe('time handlers', () => {
  test('advance-time passes the requested days and returns why it stopped', () => {
    const game = createTestGame();
    const handlers = setup(game);

    const result = handlers['advance-time']({}, { mode: 'days', days: 7 });

    expect(result).toEqual(expect.objectContaining({
      success: true,
      stopReason: 'days_elapsed',
      daysAdvanced: 7,
      clock: expect.objectContaining({ day: 8, week: 2 })
    }));
    expect(game.getTicks()).toBe(70);
  });

  test('advance-time enforces the cap in the main process', () => {
    const game = createTestGame();
    const result = setup(game)['advance-time']({}, { mode: 'days', days: 500 });
    expect(result).toEqual({ success: false, reason: 'Choose between 1 and 28 days.' });
    expect(game.getTicks()).toBe(0);
  });

  test('advance-time with no request is refused', () => {
    const result = setup(createTestGame())['advance-time']({});
    expect(result).toEqual({ success: false, reason: 'That is not a way to pass time.' });
  });

  test('advance-time without a game is refused', () => {
    expect(setup(null)['advance-time']({}, { mode: 'until' }))
      .toEqual({ success: false, reason: 'No active game' });
  });

  test('advance-time turns an unexpected error into a refusal', () => {
    const game = createTestGame();
    jest.spyOn(game, 'advanceTime').mockImplementation(() => { throw new Error('boom'); });
    expect(setup(game)['advance-time']({}, { mode: 'until' }))
      .toEqual({ success: false, reason: 'Unable to pass time right now.' });
  });
});
