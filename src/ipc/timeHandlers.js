/**
 * IPC handler for passing time: `advance-time`, behind the interface's wait buttons (+1 day, +1 week, until
 * something happens). The request is checked in the main process by `advanceTime()` in
 * `src/time/clock.js`, including the `advanceCapDays` cap, whatever the renderer sends.
 */
const { createLogger } = require('../logger');

/**
 * Register the time handlers.
 * @param {Object} dependencies - What the handlers need from `windowManager.js`.
 * @param {Object} dependencies.ipcMain - Electron ipcMain instance.
 * @param {Function} dependencies.getCurrentGame - Returns the active game, or null.
 * @param {Function} dependencies.getMessageText - `(key, vars, fallback) => string`.
 * @returns {void}
 * @example
 * registerTimeHandlers({ ipcMain, getCurrentGame, getMessageText });
 */
function registerTimeHandlers({ ipcMain, getCurrentGame, getMessageText }) {
  // Created at registration, not module load, so tests can mock the logger before requiring this module.
  const logger = createLogger('TimeHandlers');

  // IPC: Pass time by days or until something happens. Returns why it stopped, the notices and day reports
  // from the time passed, and the new clock reading.
  ipcMain.handle('advance-time', (event, request = {}) => {
    const currentGame = getCurrentGame();
    if (!currentGame) {
      return { success: false, reason: getMessageText('errors.no_active_game', {}, 'No active game') };
    }

    try {
      return currentGame.advanceTime(request);
    } catch (error) {
      logger.error('advance-time failed:', error);
      return {
        success: false,
        reason: getMessageText('time.advance_error', {}, 'Unable to pass time right now.')
      };
    }
  });
}

module.exports = { registerTimeHandlers };
