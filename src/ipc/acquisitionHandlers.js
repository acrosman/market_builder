/**
 * IPC handlers for buying worlds (M3.1), `get-world-offer` and `buy-world`, and for selling them (M4.1c), `get-world-sale-offer` and
 * `sell-world`, all invoke. The rules are in `src/acquisition.js` and `src/worldSale.js`, which check every request against where
 * the player's ship is.
 */
const { createLogger } = require('../logger');
const { getWorldOffer, buyWorldAtCurrentObject } = require('../acquisition');
const { getSaleOffer, sellWorldAtCurrentObject } = require('../worldSale');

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
   * @param {Object} [failure] - `{ key, text }`, the message for an exception.
   * @returns {Object} The result, or `{ success: false, reason }`.
   * @example
   * return run('get-world-offer', getWorldOffer);
   */
  function run(channel, action, failure = { key: 'acquisition.error', text: 'Unable to buy this world right now' }) {
    const game = getCurrentGame();
    if (!game) {
      return { success: false, reason: getMessageText('errors.no_active_game', {}, 'No active game') };
    }
    try {
      return action(game);
    } catch (error) {
      logger.error(`${channel} failed:`, error);
      return { success: false, reason: getMessageText(failure.key, {}, failure.text) };
    }
  }

  // IPC: The price of the world the player's ship is at, and who would pay what.
  ipcMain.handle('get-world-offer', () => run('get-world-offer', getWorldOffer));

  // IPC: Buy that world on the terms the player confirmed. Request: { worldId, agreedPrice, agreedLoan }.
  ipcMain.handle('buy-world', (event, request) => run('buy-world', game => buyWorldAtCurrentObject(game, request || {})));

  const saleFailure = { key: 'world_sale.error', text: 'Unable to sell this world right now' };

  // IPC: What the people of the world the player's ship is at would pay for it.
  ipcMain.handle('get-world-sale-offer', () => run('get-world-sale-offer', getSaleOffer, saleFailure));

  // IPC: Sell them that world, or abandon it. Request: { worldId, agreedPrice }.
  ipcMain.handle('sell-world', (event, request) =>
    run('sell-world', game => sellWorldAtCurrentObject(game, request || {}), saleFailure));
}

module.exports = { registerAcquisitionHandlers };
