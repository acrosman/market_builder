/**
 * The rivals in a game: setting them up, and saving and loading them. Kept on `game.rivalry` as
 * `{ rivals, random }`, the way gameMoney.js keeps the money.
 */
const { Corporation } = require('../corporation');
const { RandomSource } = require('../economy/rng');
const { loadContent } = require('../contentCache');
const { applyStartingPackage, getStartTuning } = require('../startingPackage');
const { createLogger } = require('../logger');
const { Rival } = require('./rival');
const { STRATEGIES, DEFAULT_STRATEGY } = require('./strategies');

const logger = createLogger('Rivals');

/**
 * The game's rivals and their random source, empty in a game without them.
 * @param {Object} game - The game.
 * @returns {{rivals: Rival[], random: RandomSource}} The live state.
 * @example
 * getRivalState(game).rivals.length; // 3
 */
function getRivalState(game) {
  if (!game.rivalry) {
    game.rivalry = { rivals: [], random: new RandomSource(0) };
  }
  return game.rivalry;
}

/**
 * Draw a company name nobody has.
 * @param {Object} game - The game.
 * @param {Object} stream - Random stream.
 * @returns {string} A name.
 * @example
 * companyName(game, random.stream('names')); // 'Vega Works'
 */
function companyName(game, stream) {
  const { prefixes, suffixes } = loadContent('corporation_names', game.getDataDirectory());
  const taken = game.getCorporations().map(company => company.name);
  for (let tries = 0; tries < 100; tries++) {
    const name = `${stream.pick(prefixes)} ${stream.pick(suffixes)}`;
    if (Corporation.checkName(name, taken).valid) return name;
  }
  return `${stream.pick(prefixes)} ${taken.length}`;
}

/**
 * Add rival companies to a new game (D-184): each gets a home Farm World and a Farm like the player's, the player's
 * company cash and own credits together, and a ship starting where the player's does. One that finds no home is left out.
 * @param {Object} game - A game being set up, after the player's starting package.
 * @param {number} count - How many.
 * @returns {Rival[]} The rivals made.
 * @example
 * createRivals(game, 3);
 */
function createRivals(game, count) {
  const state = getRivalState(game);
  if (!(count > 0)) return [];
  // Drawn from Math.random, as the galaxy is, so a seeded harness run repeats.
  state.random = new RandomSource(Math.floor(Math.random() * 4294967296));
  const startSystemId = game.getPlayer()?.location ?? 1;
  const cash = getStartTuning(game.getInternals()).companyCash + (game.getSettings().starting_credits || 0);

  for (let i = 0; i < count; i++) {
    const company = new Corporation(companyName(game, state.random.stream('names')), '', false);
    const { homeWorld } = applyStartingPackage(game, company, { cash, explore: false });
    if (!homeWorld) {
      logger.warn(`No home world left for rival ${i + 1} of ${count}`);
      break;
    }
    game.addCorporation(company);
    const strategy = STRATEGIES[DEFAULT_STRATEGY];
    const rival = new Rival(company.name, {
      location: startSystemId,
      strategy: strategy.id,
      traits: strategy.createTraits(state.random.stream('traits'), game.getInternals())
    });
    rival.explore(homeWorld.location);
    state.rivals.push(rival);
  }
  return [...state.rivals];
}

/**
 * The rivals' part of a save.
 * @param {Object} game - The game.
 * @returns {{rivals: Object[], random: Object}} Plain data.
 * @example
 * saveData.rivalry = getRivalSaveData(game);
 */
function getRivalSaveData(game) {
  const { rivals, random } = getRivalState(game);
  return { rivals: rivals.map(rival => rival.toJSON()), random: random.toJSON() };
}

/**
 * Restore the rivals from a save. Saves from before M4.1 have none.
 * @param {Object} game - The game being loaded.
 * @param {Object} [data] - `rivalry` from the save.
 * @returns {void}
 * @example
 * restoreRivals(game, saveData.rivalry);
 */
function restoreRivals(game, data) {
  game.rivalry = {
    rivals: (data?.rivals || []).map(rival => Rival.fromJSON(rival)),
    random: RandomSource.fromJSON(data?.random)
  };
}

module.exports = { getRivalState, createRivals, getRivalSaveData, restoreRivals };
