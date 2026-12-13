const {
  DEFAULT_PRODUCTION_TUNING,
  getProductionTuning,
  buildingProducts,
  productionRate,
  isProducer,
  resolveProduct,
  dailyOutput,
  dailyUpkeepCredits,
  dailyUpkeepGoods
} = require('./production');
const { loadInternals } = require('../internals');
const { loadContent } = require('../contentCache');
const { loadGoods } = require('../goods');

const buildingsData = loadContent('buildings', 'data/default/en-us');
const goodsData = loadGoods('data/default/en-us');

describe('production (M1.4, D-50)', () => {
  describe('getProductionTuning', () => {
    test('the shipped file matches the defaults', () => {
      expect(getProductionTuning(loadInternals())).toEqual(DEFAULT_PRODUCTION_TUNING);
    });

    test('falls back key by key for missing or invalid values; wages and energy may be 0', () => {
      expect(getProductionTuning()).toEqual(DEFAULT_PRODUCTION_TUNING);
      expect(getProductionTuning({ production: { unitsPerRatePoint: 0, wagePerStaff: 0, energyUnitCost: -1 } }))
        .toEqual({ unitsPerRatePoint: 6, wagePerStaff: 0, energyUnitCost: 1 });
    });
  });

  test('Farms grow four crops, Ranches raise livestock, Mines and Wells extract; other buildings make nothing', () => {
    expect(buildingProducts(buildingsData.Farm)).toEqual(['wheat', 'yeast', 'cotton', 'wood']);
    expect(buildingProducts(buildingsData.Ranch)).toEqual(['livestock']);
    expect(buildingProducts(buildingsData.Mine)).toEqual(['metalOre', 'silica', 'rareEarths']);
    expect(buildingProducts(buildingsData.Well)).toEqual(['water', 'crudeOil', 'naturalGas']);
    expect(buildingProducts(buildingsData.Factory)).toEqual([]);
    expect(buildingProducts(undefined)).toEqual([]);

    expect(productionRate(buildingsData.Farm)).toBe(10);
    expect(productionRate(buildingsData.Mine)).toBe(5);
    expect(isProducer(buildingsData.Farm)).toBe(true);
    expect(isProducer(buildingsData.Mine)).toBe(true);
    expect(isProducer(buildingsData.Ranch)).toBe(true);
    expect(isProducer(buildingsData.Well)).toBe(true);
    expect(isProducer(buildingsData.Factory)).toBe(false);
    expect(isProducer({ products: ['wheat'], farming: 0 })).toBe(false);
  });

  test('a building makes the product it was set to, or its first product', () => {
    expect(resolveProduct(buildingsData.Farm, 'cotton')).toBe('cotton');
    expect(resolveProduct(buildingsData.Farm)).toBe('wheat');
    expect(resolveProduct(buildingsData.Farm, 'metalOre')).toBe('wheat');
    expect(resolveProduct(buildingsData.Factory, 'bread')).toBeNull();
  });

  describe('dailyOutput', () => {
    const internals = loadInternals();

    test('is rate × rating ÷ 10 × unitsPerRatePoint', () => {
      const farmWorld = { productivityModifiers: { food: 10, metal: 3 } };
      expect(dailyOutput(farmWorld, buildingsData.Farm, 'wheat', goodsData, internals)).toBe(60);
      expect(dailyOutput(farmWorld, buildingsData.Mine, 'metalOre', goodsData, internals)).toBeCloseTo(9);
      expect(dailyOutput({ productivityModifiers: { food: 7 } }, buildingsData.Farm, 'cotton', goodsData, internals))
        .toBeCloseTo(42);
    });

    test('is 0 without a rating in the product\'s category, or for an unknown good', () => {
      expect(dailyOutput({ productivityModifiers: {} }, buildingsData.Farm, 'wheat', goodsData, internals)).toBe(0);
      expect(dailyOutput({ productivityModifiers: { food: 10 } }, buildingsData.Farm, 'gold', goodsData, internals)).toBe(0);
    });
  });

  test('upkeep is wages plus energy in whole credits, and the goods each building uses', () => {
    const internals = loadInternals();
    expect(dailyUpkeepCredits(buildingsData.Farm, internals)).toBe(35);
    expect(dailyUpkeepCredits(buildingsData.Mine, internals)).toBe(55);
    expect(dailyUpkeepCredits({}, internals)).toBe(0);
    expect(dailyUpkeepGoods(buildingsData.Farm)).toEqual({ chemicals: 0.5 });
    // Mines use chemicals since M1.7: bread is a finished good people consume (D-59).
    expect(dailyUpkeepGoods(buildingsData.Mine)).toEqual({ chemicals: 2 });
    expect(dailyUpkeepGoods({ operationCosts: { goods: { chemicals: 0, bread: -2 } } })).toEqual({});
  });
});
