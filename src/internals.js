const { loadContent } = require('./contentCache');

/**
 * Directory holding `game_internals.json`, relative to the repo root.
 *
 * Deliberately outside `data_directory`: `game_settings.json` sits in a
 * language pack (`data/default/en-us/`), while internals are the
 * language-independent tuning values a translated pack must not have to copy
 * (issue #24).
 * @type {string}
 */
const INTERNALS_DIRECTORY = 'data';

/**
 * File name of the internals content file, without extension.
 * @type {string}
 */
const INTERNALS_FILE = 'game_internals';

// TODO(#24): migrate the remaining language-independent keys out of
// data/default/en-us/game_settings.json and into game_internals.json:
// starting_credits, food_per_person, population_growth_divisor, and the
// non-text parts of starting_system. New tuning goes into game_internals.json
// from the start; these older keys stay where they are until a PR moves them
// and their readers together.

/**
 * Load the language-independent game tuning from `data/game_internals.json`.
 *
 * Returns the content cache's shared, deep-frozen object, so treat the result
 * as read-only. Internals ship with the game and are never written to save
 * files: a loaded game picks up the current file, not the values it was saved
 * with.
 * @returns {Object} Parsed internals, or an empty object if the file is missing.
 * @example
 * const internals = loadInternals();
 * const version = internals.schemaVersion;
 */
function loadInternals() {
  return loadContent(INTERNALS_FILE, INTERNALS_DIRECTORY);
}

module.exports = {
  loadInternals,
  INTERNALS_DIRECTORY,
  INTERNALS_FILE
};
