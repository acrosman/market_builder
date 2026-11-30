/**
 * Galaxy tuning and new game input, as pure functions: the defaults for a new galaxy, checks that make
 * player-entered counts safe to generate, and the weighted choice of stellar object type. Kept apart from
 * `universe.js` so the main process can use them without loading content files.
 *
 * Tuning is the `galaxy` block of `data/game_internals.json`; see docs/TUNING.md.
 */

/**
 * Galaxy defaults used when `data/game_internals.json` has no valid `galaxy` value. Type weights are keyed by
 * stellar object type ids from stellarObjects.json; classes are chosen evenly within a type.
 * @type {Readonly<{systemCount: number, connectionCount: number, stellarObjectCount: number,
 *   typeWeights: Readonly<Object<string, number>>}>}
 */
const DEFAULT_GALAXY_TUNING = Object.freeze({
  systemCount: 30,
  connectionCount: 75,
  stellarObjectCount: 60,
  typeWeights: Object.freeze({ Planet: 0.5, 'Space Station': 0.3, Asteroid: 0.2 })
});

/** Largest values the new game form accepts. Larger galaxies are slow to generate and draw. */
const GALAXY_LIMITS = Object.freeze({ systemCount: 1000, stellarObjectCount: 1000 });

/**
 * Check a count read from tuning: a whole number of at least `min`.
 * @param {*} value - Candidate value.
 * @param {number} min - Smallest accepted value.
 * @returns {boolean} True when the value is usable.
 * @example
 * isCount(30, 2); // true
 */
function isCount(value, min) {
  return Number.isInteger(value) && value >= min;
}

/**
 * Check a type weight map: an object of finite, non-negative numbers with a positive total.
 * @param {*} weights - Candidate weights keyed by stellar object type.
 * @returns {boolean} True when the weights are usable.
 * @example
 * isTypeWeights({ Planet: 0.5, Asteroid: 0.5 }); // true
 */
function isTypeWeights(weights) {
  if (!weights || typeof weights !== 'object' || Array.isArray(weights)) return false;
  const values = Object.values(weights);
  if (values.some(value => !Number.isFinite(value) || value < 0)) return false;
  return values.reduce((sum, value) => sum + value, 0) > 0;
}

/**
 * Read the galaxy tuning block, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{systemCount: number, connectionCount: number, stellarObjectCount: number,
 *   typeWeights: Object<string, number>}} Galaxy tuning.
 * @example
 * const { systemCount } = getGalaxyTuning(loadInternals());
 */
function getGalaxyTuning(internals = {}) {
  const block = internals?.galaxy || {};
  return {
    systemCount: isCount(block.systemCount, 2) ? block.systemCount : DEFAULT_GALAXY_TUNING.systemCount,
    connectionCount: isCount(block.connectionCount, 1)
      ? block.connectionCount
      : DEFAULT_GALAXY_TUNING.connectionCount,
    stellarObjectCount: isCount(block.stellarObjectCount, 1)
      ? block.stellarObjectCount
      : DEFAULT_GALAXY_TUNING.stellarObjectCount,
    typeWeights: isTypeWeights(block.typeWeights) ? block.typeWeights : DEFAULT_GALAXY_TUNING.typeWeights
  };
}

/**
 * Most connections a galaxy can hold: one between every pair of systems.
 * @param {number} systemCount - Number of systems.
 * @returns {number} Maximum distinct connections.
 * @example
 * maxConnections(30); // 435
 */
function maxConnections(systemCount) {
  return (systemCount * (systemCount - 1)) / 2;
}

/**
 * Turn new game form input into counts `createUniverse()` can always honour. Missing or non-numeric values
 * take the tuning defaults; the rest are rounded down and clamped:
 * - systems: 2 or more, so the home world can sit outside System 1
 * - connections: at least enough to join every system, at most one per pair (more used to loop forever)
 * - objects: enough for System 1's required objects plus the home Farm World
 * @param {Object} [params={}] - `{ systemCount, connectionCount, stellarObjectCount }` from the renderer.
 * @param {Object} [tuning=DEFAULT_GALAXY_TUNING] - Galaxy tuning from `getGalaxyTuning()`.
 * @param {number} [requiredObjectCount=0] - Objects placed in System 1 by `game_settings.json`.
 * @returns {{systemCount: number, connectionCount: number, stellarObjectCount: number}} Safe counts.
 * @example
 * normalizeGalaxyParams({ systemCount: 5, connectionCount: 500, stellarObjectCount: 1 }, tuning, 2);
 * // { systemCount: 5, connectionCount: 10, stellarObjectCount: 3 }
 */
function normalizeGalaxyParams(params = {}, tuning = DEFAULT_GALAXY_TUNING, requiredObjectCount = 0) {
  const toCount = (value, fallback) => {
    if (value === null || value === undefined || value === '') return fallback;
    const number = Number(value);
    return Number.isFinite(number) ? Math.floor(number) : fallback;
  };
  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

  const systemCount = clamp(toCount(params.systemCount, tuning.systemCount), 2, GALAXY_LIMITS.systemCount);
  const connectionCount = clamp(
    toCount(params.connectionCount, tuning.connectionCount),
    systemCount - 1,
    maxConnections(systemCount)
  );
  const minObjects = requiredObjectCount + 1;
  const stellarObjectCount = clamp(
    toCount(params.stellarObjectCount, tuning.stellarObjectCount),
    minObjects,
    Math.max(minObjects, GALAXY_LIMITS.stellarObjectCount)
  );
  return { systemCount, connectionCount, stellarObjectCount };
}

/**
 * Pick a stellar object type at random, weighted by `typeWeights`. Types missing from the weights get 0; if
 * no listed type has weight, every type is equally likely.
 * @param {string[]} types - Type ids available in stellarObjects.json.
 * @param {Object<string, number>} [typeWeights={}] - Relative weight per type id.
 * @param {Function} [random=Math.random] - Source of numbers in [0, 1).
 * @returns {string} The chosen type id.
 * @example
 * pickWeightedType(['Planet', 'Asteroid'], { Planet: 3, Asteroid: 1 }); // 'Planet' three times in four
 */
function pickWeightedType(types, typeWeights = {}, random = Math.random) {
  const weights = types.map(type => {
    const weight = typeWeights[type];
    return Number.isFinite(weight) && weight > 0 ? weight : 0;
  });
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total <= 0) {
    return types[Math.floor(random() * types.length)];
  }
  let roll = random() * total;
  for (let i = 0; i < types.length; i++) {
    roll -= weights[i];
    if (roll < 0) return types[i];
  }
  // Floating-point remainder: fall back to the last type with weight.
  for (let i = types.length - 1; i >= 0; i--) {
    if (weights[i] > 0) return types[i];
  }
  return types[types.length - 1];
}

module.exports = {
  DEFAULT_GALAXY_TUNING,
  GALAXY_LIMITS,
  getGalaxyTuning,
  maxConnections,
  normalizeGalaxyParams,
  pickWeightedType
};
