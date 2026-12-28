/**
 * IPC handlers for building and switching at the player's worlds, near or far (M1.8, D-132 to D-134):
 * `get-company-worlds`, `get-build-menu`, `get-build-quote`, `place-build-order` and `set-building-product`, all
 * invoke. Every request is checked in the main process by `src/orders.js`, whatever the renderer sends.
 */
const { createLogger } = require('../logger');
const orders = require('../orders');

/**
 * Register the order handlers.
 * @param {Object} dependencies - What the handlers need from `windowManager.js`.
 * @param {Object} dependencies.ipcMain - Electron ipcMain instance.
 * @param {Function} dependencies.getCurrentGame - Returns the active game, or null.
 * @param {Function} dependencies.findPlayerControlledCorporation - `(name) => Corporation|null`.
 * @param {Function} dependencies.getMessageText - `(key, vars, fallback) => string`.
 * @returns {void}
 * @example
 * registerOrderHandlers({ ipcMain, getCurrentGame, findPlayerControlledCorporation, getMessageText });
 */
function registerOrderHandlers({ ipcMain, getCurrentGame, findPlayerControlledCorporation, getMessageText }) {
  // Created at registration, not module load, so tests can mock the logger before requiring this module.
  const logger = createLogger('OrderHandlers');

  /**
   * Register a channel that runs on the active game, turning a missing game or an exception into a localized
   * refusal.
   * @param {string} channel - Channel name.
   * @param {string} errorKey - Message key for an unexpected failure.
   * @param {Function} action - `(game, request) => result`.
   * @returns {void}
   * @example
   * handle('get-build-menu', 'orders.load_error', (game, { worldId }) => orders.getBuildMenu(game, worldId));
   */
  function handle(channel, errorKey, action) {
    ipcMain.handle(channel, (event, request) => {
      const game = getCurrentGame();
      if (!game) {
        return { success: false, reason: getMessageText('errors.no_active_game', {}, 'No active game') };
      }
      try {
        return action(game, request || {});
      } catch (error) {
        logger.error(`${channel} failed:`, error);
        return { success: false, reason: getMessageText(errorKey, {}, 'That order could not be handled') };
      }
    });
  }

  // IPC: The worlds a player's company runs, each with its orders on their way. Request: { companyName }.
  handle('get-company-worlds', 'orders.load_error', (game, { companyName }) => {
    const company = findPlayerControlledCorporation(companyName);
    return { success: true, worlds: company ? orders.getCompanyWorlds(game, company) : [] };
  });

  // IPC: The build menu for one of the player's worlds, wherever the ship is. Request: { worldId }.
  handle('get-build-menu', 'orders.load_error', (game, { worldId }) => orders.getBuildMenu(game, worldId));

  // IPC: What a build would cost, for the confirmation window (#70). Request: { worldId, buildingType, product }.
  handle('get-build-quote', 'orders.load_error', (game, request) => orders.quoteBuild(game, request));

  // IPC: Build at the confirmed price. Request: { worldId, buildingType, product, agreedTotal }.
  handle('place-build-order', 'orders.action_error', (game, request) => orders.placeBuild(game, request));

  // IPC: Set what a finished building makes (D-50). Request: { worldId, buildingId, product }.
  handle('set-building-product', 'construction.product_error', (game, request) => orders.placeSwitch(game, request));
}

module.exports = { registerOrderHandlers };
