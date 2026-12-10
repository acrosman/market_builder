const { DEFAULT_DEMAND_TUNING, getDemandTuning, dailyDemand, dailyBasket } = require('./demand');
const { loadInternals } = require('../internals');

/**
 * A world with a population, enough for demand.
 * @param {number} current - Population.
 * @returns {Object} World stand-in.
 */
function worldOf(current) {
  return { population: { current } };
}

describe('demand (M1.4, D-51)', () => {
  describe('getDemandTuning', () => {
    test('the shipped file matches the defaults', () => {
      expect(getDemandTuning(loadInternals())).toEqual(DEFAULT_DEMAND_TUNING);
    });

    test('falls back key by key and drops basket entries that are not positive numbers', () => {
      expect(getDemandTuning()).toEqual(DEFAULT_DEMAND_TUNING);
      expect(getDemandTuning({ demand: { basket: { wheat: 4, water: 0, yeast: -1, cotton: 'lots' }, idealStockDays: 0 } }))
        .toEqual({ basket: { wheat: 4 }, idealStockDays: DEFAULT_DEMAND_TUNING.idealStockDays });
    });
  });

  describe('dailyDemand', () => {
    test('is the basket amount times the log-scale demand of the population', () => {
      // 10^10.5 people: scale 6.5, so 65 wheat and 32.5 water.
      const world = worldOf(10 ** 10.5);
      expect(dailyDemand(world, 'wheat', loadInternals())).toBeCloseTo(65);
      expect(dailyDemand(world, 'water', loadInternals())).toBeCloseTo(32.5);
    });

    test('is 0 for goods outside the basket and for small or missing populations', () => {
      expect(dailyDemand(worldOf(1e10), 'bread', loadInternals())).toBe(0);
      expect(dailyDemand(worldOf(10000), 'wheat', loadInternals())).toBe(0);
      expect(dailyDemand({}, 'wheat', loadInternals())).toBe(0);
    });
  });

  describe('dailyBasket', () => {
    test('rounds to whole units and leaves out goods wanted not at all', () => {
      expect(dailyBasket(worldOf(10 ** 10.5), loadInternals())).toEqual({ wheat: 65, water: 33 });
      // Scale 0.04: 0.4 wheat rounds to nothing, and so does 0.2 water.
      expect(dailyBasket(worldOf(11000), loadInternals())).toEqual({});
    });
  });
});
