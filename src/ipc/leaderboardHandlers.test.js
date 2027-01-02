const mockError = jest.fn();
jest.mock('../logger', () => ({ createLogger: () => ({ error: mockError, warn: jest.fn(), info: jest.fn(), debug: jest.fn() }) }));

const { registerLeaderboardHandlers } = require('./leaderboardHandlers');
const { getLocalizedGameMessage } = require('../gameMessages');
const { createTestGame } = require('../testFixtures');

/**
 * Ask for the leaderboard of a game.
 * @param {Object|null} game - The active game.
 * @returns {Object} The handler's answer.
 * @example
 * const { companies } = ask(createTestGame());
 */
function ask(game) {
  const handlers = {};
  registerLeaderboardHandlers({
    ipcMain: { handle: (channel, handler) => { handlers[channel] = handler; } },
    getCurrentGame: () => game,
    getMessageText: (key, vars, fallback) => getLocalizedGameMessage('data/default/en-us', key, vars, fallback)
  });
  return handlers['get-leaderboard']();
}

describe('leaderboardHandlers (M4.2)', () => {
  test('answers from the game with plain data', () => {
    const answer = ask(createTestGame());
    expect(answer).toEqual({ success: true, companies: [expect.objectContaining({ rank: 1, isPlayer: true })], news: [] });
    expect(JSON.parse(JSON.stringify(answer))).toEqual(answer);
  });

  test('says there is no game, and logs a failure instead of throwing', () => {
    expect(ask(null)).toEqual({ success: false, reason: expect.stringMatching(/\w/) });
    expect(ask({ getPlayer: () => { throw new Error('broken'); } })).toEqual({ success: false, reason: 'The leaderboard is not available.' });
    expect(mockError).toHaveBeenCalledWith('get-leaderboard failed:', expect.any(Error));
  });
});
