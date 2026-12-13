const { createUniverse } = require('./universe');
const { getGalaxyTuning, normalizeGalaxyParams } = require('./galaxy');
const { Game } = require('./game');
const { Corporation } = require('./corporation');
const { loadInternals } = require('./internals');
const { loadGoods } = require('./goods');
const { registerCompanyHandlers } = require('./ipc/companyHandlers');
const { registerTimeHandlers } = require('./ipc/timeHandlers');
const { registerStockHandlers } = require('./ipc/stockHandlers');
const { sellCompanyCargo } = require('./stockActions');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { getGameMessages: loadGameMessages, getLocalizedGameMessage } = require('./gameMessages');
const { createLogger, validLogLevels } = require('./logger');

/**
 * Register all main-process IPC listeners and handlers.
 * @param {Object} dependencies - Required callbacks and runtime state.
 * @param {Object} dependencies.ipcMain - Electron ipcMain instance.
 * @param {Object} dependencies.gameSettings - Loaded game settings.
 * @param {Function} dependencies.getGameSetupWindow - Returns active setup window.
 * @param {Function} dependencies.openGameSetupWindow - Opens setup window.
 * @param {Function} dependencies.openGameWindow - Opens main game window.
 * @param {Function} dependencies.getMainWindow - Returns active main window.
 * @param {Function} dependencies.getCurrentGame - Returns the active game session (single source of truth lives in main.js).
 * @param {Function} dependencies.setCurrentGame - Replaces the active game session (single source of truth lives in main.js).
 * @returns {void}
 * @example
 * registerIpcHandlers({
 *   ipcMain, gameSettings, getGameSetupWindow, openGameSetupWindow, openGameWindow, getMainWindow,
 *   getCurrentGame, setCurrentGame
 * });
 */
function registerIpcHandlers(dependencies) {
  const {
    ipcMain,
    gameSettings,
    getGameSetupWindow,
    openGameSetupWindow,
    openGameWindow,
    getMainWindow,
    getCurrentGame,
    setCurrentGame
  } = dependencies;
  const logger = createLogger('main');
  const baseDir = path.join(__dirname, '..');
  let currentUniverse = null;

  /**
   * Get a renderer-friendly company management snapshot.
   * @param {Object} corporation - Corporation instance.
   * @returns {Object|null} Company management state.
   * @example
   * const state = getCompanyManagementState(corporation);
   */
  function getCompanyManagementState(corporation) {
    if (!corporation || typeof corporation.getCompanyManagementState !== 'function') {
      return null;
    }

    const game = getCurrentGame();
    // Company stock counts at its world's market price (M2.2)
    const priceStock = typeof game?.getStockPricer === 'function' ? game.getStockPricer() : undefined;
    return corporation.getCompanyManagementState(game?.getUniverse(), {}, priceStock);
  }

  /**
   * Get all corporations controlled by the current player.
   * @returns {Object[]} Player-owned corporations.
   * @example
   * const companies = getPlayerControlledCorporations();
   */
  function getPlayerControlledCorporations() {
    const currentGame = getCurrentGame();
    if (!currentGame || !currentGame.getPlayer()) {
      return [];
    }

    return currentGame.getPlayer().getOwnedCorporations(currentGame.getCorporations());
  }

  /**
   * Find a player-controlled corporation by name.
   * @param {string} companyName - Corporation name.
   * @returns {Object|null} Corporation instance or null.
   * @example
   * const corporation = findPlayerControlledCorporation('Acme Corp');
   */
  function findPlayerControlledCorporation(companyName) {
    if (!companyName) {
      return null;
    }

    return getPlayerControlledCorporations().find(corporation => corporation.name === companyName) || null;
  }

  /**
   * Build a graph-only universe response for renderer map previews.
   * @param {Object} universe - Universe instance.
   * @returns {Object} Renderer-friendly graph payload.
   * @example
   * const graph = getUniverseGraph(currentUniverse);
   */
  function getUniverseGraph(universe) {
    return {
      systems: universe.systems.map(sys => ({
        id: sys.id,
        name: sys.name,
        connections: sys.connections
      })),
      stellarObjects: universe.stellarObjects.map(obj => ({
        id: obj.id,
        type: obj.type,
        location: obj.location
      }))
    };
  }

  /**
   * Build a universe object summary used by new game setup screens.
   * @param {Object} universe - Universe instance.
   * @returns {Object} Summary counts by type and by system.
   * @example
   * const summary = getUniverseSummary(currentUniverse);
   */
  function getUniverseSummary(universe) {
    return {
      typeTotals: universe.getStellarObjectTypeTotals(),
      typeCountsBySystem: universe.getStellarObjectTypeCountsBySystem()
    };
  }

  /**
   * Load game messages data, optionally by nested dot-notation key.
   * @param {string} [messageKey] - Optional nested message key
   * @returns {Object|string|null} Message object, string, or null when missing
   * @example
   * const text = getGameMessages('construction.reasons.no_active_game');
   */
  function getGameMessages(messageKey) {
    return loadGameMessages(
      gameSettings.data_directory || 'data/default/en-us',
      messageKey,
      { baseDir, logger }
    );
  }

  /**
   * Resolve a localized message, with token substitution, for an IPC result.
   * @param {string} messageKey - Dot-path key in game_messages.json.
   * @param {Object} [vars={}] - Token values.
   * @param {string} [fallback=''] - Text used only when the key is missing.
   * @returns {string} Localized text.
   * @example
   * return { success: false, message: getMessageText('errors.no_active_game', {}, 'No active game') };
   */
  function getMessageText(messageKey, vars = {}, fallback = '') {
    return getLocalizedGameMessage(
      gameSettings.data_directory || 'data/default/en-us',
      messageKey,
      vars,
      fallback,
      { baseDir, logger }
    );
  }

  /**
   * Localized reason a company name was refused.
   * @param {{name: string, reason: string}} nameCheck - Result of `Corporation.checkName()`.
   * @returns {string} Message for the player.
   * @example
   * getCompanyNameError({ name: 'Independent', reason: 'reserved' });
   */
  function getCompanyNameError(nameCheck) {
    const fallbacks = {
      empty: 'A company needs a name',
      reserved: `A company can't be called ${nameCheck.name}`,
      taken: `Another company is already called ${nameCheck.name}`
    };
    return getMessageText(`errors.company_name_${nameCheck.reason}`, { companyName: nameCheck.name }, fallbacks[nameCheck.reason]);
  }

  // IPC: Open or focus the new game setup modal window.
  ipcMain.on('open-new-game', () => {
    try {
      openGameSetupWindow();
    } catch (error) {
      logger.error('Error opening game setup window:', error);
    }
  });

  // IPC: Forward renderer-side logs to main logger with validation.
  ipcMain.on('renderer-log', (event, payload = {}) => {
    const { level, scope = 'renderer', args = [] } = payload;

    if (!Array.isArray(args)) {
      logger.warn('Rejected renderer log with invalid arguments (expected an array):', [args]);
      return;
    }

    const rendererLogger = createLogger(`renderer:${scope}`);
    if (!validLogLevels.has(level)) {
      rendererLogger.error('Rejected renderer log with invalid level:', [level, args]);
      return;
    }
    rendererLogger[level](...args);
  });

  /**
   * Number of objects `game_settings.json` places in System 1.
   * @returns {number} Required object count.
   * @example
   * const required = getRequiredObjectCount(); // 2
   */
  function getRequiredObjectCount() {
    const required = gameSettings.starting_system?.required_objects;
    return Array.isArray(required) ? required.length : 0;
  }

  // IPC: Return the galaxy defaults the new game form starts with.
  ipcMain.handle('get-galaxy-defaults', () => {
    const { systemCount, connectionCount, stellarObjectCount } = getGalaxyTuning(loadInternals());
    return { systemCount, connectionCount, stellarObjectCount };
  });

  // IPC: Create a universe from setup inputs and return preview data.
  ipcMain.on('create-universe', (event, params) => {
    const tuning = getGalaxyTuning(loadInternals());
    const counts = normalizeGalaxyParams(params || {}, tuning, getRequiredObjectCount());
    currentUniverse = createUniverse(
      counts.systemCount,
      counts.connectionCount,
      counts.stellarObjectCount,
      tuning.typeWeights
    );

    const setupWindow = getGameSetupWindow();
    if (setupWindow) {
      setupWindow.webContents.send('universe-created', {
        graph: getUniverseGraph(currentUniverse),
        summary: getUniverseSummary(currentUniverse)
      });
    }
  });

  // IPC: Advance setup flow from universe creation to player creation screen.
  ipcMain.on('proceed-to-player-creation', () => {
    const setupWindow = getGameSetupWindow();
    if (setupWindow) {
      setupWindow.loadURL(`file://${path.join(baseDir, 'app', 'player_creation.html')}`);
    }
  });

  // IPC: Finalize player creation and start a new game session.
  ipcMain.on('create-player', (event, playerData) => {
    if (!playerData.name || !playerData.pronouns || !playerData.description ||
      !playerData.corporation || !playerData.corporation.name || !playerData.corporation.description) {
      event.reply('player-creation-error', { message: getMessageText('errors.player_fields_required', {}, 'All fields are required') });
      return;
    }
    if (!currentUniverse) {
      event.reply('player-creation-error', { message: getMessageText('errors.universe_required', {}, 'Universe must be created first') });
      return;
    }
    const nameCheck = Corporation.checkName(playerData.corporation.name);
    if (!nameCheck.valid) {
      event.reply('player-creation-error', { message: getCompanyNameError(nameCheck) });
      return;
    }

    const newGame = new Game(currentUniverse, gameSettings);
    newGame.initializeGame({
      ...playerData,
      corporation: { ...playerData.corporation, name: nameCheck.name }
    });
    setCurrentGame(newGame);

    const setupWindow = getGameSetupWindow();
    if (setupWindow) {
      setupWindow.close();
    }
    openGameWindow();
  });

  // IPC: Return setup flow from player creation back to universe creation screen.
  ipcMain.on('return-to-universe-creation', () => {
    const setupWindow = getGameSetupWindow();
    if (setupWindow) {
      setupWindow.loadURL(`file://${path.join(baseDir, 'app', 'new_game.html')}`);
    }
  });

  // IPC: Return universe graph data for renderer visualization.
  ipcMain.handle('get-universe-graph', () => {
    if (!currentUniverse) return null;
    return getUniverseGraph(currentUniverse);
  });

  // IPC: Return universe summary data for renderer UI panels.
  ipcMain.handle('get-universe-summary', () => {
    if (!currentUniverse) return null;
    return getUniverseSummary(currentUniverse);
  });

  // IPC: Return current location state and player snapshot for gameplay UI.
  ipcMain.handle('get-location-state', () => {
    const currentGame = getCurrentGame();
    if (!currentGame) return null;
    const locationState = currentGame.getCurrentLocationState();
    return {
      ...locationState,
      playerState: currentGame.getPlayerState()
    };
  });

  // IPC: Return full universe state for active game session.
  ipcMain.handle('get-universe-state', () => {
    const currentGame = getCurrentGame();
    if (!currentGame || !currentGame.getUniverse()) return null;
    return {
      systems: currentGame.getUniverse().systems,
      stellarObjects: currentGame.getUniverse().stellarObjects
    };
  });

  // IPC: Return all player-controlled company management snapshots.
  ipcMain.handle('get-player-companies', () => {
    return getPlayerControlledCorporations().map(corporation => getCompanyManagementState(corporation));
  });

  // IPC: Return one company management snapshot by company name.
  ipcMain.handle('get-company-management-state', (event, { companyName } = {}) => {
    const corporation = findPlayerControlledCorporation(companyName);
    return getCompanyManagementState(corporation);
  });

  // IPC: Update company profile details and synchronize owned object ownership names.
  ipcMain.handle('update-company-profile', (event, payload = {}) => {
    const currentGame = getCurrentGame();
    const corporation = findPlayerControlledCorporation(payload.currentName);
    if (!corporation) {
      return { success: false };
    }

    const previousName = corporation.name;

    // A blank name leaves the name as it is; anything else must pass the company name rules.
    if (typeof payload.name === 'string' && payload.name.trim().length > 0) {
      const otherNames = currentGame.getCorporations()
        .filter(other => other !== corporation)
        .map(other => other.name);
      const nameCheck = Corporation.checkName(payload.name, otherNames);
      if (!nameCheck.valid) {
        return { success: false, reason: nameCheck.reason, message: getCompanyNameError(nameCheck) };
      }
      // TODO(M1.8): use a Corporation accessor for renames when the company IPC cluster moves (#50).
      corporation.name = nameCheck.name;
    }

    if (typeof payload.description === 'string') {
      corporation.description = payload.description.trim();
    }

    if (previousName !== corporation.name) {
      currentGame.getUniverse().stellarObjects.forEach((stellarObject) => {
        if (stellarObject.owner === previousName) {
          stellarObject.setOwner(corporation.name);
        }
      });
    }

    return { success: true, company: getCompanyManagementState(corporation) };
  });

  // IPC: Update a company dividend rate.
  ipcMain.handle('update-company-dividend-rate', (event, payload = {}) => {
    const corporation = findPlayerControlledCorporation(payload.companyName);
    if (!corporation) {
      return { success: false };
    }

    const dividendRate = Number(payload.dividendRate);
    const success = corporation.setDividendRate(dividendRate);
    return { success, company: getCompanyManagementState(corporation) };
  });

  // IPC: Issue additional company shares.
  ipcMain.handle('issue-company-shares', (event, payload = {}) => {
    const corporation = findPlayerControlledCorporation(payload.companyName);
    if (!corporation) {
      return { success: false };
    }

    const shares = Number(payload.shares);
    const success = corporation.issueShares(shares);
    return { success, company: getCompanyManagementState(corporation) };
  });

  // Company money handlers (transfer to company, loans, repayment rates) live in src/ipc/companyHandlers.js.
  registerCompanyHandlers({
    ipcMain,
    getCurrentGame,
    findPlayerControlledCorporation,
    getCompanyManagementState,
    getMessageText
  });

  // Passing time (advance-time) lives in src/ipc/timeHandlers.js.
  registerTimeHandlers({ ipcMain, getCurrentGame, getMessageText });
  registerStockHandlers({ ipcMain, getCurrentGame, getMessageText });

  // IPC: Return map data, including explored systems, for map rendering.
  ipcMain.handle('get-universe-map-data', () => {
    const currentGame = getCurrentGame();
    if (!currentGame || !currentGame.getUniverse()) return null;
    return {
      systems: currentGame.getUniverse().systems,
      stellarObjects: currentGame.getUniverse().stellarObjects,
      exploredSystems: currentGame.getExploredSystems()
    };
  });

  // IPC: Return ship definitions from configured data directory.
  ipcMain.handle('get-ship-data', () => {
    const dataDir = gameSettings.data_directory || 'data/default/en-us';
    const shipsData = JSON.parse(fs.readFileSync(path.join(baseDir, dataDir, 'ships.json'), 'utf-8'));
    return shipsData;
  });

  // IPC: Return game messages data, optionally by nested dot-notation key.
  ipcMain.handle('get-game-messages', (event, messageKey) => {
    return getGameMessages(messageKey);
  });

  // IPC: Return simplified system list for jump planner UI.
  ipcMain.handle('get-all-systems', () => {
    const currentGame = getCurrentGame();
    if (!currentGame) {
      logger.error('[DEBUG get-all-systems] currentGame is not initialized');
      return [];
    }
    const universe = currentGame.getUniverse();
    if (!universe || !universe.systems) {
      logger.error('[get-all-systems] Universe systems are not initialized');
      return [];
    }
    return universe.systems.map(sys => ({ id: sys.id, name: sys.name }));
  });

  // IPC: Calculate shortest jump route and required energy between systems.
  ipcMain.handle('calculate-jump-route', (event, { start, destination }) => {
    logger.debug('[DEBUG calculate-jump-route] start:', start, 'destination:', destination);
    const currentGame = getCurrentGame();
    if (!currentGame) {
      return { success: false, reason: getMessageText('errors.no_active_game', {}, 'No active game') };
    }

    const route = currentGame.getUniverse().findShortestPath(start, destination);
    logger.debug('[DEBUG calculate-jump-route] route result:', route);

    if (!route) {
      return { success: false, reason: getMessageText('navigation.reasons.no_route', {}, 'No route found between systems') };
    }

    const playerState = currentGame.getPlayerState();
    const energyPerJump = playerState.shipEnergy / (playerState.shipMaxEnergy || 1) > 0
      ? currentGame.getPlayer().energyPerJump
      : 0;
    const energyRequired = (route.path.length - 1) * energyPerJump;

    return {
      success: true,
      route: route.path,
      cost: route.cost,
      energyRequired,
      currentEnergy: playerState.shipEnergy
    };
  });

  // IPC: Attempt to jump player ship to another system.
  ipcMain.on('jump-to-system', (event, targetSystemId) => {
    const currentGame = getCurrentGame();
    if (!currentGame) {
      event.reply('jump-result', { success: false, reason: getMessageText('errors.no_active_game', {}, 'No active game') });
      return;
    }

    const systemId = parseInt(targetSystemId, 10);
    const result = currentGame.jumpToSystem(systemId);
    event.reply('jump-result', result);
  });

  // IPC: Attempt to dock at a station in the current system.
  ipcMain.on('dock-at-station', (event, objectId) => {
    const currentGame = getCurrentGame();
    if (!currentGame) {
      event.reply('dock-result', { success: false, reason: getMessageText('errors.no_active_game', {}, 'No active game') });
      return;
    }

    const stationId = parseInt(objectId, 10);
    const result = currentGame.dockAtStation(stationId);
    event.reply('dock-result', result);
  });

  // IPC: Attempt to land on a planetary surface in the current system.
  ipcMain.on('land-on-surface', (event, objectId) => {
    const currentGame = getCurrentGame();
    if (!currentGame) {
      event.reply('land-result', { success: false, reason: getMessageText('errors.no_active_game', {}, 'No active game') });
      return;
    }

    const planetId = parseInt(objectId, 10);
    const result = currentGame.landOnPlanet(planetId);
    event.reply('land-result', result);
  });

  // IPC: Attempt player ship takeoff from current landed location.
  ipcMain.on('take-off', (event) => {
    const currentGame = getCurrentGame();
    if (!currentGame) {
      event.reply('takeoff-result', { success: false, reason: getMessageText('errors.no_active_game', {}, 'No active game') });
      return;
    }
    const result = currentGame.takeOff();
    event.reply('takeoff-result', result);
  });

  // IPC: Return resolved game settings for renderer usage.
  ipcMain.handle('get-game-settings', () => {
    return gameSettings;
  });

  // IPC: Save current game state to user save directory.
  ipcMain.on('save-game', (event) => {
    const currentGame = getCurrentGame();
    if (!currentGame) {
      event.reply('save-game-result', { success: false, reason: getMessageText('errors.no_active_game', {}, 'No active game') });
      return;
    }

    try {
      const saveData = currentGame.getSaveData();
      const savePath = path.join(os.homedir(), 'market_builder', 'saves');

      if (!fs.existsSync(savePath)) {
        fs.mkdirSync(savePath, { recursive: true });
      }

      const saveFilePath = path.join(savePath, `save_${Date.now()}.json`);
      fs.writeFileSync(saveFilePath, JSON.stringify(saveData, null, 2));

      event.reply('save-game-result', { success: true, savePath: saveFilePath });
    } catch (error) {
      logger.error('Error saving game:', error);
      event.reply('save-game-result', { success: false, reason: getMessageText('errors.save_error', {}, 'the game could not be written to disk') });
    }
  });

  // IPC: List available save files from user save directory.
  ipcMain.on('get-save-files', (event) => {
    const savePath = path.join(os.homedir(), 'market_builder', 'saves');
    try {
      if (!fs.existsSync(savePath)) {
        fs.mkdirSync(savePath, { recursive: true });
      }
      const files = fs.readdirSync(savePath)
        .filter(file => file.endsWith('.json'))
        .map(file => path.join(savePath, file));
      event.reply('save-files-list', files);
    } catch (error) {
      logger.error('Error getting save files:', error);
      event.reply('save-files-list', []);
    }
  });

  // IPC: Open native file picker for save-game loading.
  // The dialog is attached to the window that asked for it. Attaching it to the main menu
  // brought the menu to the front when loading from inside a game.
  ipcMain.handle('open-load-game-dialog', async (event) => {
    const { dialog, BrowserWindow } = require('electron');
    const requestingWindow = typeof BrowserWindow?.fromWebContents === 'function' && event?.sender
      ? BrowserWindow.fromWebContents(event.sender)
      : null;
    const savePath = path.join(os.homedir(), 'market_builder', 'saves');

    if (!fs.existsSync(savePath)) {
      fs.mkdirSync(savePath, { recursive: true });
    }

    const result = await dialog.showOpenDialog(requestingWindow || getMainWindow(), {
      defaultPath: savePath,
      filters: [
        { name: 'Save Files', extensions: ['json'] },
        { name: 'All Files', extensions: ['*'] }
      ],
      properties: ['openFile']
    });

    if (!result.canceled && result.filePaths.length > 0) {
      return { success: true, filePath: result.filePaths[0] };
    }

    return { success: false, filePath: null };
  });

  /**
   * Whether an IPC event came from a game window, as opposed to the main menu.
   * A game window refreshes itself on `load-game-result`, so it must not get a
   * second window opened behind it.
   * @param {Object} sender - `event.sender` (Electron WebContents).
   * @returns {boolean} True when the sender is showing `game.html`.
   * @example
   * const fromGameWindow = isGameWindowSender(event.sender);
   */
  function isGameWindowSender(sender) {
    const url = typeof sender?.getURL === 'function' ? sender.getURL() : '';
    return typeof url === 'string' && url.endsWith('/game.html');
  }

  /**
   * Resolve the player-facing reason a load failed.
   * @param {Error} error - The load failure.
   * @returns {string} Localized reason, inserted into `save_load.load_failed`.
   * @example
   * const reason = describeLoadFailure(error);
   */
  function describeLoadFailure(error) {
    const dataDir = gameSettings.data_directory || 'data/default/en-us';
    if (error?.code === 'UNSUPPORTED_SAVE_VERSION') {
      return getLocalizedGameMessage(
        dataDir,
        'save_load.unsupported_version',
        {},
        'This save was made by an older version of the game and cannot be loaded',
        { baseDir, logger }
      );
    }
    return getLocalizedGameMessage(dataDir, 'save_load.load_error', {}, 'Error loading game', { baseDir, logger });
  }

  /**
   * Show a load failure in a native dialog. Used when the load started from the
   * main menu, which has no console to print messages to.
   * @param {string} reason - Localized failure reason.
   * @returns {void}
   * @example
   * showLoadErrorDialog('The save file could not be read');
   */
  function showLoadErrorDialog(reason) {
    try {
      const { dialog } = require('electron');
      const message = getLocalizedGameMessage(
        gameSettings.data_directory || 'data/default/en-us',
        'save_load.load_failed',
        { reason },
        `Failed to load game: ${reason}`,
        { baseDir, logger }
      );
      dialog.showMessageBox(getMainWindow(), { type: 'error', message });
    } catch (dialogError) {
      logger.error('Error showing load failure dialog:', dialogError);
    }
  }

  // IPC: Load a saved game file. Opens a gameplay window only when the request came from
  // the main menu; a game window that loads a save refreshes itself instead.
  ipcMain.on('load-game', (event, saveFilePath) => {
    const fromGameWindow = isGameWindowSender(event.sender);
    try {
      const saveData = JSON.parse(fs.readFileSync(saveFilePath, 'utf-8'));
      const loadedGame = Game.loadGame(saveData);
      if (!loadedGame || typeof loadedGame !== 'object') {
        throw new Error('Loaded save did not produce a valid game');
      }
      setCurrentGame(loadedGame);
      currentUniverse = loadedGame.getUniverse() || null;
      event.reply('load-game-result', { success: true });
      if (!fromGameWindow) {
        openGameWindow();
      }
    } catch (error) {
      logger.error('Error loading game:', error);
      const reason = describeLoadFailure(error);
      event.reply('load-game-error', { reason });
      if (!fromGameWindow) {
        showLoadErrorDialog(reason);
      }
    }
  });

  // IPC: Return all ship definitions for UI menus and calculations.
  ipcMain.handle('get-ships-data', () => {
    const dataDir = gameSettings.data_directory || 'data/default/en-us';
    const shipsData = JSON.parse(fs.readFileSync(path.join(baseDir, dataDir, 'ships.json'), 'utf-8'));
    return shipsData;
  });

  // IPC: Return the goods catalog (made goods' values derived from recipes, D-90) for market UI and trading:
  // the active game's, which follows its internals, or the shipped one before a game exists.
  ipcMain.handle('get-goods-data', () => {
    const currentGame = getCurrentGame();
    if (currentGame) {
      return currentGame.getMarket().getGoodsData();
    }
    return loadGoods(gameSettings.data_directory || 'data/default/en-us');
  });

  // IPC: Return list of buildings available at current location.
  ipcMain.handle('get-buildable-buildings', () => {
    const currentGame = getCurrentGame();
    if (!currentGame) {
      return [];
    }
    return currentGame.getBuildableBuildingsForCurrentObject();
  });

  // IPC: Attempt building construction at current location. Takes a building type, or
  // `{ buildingType, product }` to choose what a production building will make (D-50).
  ipcMain.on('construct-building', (event, request) => {
    const buildingType = typeof request === 'string' ? request : request?.buildingType;
    const product = typeof request === 'string' ? undefined : request?.product;
    const currentGame = getCurrentGame();
    if (!currentGame) {
      event.reply('build-result', {
        success: false,
        reason: getLocalizedGameMessage(
          gameSettings.data_directory || 'data/default/en-us',
          'construction.reasons.no_active_game',
          {},
          'No active game',
          { baseDir, logger }
        )
      });
      return;
    }

    const result = currentGame.buildBuildingAtCurrentObject(buildingType, product);
    event.reply('build-result', result);
  });

  // IPC: Set what a built production building at the current location makes, from the next day (D-50).
  ipcMain.handle('set-building-product', (event, request = {}) => {
    const currentGame = getCurrentGame();
    if (!currentGame) {
      return { success: false, reason: getMessageText('errors.no_active_game', {}, 'No active game') };
    }
    const { buildingId, product } = request || {};
    if (!Number.isInteger(buildingId) || typeof product !== 'string') {
      return {
        success: false,
        reason: getMessageText('construction.reasons.product_not_built', {}, 'There is no such building here to change')
      };
    }
    try {
      return currentGame.setBuildingProductAtCurrentObject(buildingId, product);
    } catch (error) {
      logger.error('Error setting building product:', error);
      return { success: false, reason: getMessageText('construction.product_error', {}, 'Unable to change what it makes') };
    }
  });

  // IPC: Price an order at a stellar object without carrying it out.
  ipcMain.handle('get-trade-quote', (event, quoteData = {}) => {
    const currentGame = getCurrentGame();
    if (!currentGame) {
      return { success: false, message: getMessageText('errors.no_active_game', {}, 'No active game') };
    }

    try {
      const { stellarObjectId, goodName, quantity, side } = quoteData;
      return currentGame.quoteTrade(stellarObjectId, goodName, quantity, side);
    } catch (error) {
      logger.error('Error quoting trade:', error);
      return { success: false, message: getMessageText('errors.quote_failed', {}, 'Unable to price this trade') };
    }
  });

  // IPC: Execute a buy or sell trade at the quoted total. The market prices it server-side.
  ipcMain.handle('trade-goods', (event, tradeData = {}) => {
    const currentGame = getCurrentGame();
    if (!currentGame) {
      return { success: false, message: getMessageText('errors.no_active_game', {}, 'No active game') };
    }

    const { action, goodName, quantity, stellarObjectId } = tradeData;

    if (action === 'buy') {
      return currentGame.buyGood(stellarObjectId, goodName, quantity);
    }

    if (action === 'sell') {
      return currentGame.sellGood(stellarObjectId, goodName, quantity);
    }

    // The company's goods in the hold, sold for the company (M2.2, D-96)
    if (action === 'sell_company') {
      return sellCompanyCargo(currentGame, stellarObjectId, goodName, quantity);
    }

    return { success: false, message: getMessageText('market.invalid_side', {}, 'Invalid trade action') };
  });

  // IPC: Load passengers at current location.
  ipcMain.handle('load-passengers', (event, passengerData) => {
    const currentGame = getCurrentGame();
    if (!currentGame) {
      return { success: false, message: getMessageText('errors.no_active_game', {}, 'No active game') };
    }

    const { stellarObjectId, passengerCount } = passengerData;
    return currentGame.loadPassengers(stellarObjectId, passengerCount);
  });

  // IPC: Unload passengers at current location.
  ipcMain.handle('unload-passengers', (event, passengerData) => {
    const currentGame = getCurrentGame();
    if (!currentGame) {
      return { success: false, message: getMessageText('errors.no_active_game', {}, 'No active game') };
    }

    const { stellarObjectId, passengerCount } = passengerData;
    return currentGame.unloadPassengers(stellarObjectId, passengerCount);
  });
}

module.exports = {
  registerIpcHandlers
};
