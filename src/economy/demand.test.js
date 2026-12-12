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

describe('demand (M1.4; finished goods since M1.7, D-59, D-77)', () => {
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
      // 10^10.5 people: scale 6.5, so 13 bread and 3.25 clothing.
      const world = worldOf(10 ** 10.5);
      expect(dailyDemand(world, 'bread', loadInternals())).toBeCloseTo(13);
      expect(dailyDemand(world, 'clothing', loadInternals())).toBeCloseTo(3.25);
    });

    test('populations consume finished goods only: raw goods have no demand (D-59)', () => {
      const world = worldOf(10 ** 10.5);
      for (const raw of ['wheat', 'water', 'cotton', 'metalOre']) {
        expect(dailyDemand(world, raw, loadInternals())).toBe(0);
      }
    });

    test('is 0 for goods outside the basket and for small or missing populations', () => {
      expect(dailyDemand(worldOf(1e10), 'furniture', loadInternals())).toBe(0);
      expect(dailyDemand(worldOf(10000), 'bread', loadInternals())).toBe(0);
      expect(dailyDemand({}, 'bread', loadInternals())).toBe(0);
    });
  });

  describe('dailyBasket', () => {
    test('rounds to whole units and leaves out goods wanted not at all', () => {
      expect(dailyBasket(worldOf(10 ** 10.5), loadInternals())).toEqual({ bread: 13, clothing: 3 });
      // Scale 0.04: 0.08 bread rounds to nothing, and so does 0.02 clothing.
      expect(dailyBasket(worldOf(11000), loadInternals())).toEqual({});
    });
  });
});
