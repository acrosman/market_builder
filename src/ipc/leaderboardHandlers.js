/**
 * IPC handler for the leaderboard window (M4.2). `src/leaderboard.js` decides what the player may see. Read only.
 */
const { createLogger } = require('../logger');
const { getLeaderboard } = require('../leaderboard');

/**
 * Register the leaderboard handler.
 * @param {Object} dependencies - What the handler needs from `windowManager.js`.
 * @param {Object} dependencies.ipcMain - Electron ipcMain instance.
 * @param {Function} dependencies.getCurrentGame - Returns the active game, or null.
 * @param {Function} dependencies.getMessageText - `(key, vars, fallback) => string`.
 * @returns {void}
 * @example
 * registerLeaderboardHandlers({ ipcMain, getCurrentGame, getMessageText });
 */
function registerLeaderboardHandlers({ ipcMain, getCurrentGame, getMessageText }) {
  // Created at registration, not module load, so tests can mock the logger before requiring this module.
  const logger = createLogger('LeaderboardHandlers');

  // IPC: Every company by net worth, and the news the player may see.
  ipcMain.handle('get-leaderboard', () => {
    const game = getCurrentGame();
    if (!game) {
      return { success: false, reason: getMessageText('errors.no_active_game', {}, 'No active game') };
    }
    try {
      return { success: true, ...getLeaderboard(game) };
    } catch (error) {
      logger.error('get-leaderboard failed:', error);
      return { success: false, reason: getMessageText('leaderboard.unavailable', {}, 'The leaderboard is not available.') };
    }
  });
}

module.exports = { registerLeaderboardHandlers };
