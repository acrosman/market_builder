/**
 * Galaxy tuning and new game input, as pure functions: the defaults for a new galaxy, checks that make
 * player-entered counts safe to generate, and the exact split of a galaxy's objects by type. Kept apart from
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
 * - objects: enough for System 1's required objects plus a home Farm World for each company
 * @param {Object} [params={}] - `{ systemCount, connectionCount, stellarObjectCount }` from the renderer.
 * @param {Object} [tuning=DEFAULT_GALAXY_TUNING] - Galaxy tuning from `getGalaxyTuning()`.
 * @param {number} [requiredObjectCount=0] - Objects placed in System 1 by `game_settings.json`.
 * @param {number} [homeWorldCount=1] - Farm Worlds needed for companies to start on: the player's and the rivals' (M4.1).
 * @returns {{systemCount: number, connectionCount: number, stellarObjectCount: number}} Safe counts.
 * @example
 * normalizeGalaxyParams({ systemCount: 5, connectionCount: 500, stellarObjectCount: 1 }, tuning, 2);
 * // { systemCount: 5, connectionCount: 10, stellarObjectCount: 3 }
 */
function normalizeGalaxyParams(params = {}, tuning = DEFAULT_GALAXY_TUNING, requiredObjectCount = 0, homeWorldCount = 1) {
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
  const minObjects = requiredObjectCount + homeWorldCount;
  const stellarObjectCount = clamp(
    toCount(params.stellarObjectCount, tuning.stellarObjectCount),
    minObjects,
    Math.max(minObjects, GALAXY_LIMITS.stellarObjectCount)
  );
  return { systemCount, connectionCount, stellarObjectCount };
}

/**
 * Split a whole number across keys in proportion to their weights, by largest remainder: each key gets the
 * whole part of its share, and the units left over go to the largest fractions (ties to the earlier key).
 * The parts always add up to `total`. If no key has a positive weight, the keys share equally.
 * @param {number} total - Whole number to split, 0 or more.
 * @param {Object<string, number>} weights - Weight per key; non-numbers and negatives count as 0.
 * @returns {Object<string, number>} Whole-number part per key.
 * @example
 * allocateByWeight(10, { Planet: 0.5, 'Space Station': 0.3, Asteroid: 0.2 }); // { Planet: 5, 'Space Station': 3, Asteroid: 2 }
 */
function allocateByWeight(total, weights) {
  const keys = Object.keys(weights);
  const usable = keys.map(key => (Number.isFinite(weights[key]) && weights[key] > 0 ? weights[key] : 0));
  const weightSum = usable.reduce((sum, weight) => sum + weight, 0);
  const shares = weightSum > 0
    ? usable.map(weight => (total * weight) / weightSum)
    : keys.map(() => total / Math.max(keys.length, 1));

  const parts = shares.map(share => Math.floor(share));
  let leftover = total - parts.reduce((sum, part) => sum + part, 0);
  const byRemainder = shares
    .map((share, index) => ({ index, remainder: share - Math.floor(share) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of byRemainder) {
    if (leftover <= 0) break;
    parts[index] += 1;
    leftover -= 1;
  }

  return Object.fromEntries(keys.map((key, index) => [key, parts[index]]));
}

/**
 * Shuffle a copy of an array (Fisher-Yates).
 * @param {Array} items - Items to shuffle; not changed.
 * @param {Function} [random=Math.random] - Source of numbers in [0, 1).
 * @returns {Array} The items in random order.
 * @example
 * const order = shuffle(universe.systems);
 */
function shuffle(items, random = Math.random) {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Plan the types of a galaxy's randomly placed objects so the whole galaxy matches `typeWeights` exactly
 * (D-37), not just on average. The galaxy's total is split by weight first; objects already fixed by type
 * (System 1's required objects, the home Farm World) count toward their type's share; the rest of each share
 * is what gets generated, in random order.
 *
 * When the fixed objects exceed a type's share, the remaining slots are split across the other types in
 * proportion to what they still need. Types with no weight are only ever fixed, never generated, unless no
 * listed type has weight, in which case every type is weighted equally.
 * @param {Object} plan - What to plan.
 * @param {string[]} plan.types - Type ids available in stellarObjects.json.
 * @param {Object<string, number>} [plan.typeWeights={}] - Weight per type id.
 * @param {number} plan.slots - Objects to generate.
 * @param {Object<string, number>} [plan.fixedCounts={}] - Objects of each type placed outside the plan.
 * @param {Function} [plan.random=Math.random] - Source of numbers in [0, 1), for the order.
 * @returns {string[]} One type id per slot, shuffled.
 * @example
 * planObjectTypes({ types, typeWeights, slots: 57, fixedCounts: { Planet: 2, 'Space Station': 1 } });
 * // 28 Planet, 17 Space Station and 12 Asteroid, in random order: 30/18/12 across the whole galaxy
 */
function planObjectTypes({ types, typeWeights = {}, slots, fixedCounts = {}, random = Math.random }) {
  if (!(slots > 0) || types.length === 0) return [];

  const listed = Object.fromEntries(types.map(type => [type, typeWeights[type]]));
  const anyWeight = types.some(type => Number.isFinite(listed[type]) && listed[type] > 0);
  const weights = anyWeight ? listed : Object.fromEntries(types.map(type => [type, 1]));

  const fixedTotal = types.reduce((sum, type) => sum + (fixedCounts[type] || 0), 0);
  const quota = allocateByWeight(slots + fixedTotal, weights);
  const need = Object.fromEntries(types.map(type => [type, Math.max(0, quota[type] - (fixedCounts[type] || 0))]));
  const needTotal = types.reduce((sum, type) => sum + need[type], 0);

  // Fixed objects can overfill a type's share, leaving the others needing more than there are slots.
  const counts = needTotal === slots ? need : allocateByWeight(slots, needTotal > 0 ? need : weights);

  return shuffle(types.flatMap(type => Array(counts[type]).fill(type)), random);
}

module.exports = {
  DEFAULT_GALAXY_TUNING,
  GALAXY_LIMITS,
  getGalaxyTuning,
  maxConnections,
  normalizeGalaxyParams,
  allocateByWeight,
  shuffle,
  planObjectTypes
};
