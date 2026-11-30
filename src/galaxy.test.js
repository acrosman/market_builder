const { loadContent } = require('./contentCache');
const {
  DEFAULT_GALAXY_TUNING,
  GALAXY_LIMITS,
  getGalaxyTuning,
  maxConnections,
  normalizeGalaxyParams,
  pickWeightedType
} = require('./galaxy');

/**
 * Build a deterministic random source that returns the given values in turn.
 * @param {number[]} values - Values in [0, 1).
 * @returns {Function} Random function.
 * @example
 * const random = sequence([0.1, 0.9]);
 */
function sequence(values) {
  let index = 0;
  return () => values[index++ % values.length];
}

describe('galaxy tuning', () => {
  test('the shipped game_internals.json matches the code defaults and documents every key', () => {
    const internals = loadContent('game_internals', 'data');
    expect(getGalaxyTuning(internals)).toEqual(DEFAULT_GALAXY_TUNING);
    expect(internals.galaxy.comment).toEqual(expect.objectContaining({
      systemCount: expect.any(String),
      connectionCount: expect.any(String),
      stellarObjectCount: expect.any(String),
      typeWeights: expect.any(String)
    }));
  });

  test('the default mix is 50/30/20 planet, station, asteroid (D-33)', () => {
    expect(DEFAULT_GALAXY_TUNING.typeWeights).toEqual({ Planet: 0.5, 'Space Station': 0.3, Asteroid: 0.2 });
  });

  test('every weighted type exists in stellarObjects.json', () => {
    const stellarObjects = loadContent('stellarObjects', 'data/default/en-us');
    Object.keys(DEFAULT_GALAXY_TUNING.typeWeights).forEach(type => {
      expect(stellarObjects[type]).toBeDefined();
    });
  });

  test('falls back to the defaults key by key for missing or invalid values', () => {
    expect(getGalaxyTuning()).toEqual(DEFAULT_GALAXY_TUNING);
    expect(getGalaxyTuning(null)).toEqual(DEFAULT_GALAXY_TUNING);
    expect(getGalaxyTuning({
      galaxy: { systemCount: 1, connectionCount: 2.5, stellarObjectCount: '60', typeWeights: { Planet: -1 } }
    })).toEqual(DEFAULT_GALAXY_TUNING);
    expect(getGalaxyTuning({ galaxy: { typeWeights: { Planet: 0, Asteroid: 0 } } }).typeWeights)
      .toEqual(DEFAULT_GALAXY_TUNING.typeWeights);
    expect(getGalaxyTuning({ galaxy: { typeWeights: [1, 2] } }).typeWeights)
      .toEqual(DEFAULT_GALAXY_TUNING.typeWeights);
  });

  test('keeps valid values', () => {
    const galaxy = { systemCount: 12, connectionCount: 20, stellarObjectCount: 25, typeWeights: { Planet: 1 } };
    expect(getGalaxyTuning({ galaxy })).toEqual(galaxy);
  });
});

describe('maxConnections', () => {
  test('is one connection per pair of systems', () => {
    expect(maxConnections(2)).toBe(1);
    expect(maxConnections(30)).toBe(435);
  });
});

describe('normalizeGalaxyParams', () => {
  test('keeps sensible input as it is', () => {
    expect(normalizeGalaxyParams({ systemCount: 30, connectionCount: 75, stellarObjectCount: 60 }, DEFAULT_GALAXY_TUNING, 2))
      .toEqual({ systemCount: 30, connectionCount: 75, stellarObjectCount: 60 });
  });

  test('accepts numeric strings and rounds down fractions', () => {
    expect(normalizeGalaxyParams({ systemCount: '10', connectionCount: 12.9, stellarObjectCount: '20.5' }))
      .toEqual({ systemCount: 10, connectionCount: 12, stellarObjectCount: 20 });
  });

  test('uses the tuning for missing, blank or non-numeric input', () => {
    const tuning = { ...DEFAULT_GALAXY_TUNING, systemCount: 12, connectionCount: 20, stellarObjectCount: 25 };
    expect(normalizeGalaxyParams({ systemCount: 'lots', connectionCount: '', stellarObjectCount: NaN }, tuning))
      .toEqual({ systemCount: 12, connectionCount: 20, stellarObjectCount: 25 });
    expect(normalizeGalaxyParams(undefined, tuning))
      .toEqual({ systemCount: 12, connectionCount: 20, stellarObjectCount: 25 });
  });

  test('needs at least 2 systems, so the home world can sit outside System 1', () => {
    expect(normalizeGalaxyParams({ systemCount: 1, connectionCount: 1, stellarObjectCount: 5 }).systemCount).toBe(2);
    expect(normalizeGalaxyParams({ systemCount: -4, connectionCount: 1, stellarObjectCount: 5 }).systemCount).toBe(2);
  });

  test('raises connections to join every system, and caps them at one per pair', () => {
    expect(normalizeGalaxyParams({ systemCount: 10, connectionCount: 3, stellarObjectCount: 5 }).connectionCount).toBe(9);
    expect(normalizeGalaxyParams({ systemCount: 5, connectionCount: 5000, stellarObjectCount: 5 }).connectionCount).toBe(10);
  });

  test("needs objects for System 1's required ones plus the home world", () => {
    expect(normalizeGalaxyParams({ systemCount: 5, connectionCount: 5, stellarObjectCount: 1 }, DEFAULT_GALAXY_TUNING, 2)
      .stellarObjectCount).toBe(3);
  });

  test('caps systems and objects at what the form accepts', () => {
    const result = normalizeGalaxyParams({ systemCount: 5000, connectionCount: 5000, stellarObjectCount: 9999 });
    expect(result.systemCount).toBe(GALAXY_LIMITS.systemCount);
    expect(result.stellarObjectCount).toBe(GALAXY_LIMITS.stellarObjectCount);
  });
});

describe('pickWeightedType', () => {
  const types = ['Planet', 'Space Station', 'Asteroid'];
  const weights = { Planet: 0.5, 'Space Station': 0.3, Asteroid: 0.2 };

  test('maps the random roll onto cumulative weights', () => {
    expect(pickWeightedType(types, weights, sequence([0]))).toBe('Planet');
    expect(pickWeightedType(types, weights, sequence([0.49]))).toBe('Planet');
    expect(pickWeightedType(types, weights, sequence([0.5]))).toBe('Space Station');
    expect(pickWeightedType(types, weights, sequence([0.79]))).toBe('Space Station');
    expect(pickWeightedType(types, weights, sequence([0.8]))).toBe('Asteroid');
    expect(pickWeightedType(types, weights, sequence([0.999999]))).toBe('Asteroid');
  });

  test('never picks a type with no weight', () => {
    const random = sequence([0, 0.25, 0.5, 0.75, 0.999]);
    for (let i = 0; i < 5; i++) {
      expect(pickWeightedType(types, { Planet: 1, Asteroid: 1 }, random)).not.toBe('Space Station');
    }
  });

  test('picks evenly when no listed type has weight', () => {
    expect(pickWeightedType(types, {}, sequence([0.1]))).toBe('Planet');
    expect(pickWeightedType(types, { Moon: 1 }, sequence([0.5]))).toBe('Space Station');
    expect(pickWeightedType(types, undefined, sequence([0.9]))).toBe('Asteroid');
  });
});
