const { loadContent } = require('./contentCache');
const {
  DEFAULT_GALAXY_TUNING,
  GALAXY_LIMITS,
  getGalaxyTuning,
  maxConnections,
  normalizeGalaxyParams,
  allocateByWeight,
  shuffle,
  planObjectTypes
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

describe('allocateByWeight', () => {
  test('splits a total exactly by weight', () => {
    expect(allocateByWeight(60, { Planet: 0.5, 'Space Station': 0.3, Asteroid: 0.2 }))
      .toEqual({ Planet: 30, 'Space Station': 18, Asteroid: 12 });
  });

  test('gives leftover units to the largest remainders, ties to the earlier key', () => {
    // 7 x 0.5/0.3/0.2 = 3.5/2.1/1.4: wholes 3/2/1, the one left over goes to Planet (0.5)
    expect(allocateByWeight(7, { Planet: 0.5, 'Space Station': 0.3, Asteroid: 0.2 }))
      .toEqual({ Planet: 4, 'Space Station': 2, Asteroid: 1 });
    expect(allocateByWeight(1, { a: 1, b: 1 })).toEqual({ a: 1, b: 0 });
  });

  test('always adds up to the total, and splits equally when nothing has weight', () => {
    for (const total of [0, 1, 13, 57, 998]) {
      const parts = allocateByWeight(total, { a: 0.37, b: 0.41, c: 0.22 });
      expect(Object.values(parts).reduce((sum, part) => sum + part, 0)).toBe(total);
    }
    expect(allocateByWeight(6, { a: 0, b: -1, c: 'x' })).toEqual({ a: 2, b: 2, c: 2 });
  });
});

describe('shuffle', () => {
  test('returns the same items in a new array, leaving the input alone', () => {
    const items = [1, 2, 3, 4, 5];
    const shuffled = shuffle(items, sequence([0.9, 0.1, 0.5, 0.3]));
    expect(shuffled).not.toBe(items);
    expect(items).toEqual([1, 2, 3, 4, 5]);
    expect([...shuffled].sort()).toEqual(items);
  });
});

describe('planObjectTypes', () => {
  const types = ['Planet', 'Space Station', 'Asteroid'];
  const typeWeights = { Planet: 0.5, 'Space Station': 0.3, Asteroid: 0.2 };

  /**
   * Count how many of each type a plan holds.
   * @param {string[]} plan - Planned types.
   * @returns {Object<string, number>} Count per type.
   * @example
   * countTypes(['Planet', 'Planet']); // { Planet: 2 }
   */
  function countTypes(plan) {
    return plan.reduce((counts, type) => ({ ...counts, [type]: (counts[type] || 0) + 1 }), {});
  }

  test('makes the default galaxy exactly 30/18/12, counting System 1 and the Farm World (D-37)', () => {
    const fixedCounts = { Planet: 2, 'Space Station': 1 };
    for (let i = 0; i < 20; i++) {
      const plan = planObjectTypes({ types, typeWeights, slots: 57, fixedCounts });
      expect(plan).toHaveLength(57);
      expect(countTypes(plan)).toEqual({ Planet: 28, 'Space Station': 17, Asteroid: 12 });
    }
  });

  test('shuffles the order', () => {
    const plan = planObjectTypes({ types, typeWeights, slots: 10, random: sequence([0]) });
    expect(plan).toHaveLength(10);
    expect(plan).not.toEqual([...plan].sort());
  });

  test('when fixed objects overfill a type, splits the slots across what the others still need', () => {
    // Total 6: quota Planet 3, Station 2, Asteroid 1. Five fixed planets leave Station 2 and Asteroid 1
    // needed but only one slot, which goes to the station.
    expect(planObjectTypes({ types, typeWeights, slots: 1, fixedCounts: { Planet: 5 } })).toEqual(['Space Station']);
  });

  test('never generates a type with no weight, unless no type has weight', () => {
    const plan = planObjectTypes({ types, typeWeights: { Planet: 1, Asteroid: 1 }, slots: 20 });
    expect(plan).not.toContain('Space Station');
    expect(countTypes(planObjectTypes({ types, typeWeights: {}, slots: 9 })))
      .toEqual({ Planet: 3, 'Space Station': 3, Asteroid: 3 });
  });

  test('plans nothing for no slots or no types', () => {
    expect(planObjectTypes({ types, typeWeights, slots: 0 })).toEqual([]);
    expect(planObjectTypes({ types, typeWeights, slots: -3 })).toEqual([]);
    expect(planObjectTypes({ types: [], typeWeights, slots: 5 })).toEqual([]);
  });
});
