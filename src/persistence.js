const fs = require('fs');
const path = require('path');
const { Game } = require('./game');
const { Player } = require('./player');
const { NPC } = require('./npc');
const { Corporation } = require('./corporation');
const { getRivalSaveData, restoreRivals } = require('./rivals/state');
const { getNews, restoreNews } = require('./news');
const { Universe, System } = require('./universe');
const { StellarObject } = require('./stellarObject');
const { loadContent } = require('./contentCache');
const { getMoneySaveData, restoreGameMoney } = require('./economy/gameMoney');

/**
 * Version of the save-file format.
 *
 * Distinct from `schemaVersion` in `data/game_internals.json`: that versions the
 * shipped tuning file, which is never saved. This versions what `getSaveData()`
 * writes. Bump it when a change makes older saves unreadable, and keep the
 * rejection message in `game_messages.json` (`save_load.unsupported_version`).
 * @type {number}
 */
const SAVE_VERSION = 4; // 3: building instances (M1.5); 4: company stock and company cargo (M2.2)

const DEFAULT_DATA_DIRECTORY = 'data/default/en-us';

/**
 * Thrown when a save predates the current save format.
 * Callers show the player `save_load.unsupported_version` instead of a generic failure.
 */
class UnsupportedSaveError extends Error {
  /**
   * @param {*} foundVersion - The `saveVersion` the file carried, if any.
   * @example
   * throw new UnsupportedSaveError(undefined);
   */
  constructor(foundVersion) {
    super(`Unsupported save version: ${foundVersion ?? 'none'} (expected ${SAVE_VERSION})`);
    this.name = 'UnsupportedSaveError';
    this.code = 'UNSUPPORTED_SAVE_VERSION';
    this.foundVersion = foundVersion;
  }
}

/**
 * Build the plain save data for a game.
 *
 * Every persisted entity serializes itself through its own `toJSON()`, which
 * saves all of its own fields (see `src/serialization.js`), so a field added to a
 * class round-trips without being listed here. Internals are never saved.
 * @param {Game} game - Game to save.
 * @returns {Object} JSON-safe save data.
 * @example
 * const saveData = getSaveData(game);
 */
function getSaveData(game) {
  const universe = game.getUniverse();
  const player = game.getPlayer();

  return {
    saveVersion: SAVE_VERSION,
    universe: {
      systems: universe.systems.map(system => system.toJSON()),
      stellarObjects: universe.stellarObjects.map(obj => obj.toJSON())
    },
    player: player ? player.toJSON() : null,
    corporations: game.getCorporations().map(corporation => corporation.toJSON()),
    npcs: game.getNPCs().map(npc => npc.toJSON()),
    rivalry: getRivalSaveData(game),
    news: getNews(game),
    turn: game.getTurn(),
    ticks: game.getTicks(),
    settings: game.getSettings(),
    exploredSystems: game.getExploredSystems(),
    ...getMoneySaveData(game)
  };
}

/**
 * Save a game to the repository saves/ directory.
 * The interface saves through `windowManager.js` to the user's home directory;
 * this path is kept for tests and tooling.
 * @param {Game} game - Game to save.
 * @param {string} filename - Base filename (without extension).
 * @returns {string} Absolute path to the written save file.
 * @example
 * const savePath = saveGame(game, 'quicksave');
 */
function saveGame(game, filename) {
  const saveDir = path.join(__dirname, '..', 'saves');
  if (!fs.existsSync(saveDir)) fs.mkdirSync(saveDir, { recursive: true });
  const savePath = path.join(saveDir, `${filename}.json`);
  fs.writeFileSync(savePath, JSON.stringify(getSaveData(game), null, 2), 'utf8');
  return savePath;
}

/**
 * Rebuild the universe from save data as real `System` and `StellarObject` instances.
 * Stellar objects are rebuilt from the current class configuration in
 * `stellarObjects.json`, then every saved field is restored over it.
 * @param {Object} universeData - `saveData.universe`.
 * @param {string} dataDirectory - Data directory to read class configuration from.
 * @returns {Universe} Restored universe.
 * @example
 * const universe = restoreUniverse(saveData.universe, 'data/default/en-us');
 */
function restoreUniverse(universeData, dataDirectory) {
  const universe = new Universe();
  universe.systems = (universeData?.systems || []).map(data => System.fromJSON(data));
  universe.stellarObjects = (universeData?.stellarObjects || []).map((data) => {
    const objectDataDirectory = data.dataDir || dataDirectory;
    const typeDetails = loadContent('stellarObjects', objectDataDirectory)[data.type];
    if (!typeDetails) {
      throw new Error(`Save references unknown stellar object type "${data.type}"`);
    }
    return StellarObject.fromJSON(data, typeDetails, objectDataDirectory);
  });
  return universe;
}

/**
 * Load a game from save data or from a save file in the repository saves/ directory.
 * @param {Object|string} saveData - Save data, or a save filename without extension.
 * @returns {Game} Loaded game, with stellar objects re-subscribed to ticks.
 * @throws {UnsupportedSaveError} When the save predates the current save format.
 * @throws {Error} When a named save file does not exist.
 * @example
 * const game = loadGame('quicksave');
 */
function loadGame(saveData) {
  if (typeof saveData === 'string') {
    const savePath = path.join(__dirname, '..', 'saves', `${saveData}.json`);
    if (!fs.existsSync(savePath)) {
      throw new Error(`Save file not found: ${savePath}`);
    }
    saveData = JSON.parse(fs.readFileSync(savePath, 'utf8'));
  }

  if (!saveData || saveData.saveVersion !== SAVE_VERSION) {
    throw new UnsupportedSaveError(saveData?.saveVersion);
  }

  const settings = saveData.settings;
  const dataDirectory = settings?.data_directory || DEFAULT_DATA_DIRECTORY;
  const game = new Game(restoreUniverse(saveData.universe, dataDirectory), settings);

  const corporations = (saveData.corporations || []).map(data => Corporation.fromJSON(data));
  game.setCorporations(corporations);

  if (saveData.player) {
    const player = Player.fromJSON(saveData.player, settings);
    const corporationName = saveData.player.corporationName;
    if (corporationName) {
      player.corporation = game.findCorporation(corporationName);
    }
    game.setPlayer(player);
  }

  game.setNPCs((saveData.npcs || []).map(data => NPC.fromJSON(data)));
  restoreRivals(game, saveData.rivalry);
  restoreNews(game, saveData.news);
  game.setTurn(saveData.turn ?? 0);
  game.setTicks(saveData.ticks ?? 0);
  game.setExploredSystems(saveData.exploredSystems || []);
  game.restoreMoney(restoreGameMoney(saveData));

  // EventBus subscriptions are not saved; re-register them on the new game.
  game.subscribeStellarObjectsToTicks();

  return game;
}

module.exports = {
  SAVE_VERSION,
  UnsupportedSaveError,
  getSaveData,
  saveGame,
  loadGame,
  restoreUniverse
};
