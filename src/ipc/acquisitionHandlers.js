/**
 * IPC handlers for buying worlds (M3.1): `get-world-offer` and `buy-world`, both invoke. The rules are in
 * `src/acquisition.js`, which checks every request against where the player's ship is.
 */
const { createLogger } = require('../logger');
const { getWorldOffer, buyWorldAtCurrentObject } = require('../acquisition');

/**
 * Register the acquisition handlers.
 * @param {Object} dependencies - What the handlers need from `windowManager.js`.
 * @param {Object} dependencies.ipcMain - Electron ipcMain instance.
 * @param {Function} dependencies.getCurrentGame - Returns the active game, or null.
 * @param {Function} dependencies.getMessageText - `(key, vars, fallback) => string`.
 * @returns {void}
 * @example
 * registerAcquisitionHandlers({ ipcMain, getCurrentGame, getMessageText });
 */
function registerAcquisitionHandlers({ ipcMain, getCurrentGame, getMessageText }) {
  // Created at registration, not module load, so tests can mock the logger before requiring this module.
  const logger = createLogger('AcquisitionHandlers');

  /**
   * Run an action on the active game, turning a missing game or an exception into a localized refusal.
   * @param {string} channel - Channel name, for the log.
   * @param {Function} action - `(game) => result`.
   * @returns {Object} The result, or `{ success: false, reason }`.
   * @example
   * return run('get-world-offer', getWorldOffer);
   */
  function run(channel, action) {
    const game = getCurrentGame();
    if (!game) {
      return { success: false, reason: getMessageText('errors.no_active_game', {}, 'No active game') };
    }
    try {
      return action(game);
    } catch (error) {
      logger.error(`${channel} failed:`, error);
      return { success: false, reason: getMessageText('acquisition.error', {}, 'Unable to buy this world right now') };
    }
  }

  // IPC: The price of the world the player's ship is at, and who would pay what.
  ipcMain.handle('get-world-offer', () => run('get-world-offer', getWorldOffer));

  // IPC: Buy that world on the terms the player confirmed. Request: { worldId, agreedPrice, agreedLoan }.
  ipcMain.handle('buy-world', (event, request) => run('buy-world', game => buyWorldAtCurrentObject(game, request || {})));
}

module.exports = { registerAcquisitionHandlers };
