const {
  DEFAULT_RECIPE_TUNING,
  getRecipeTuning,
  loadRecipes,
  recipeRating,
  runsPerDay,
  processingCostPerRun,
  validateRecipes,
  recipeStage
} = require('./recipes');
const { loadInternals } = require('./internals');
const { createTestRecipeContent } = require('./testFixtures');

const FARM_WORLD = { productivityModifiers: { metal: 3, food: 10, chemicals: 2, energy: 7 } };

describe('recipes (M2.1, D-64, D-91, D-92)', () => {
  describe('getRecipeTuning', () => {
    test('the shipped file matches the defaults', () => {
      const shipped = loadInternals().recipes;
      expect({ markup: shipped.markup, referenceRating: shipped.referenceRating }).toEqual({ ...DEFAULT_RECIPE_TUNING });
    });

    test('falls back key by key on missing or invalid values', () => {
      expect(getRecipeTuning()).toEqual({ ...DEFAULT_RECIPE_TUNING });
      expect(getRecipeTuning({ recipes: { markup: 1, referenceRating: 0 } })).toEqual({ ...DEFAULT_RECIPE_TUNING });
      expect(getRecipeTuning({ recipes: { markup: 'x', referenceRating: 11 } })).toEqual({ ...DEFAULT_RECIPE_TUNING });
      expect(getRecipeTuning({ recipes: { markup: 2.2, referenceRating: 7 } })).toEqual({ markup: 2.2, referenceRating: 7 });
    });
  });

  describe('loadRecipes', () => {
    test('loads the shipped recipes, frozen', () => {
      const recipes = loadRecipes('data/default/en-us');
      expect(recipes.flour).toEqual(expect.objectContaining({ building: 'Factory', inputs: { wheat: 4 } }));
      expect(Object.isFrozen(recipes.flour)).toBe(true);
    });
  });

  describe('recipeRating', () => {
    test('a rated category uses the world rating in it', () => {
      expect(recipeRating(FARM_WORLD, { category: 'food' })).toBe(10);
      expect(recipeRating(FARM_WORLD, { category: 'metal' })).toBe(3);
    });

    test('general recipes use the average of the four ratings (D-92)', () => {
      expect(recipeRating(FARM_WORLD, { category: 'general' })).toBe(5.5);
    });

    test('a missing or negative rating counts as 0', () => {
      expect(recipeRating({}, { category: 'food' })).toBe(0);
      expect(recipeRating({ productivityModifiers: { food: -3 } }, { category: 'food' })).toBe(0);
      expect(recipeRating({ productivityModifiers: { food: 8 } }, { category: 'general' })).toBe(2);
      expect(recipeRating(undefined, undefined)).toBe(0);
    });
  });

  describe('runsPerDay and processingCostPerRun (D-91)', () => {
    const { buildingsData } = createTestRecipeContent();

    test('runs a day are manufactorUnits × rating ÷ 10 × unitsPerRatePoint', () => {
      expect(runsPerDay(buildingsData.Factory, 5, {})).toBe(15);
      expect(runsPerDay(buildingsData.Factory, 10, {})).toBe(30);
      expect(runsPerDay(buildingsData.Factory, 5, { production: { unitsPerRatePoint: 4 } })).toBe(10);
    });

    test('ratings are clamped to 0-10 and buildings without manufactorUnits make no runs', () => {
      expect(runsPerDay(buildingsData.Factory, 14, {})).toBe(30);
      expect(runsPerDay(buildingsData.Factory, -2, {})).toBe(0);
      expect(runsPerDay(buildingsData.Farm, 5, {})).toBe(0);
    });

    test('a run costs the daily wages and energy over the runs at the reference rating', () => {
      // 5 staff × 0.05 + 100 energy × 1 = 100.25, rounded to 100, over 15 runs.
      expect(processingCostPerRun(buildingsData.Factory, {})).toBeCloseTo(100 / 15, 10);
      expect(processingCostPerRun(buildingsData.Factory, { recipes: { referenceRating: 10 } })).toBeCloseTo(100 / 30, 10);
    });

    test('a building that makes no runs has an infinite run cost', () => {
      expect(processingCostPerRun(buildingsData.Farm, {})).toBe(Infinity);
    });
  });

  describe('validateRecipes', () => {
    test('valid content has no problems', () => {
      const { goodsData, buildingsData, recipes } = createTestRecipeContent();
      expect(validateRecipes(recipes, goodsData, buildingsData)).toEqual([]);
    });

    test('recipes must be an object keyed by id', () => {
      const { goodsData, buildingsData } = createTestRecipeContent();
      expect(validateRecipes([], goodsData, buildingsData)).toEqual(['recipes must be an object keyed by recipe id']);
      expect(validateRecipes(null, goodsData, buildingsData)).toHaveLength(1);
    });

    test.each([
      ['an unknown building', recipe => { recipe.building = 'Bakery'; }, 'unknown building "Bakery"'],
      ['a building without manufactorUnits', recipe => { recipe.building = 'Farm'; }, 'has no manufactorUnits'],
      ['an unknown category', recipe => { recipe.category = 'magic'; }, 'category "magic"'],
      ['no inputs', recipe => { recipe.inputs = {}; }, 'inputs must name at least one good'],
      ['a zero quantity', recipe => { recipe.outputs = { flour: 0 }; }, 'outputs must name at least one good'],
      ['an unknown good', recipe => { recipe.inputs = { rye: 2 }; }, 'unknown good "rye" in inputs'],
      ['a raw output', recipe => { recipe.outputs = { flour: 4, yeast: 1 }; }, 'makes raw good yeast']
    ])('reports %s', (_label, breakRecipe, expected) => {
      const { goodsData, buildingsData, recipes } = createTestRecipeContent();
      breakRecipe(recipes.flour);
      expect(validateRecipes(recipes, goodsData, buildingsData).join('\n')).toContain(expected);
    });

    test('reports a recipe building with upkeep goods, which would make values circular', () => {
      const { goodsData, buildingsData, recipes } = createTestRecipeContent();
      buildingsData.Factory.operationCosts.goods = { bread: 1 };
      expect(validateRecipes(recipes, goodsData, buildingsData).join('\n')).toContain('uses upkeep goods');
    });

    test('reports a made good that still has a stored value, and a good with neither', () => {
      const { goodsData, buildingsData, recipes } = createTestRecipeContent();
      goodsData.flour.value = 15;
      delete goodsData.wheat.value;
      const problems = validateRecipes(recipes, goodsData, buildingsData).join('\n');
      expect(problems).toContain('good flour: made by a recipe');
      expect(problems).toContain('good wheat: no recipe makes it');
    });

    test('reports a raw good with no producer, a raw good nothing uses, and a made good with no recipe', () => {
      const { goodsData, buildingsData, recipes } = createTestRecipeContent();
      buildingsData.Farm.products = ['wheat'];
      goodsData.cotton = { value: 12, type: 'raw', category: 'food' };
      delete recipes.bread;
      const problems = validateRecipes(recipes, goodsData, buildingsData).join('\n');
      expect(problems).toContain('good yeast: raw, but no building lists it in products');
      expect(problems).toContain('good cotton: raw, but no recipe uses it');
      expect(problems).toContain('good bread: finished, but no recipe makes it');
    });

    test('military goods may wait for a recipe if they have a value (smallFighters until P6)', () => {
      const { goodsData, buildingsData, recipes } = createTestRecipeContent();
      goodsData.smallFighters = { value: 35000, type: 'finished', category: 'military' };
      expect(validateRecipes(recipes, goodsData, buildingsData)).toEqual([]);
    });
  });

  describe('recipeStage', () => {
    test('is one more than the highest input stage', () => {
      const { recipes } = createTestRecipeContent();
      const catalog = { wheat: { stage: 0 }, yeast: { stage: 0 }, flour: { stage: 1 } };
      expect(recipeStage(recipes.flour, catalog)).toBe(1);
      expect(recipeStage(recipes.bread, catalog)).toBe(2);
      expect(recipeStage({}, catalog)).toBe(1);
    });
  });
});
