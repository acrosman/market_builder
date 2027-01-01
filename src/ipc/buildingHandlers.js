/**
 * IPC handlers for the buildings at the world the player's ship is at, all invoke: the build menu, building (M1.8),
 * switching what a building makes, and mothballing (M3.3). The rules are in `src/construction.js` and
 * `src/mothballing.js`, which check every request against where the ship is.
 */
const { createLogger } = require('../logger');
const { previewMothballAtCurrentObject, setMothballedAtCurrentObject } = require('../mothballing');

/**
 * Register the building handlers.
 * @param {Object} dependencies - What the handlers need from `windowManager.js`.
 * @param {Object} dependencies.ipcMain - Electron ipcMain instance.
 * @param {Function} dependencies.getCurrentGame - Returns the active game, or null.
 * @param {Function} dependencies.getMessageText - `(key, vars, fallback) => string`.
 * @returns {void}
 * @example
 * registerBuildingHandlers({ ipcMain, getCurrentGame, getMessageText });
 */
function registerBuildingHandlers({ ipcMain, getCurrentGame, getMessageText }) {
  // Created at registration, not module load, so tests can mock the logger before requiring this module.
  const logger = createLogger('BuildingHandlers');

  /**
   * Run an action on the active game, turning a missing game or an exception into a localized refusal.
   * @param {string} channel - Channel name, for the log.
   * @param {Function} action - `(game) => result`.
   * @param {string} errorKey - Message key for an exception.
   * @param {string} fallback - Its text when the message is missing.
   * @returns {Object} The result, or `{ success: false, reason }`.
   * @example
   * return run('get-build-quote', game => game.quoteBuildAtCurrentObject({}), 'construction.build_error', 'Unable to build right now');
   */
  function run(channel, action, errorKey, fallback) {
    const game = getCurrentGame();
    if (!game) {
      return { success: false, reason: getMessageText('errors.no_active_game', {}, 'No active game') };
    }
    try {
      return action(game);
    } catch (error) {
      logger.error(`${channel} failed:`, error);
      return { success: false, reason: getMessageText(errorKey, {}, fallback) };
    }
  }

  const buildError = ['construction.build_error', 'Unable to build right now'];
  const productError = ['construction.product_error', 'Unable to change what it makes'];
  const mothballError = ['construction.mothball_error', 'Unable to change that building right now'];

  // IPC: The build menu at the current location; empty when there is none.
  ipcMain.handle('get-buildable-buildings', () => getCurrentGame()?.getBuildableBuildingsForCurrentObject() ?? []);

  // IPC: What a build at the current location would cost, for the confirmation window (#70). Takes
  // `{ buildingType, product }`.
  ipcMain.handle('get-build-quote', (event, request) =>
    run('get-build-quote', game => game.quoteBuildAtCurrentObject(request || {}), ...buildError));

  // IPC: Build at the current location at the price the player confirmed. Takes `{ buildingType, product, agreedTotal }`.
  ipcMain.handle('construct-building', (event, request) =>
    run('construct-building', game => game.confirmBuildAtCurrentObject(request || {}), ...buildError));

  // IPC: Set what a built production building at the current location makes, from the next day (D-50).
  ipcMain.handle('set-building-product', (event, request) => run('set-building-product', (game) => {
    const { buildingId, product } = request || {};
    if (!Number.isInteger(buildingId) || typeof product !== 'string') {
      return {
        success: false,
        reason: getMessageText('construction.reasons.product_not_built', {}, 'There is no such building here to change')
      };
    }
    return game.setBuildingProductAtCurrentObject(buildingId, product);
  }, ...productError));

  // IPC: What mothballing or reopening a building here would do (M3.3). Takes `{ buildingId, mothballed }`.
  ipcMain.handle('get-mothball-preview', (event, request) =>
    run('get-mothball-preview', game => previewMothballAtCurrentObject(game, request || {}), ...mothballError));

  // IPC: Mothball or reopen a building here, from the next day (M3.3). Takes `{ buildingId, mothballed }`.
  ipcMain.handle('set-building-mothballed', (event, request) =>
    run('set-building-mothballed', game => setMothballedAtCurrentObject(game, request || {}), ...mothballError));
}

module.exports = { registerBuildingHandlers };
