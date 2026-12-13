/**
 * IPC handlers for the company stock panel (M2.2, D-98): `get-company-stock`, `set-stock-hold`,
 * `load-company-stock` and `unload-to-company-stock`, all invoke. Every request is checked in the main process by
 * `src/stockActions.js`, whatever the renderer sends. Selling the company's cargo at a market goes through
 * `trade-goods` with `action: 'sell_company'`.
 */
const { createLogger } = require('../logger');
const stockActions = require('../stockActions');

/**
 * Register the company stock handlers.
 * @param {Object} dependencies - What the handlers need from `windowManager.js`.
 * @param {Object} dependencies.ipcMain - Electron ipcMain instance.
 * @param {Function} dependencies.getCurrentGame - Returns the active game, or null.
 * @param {Function} dependencies.getMessageText - `(key, vars, fallback) => string`.
 * @returns {void}
 * @example
 * registerStockHandlers({ ipcMain, getCurrentGame, getMessageText });
 */
function registerStockHandlers({ ipcMain, getCurrentGame, getMessageText }) {
  // Created at registration, not module load, so tests can mock the logger before requiring this module.
  const logger = createLogger('StockHandlers');

  /**
   * Run a stock action on the active game, turning a missing game or an exception into a localized refusal.
   * @param {string} channel - Channel name, for the log.
   * @param {string} errorKey - Message key for an unexpected failure.
   * @param {Function} action - `(game) => result`.
   * @returns {Object} The action's result, or `{ success: false, reason }`.
   */
  function run(channel, errorKey, action) {
    const currentGame = getCurrentGame();
    if (!currentGame) {
      return { success: false, reason: getMessageText('errors.no_active_game', {}, 'No active game') };
    }
    try {
      return action(currentGame);
    } catch (error) {
      logger.error(`${channel} failed:`, error);
      return { success: false, reason: getMessageText(errorKey, {}, 'Unable to update company stock') };
    }
  }

  // IPC: The company stock panel's state at the player's current world.
  ipcMain.handle('get-company-stock', () =>
    run('get-company-stock', 'company_stock.load_error', game => stockActions.getCompanyStockState(game)));

  // IPC: Hold a good's output at the current world, or stop holding it. Request: { goodName, held }.
  ipcMain.handle('set-stock-hold', (event, request = {}) =>
    run('set-stock-hold', 'company_stock.action_error',
      game => stockActions.setStockHold(game, request.goodName, request.held === true)));

  // IPC: Load the company's goods from stock into the hold. Request: { goodName, quantity }.
  ipcMain.handle('load-company-stock', (event, request = {}) =>
    run('load-company-stock', 'company_stock.action_error',
      game => stockActions.loadCompanyStock(game, request.goodName, request.quantity)));

  // IPC: Unload goods from the hold into company stock. Request: { goodName, quantity, source: 'company'|'player' }.
  ipcMain.handle('unload-to-company-stock', (event, request = {}) =>
    run('unload-to-company-stock', 'company_stock.action_error',
      game => stockActions.unloadToCompanyStock(game, request.goodName, request.quantity,
        request.source === 'player' ? 'player' : 'company')));
}

module.exports = { registerStockHandlers };
