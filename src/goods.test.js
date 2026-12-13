const { deriveGoods, loadGoods } = require('./goods');
const { loadContent, clearContentCache } = require('./contentCache');
const { loadInternals } = require('./internals');
const { createTestRecipeContent } = require('./testFixtures');

const DATA_DIRECTORY = 'data/default/en-us';

describe('goods catalog (M2.1, D-64, D-90)', () => {
  describe('deriveGoods', () => {
    test('raw goods keep their value at stage 0; made goods are markup × (inputs + one run), per unit, rounded up', () => {
      const { goodsData, buildingsData, recipes } = createTestRecipeContent();
      const catalog = deriveGoods(goodsData, recipes, buildingsData, {});

      expect(catalog.wheat).toEqual(expect.objectContaining({ value: 8, stage: 0 }));
      // 1.9 × (4 × 8 + 100 / 15) ÷ 4 = 18.37 → 19
      expect(catalog.flour).toEqual(expect.objectContaining({ value: 19, stage: 1, label: 'Flour' }));
      // 1.9 × (10 × 19 + 20 + 100 / 15) ÷ 10 = 41.17 → 42
      expect(catalog.bread).toEqual(expect.objectContaining({ value: 42, stage: 2 }));
    });

    test('follows the markup and production tuning', () => {
      const { goodsData, buildingsData, recipes } = createTestRecipeContent();
      const catalog = deriveGoods(goodsData, recipes, buildingsData, {
        recipes: { markup: 2 },
        production: { wagePerStaff: 0, energyUnitCost: 0 }
      });
      expect(catalog.flour.value).toBe(16); // 2 × 32 ÷ 4
    });

    test('splits a recipe\'s value evenly across its outputs, per unit', () => {
      const { goodsData, buildingsData, recipes } = createTestRecipeContent();
      goodsData.bran = { label: 'Bran', type: 'intermediate', category: 'food' };
      recipes.flour.outputs = { flour: 4, bran: 2 };
      const catalog = deriveGoods(goodsData, recipes, buildingsData, {
        production: { wagePerStaff: 0, energyUnitCost: 0 }
      });
      // 1.9 × 32 = 60.8: half to 4 flour (7.6 → 8), half to 2 bran (15.2 → 16)
      expect(catalog.flour.value).toBe(8);
      expect(catalog.bran.value).toBe(16);
    });

    test('when two recipes make a good in the same round, the cheaper sets its value', () => {
      const { goodsData, buildingsData, recipes } = createTestRecipeContent();
      recipes.flourFromYeast = { building: 'Factory', category: 'food', inputs: { yeast: 4 }, outputs: { flour: 4 } };
      const catalog = deriveGoods(goodsData, recipes, buildingsData, {});
      expect(catalog.flour.value).toBe(19); // wheat (8) is cheaper than yeast (20)
    });

    test('returns copies: the content passed in is not changed', () => {
      const { goodsData, buildingsData, recipes } = createTestRecipeContent();
      const catalog = deriveGoods(goodsData, recipes, buildingsData, {});
      catalog.wheat.label = 'Changed';
      expect(goodsData.wheat.label).toBe('Wheat');
      expect(goodsData.flour.value).toBeUndefined();
    });

    test('throws, listing every problem, when the recipes are invalid', () => {
      const { goodsData, buildingsData, recipes } = createTestRecipeContent();
      recipes.flour.building = 'Bakery';
      goodsData.flour.value = 15;
      expect(() => deriveGoods(goodsData, recipes, buildingsData, {}))
        .toThrow(/Invalid recipes:\n- recipe flour: unknown building "Bakery"[\s\S]*good flour: made by a recipe/);
    });

    test('throws when a loop means no value can be derived', () => {
      const { goodsData, buildingsData, recipes } = createTestRecipeContent();
      goodsData.dough = { label: 'Dough', type: 'intermediate', category: 'food' };
      recipes.flour.inputs = { wheat: 4, dough: 1 };
      recipes.dough = { building: 'Factory', category: 'food', inputs: { flour: 1 }, outputs: { dough: 1 } };
      expect(() => deriveGoods(goodsData, recipes, buildingsData, {}))
        .toThrow('no value can be derived for flour, bread, dough (a recipe loop?)');
    });
  });

  describe('loadGoods', () => {
    afterEach(() => clearContentCache());

    test('derives the shipped catalog, frozen, with every good valued', () => {
      const catalog = loadGoods(DATA_DIRECTORY, loadInternals());
      expect(Object.keys(catalog).sort()).toEqual(Object.keys(loadContent('goods', DATA_DIRECTORY)).sort());
      expect(catalog.wheat.value).toBe(8);
      expect(catalog.bread.value).toBeGreaterThan(catalog.flour.value);
      expect(Object.isFrozen(catalog.bread)).toBe(true);
    });

    test('caches per internals object, and follows a game\'s own internals', () => {
      const internals = loadInternals();
      expect(loadGoods(DATA_DIRECTORY, internals)).toBe(loadGoods(DATA_DIRECTORY, internals));
      expect(loadGoods(DATA_DIRECTORY)).toBe(loadGoods(DATA_DIRECTORY, internals));

      const dearer = { ...internals, recipes: { markup: 2.5, referenceRating: 5 } };
      const catalog = loadGoods(DATA_DIRECTORY, dearer);
      expect(catalog).not.toBe(loadGoods(DATA_DIRECTORY, internals));
      expect(catalog.flour.value).toBeGreaterThan(loadGoods(DATA_DIRECTORY, internals).flour.value);
    });

    test('a cleared content cache gives a fresh catalog', () => {
      const first = loadGoods(DATA_DIRECTORY);
      clearContentCache();
      expect(loadGoods(DATA_DIRECTORY)).not.toBe(first);
    });
  });
});
