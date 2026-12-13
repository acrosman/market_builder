/**
 * Recipes: what a building turns into what (D-59, D-64, D-91, D-92).
 *
 * `recipes.json` is keyed by recipe id; each recipe names the `building` that runs it, the `category` whose
 * world rating sets its capacity (`general` uses the world's average rating), and the `inputs` one run uses
 * and the `outputs` it makes, by good id. A recipe may make several goods (livestock → leather + meat).
 * This module loads and validates recipes and holds the capacity rules factories run on (M2.3). The values
 * of made goods are derived from recipes in `src/goods.js`.
 * Pure functions apart from `loadRecipes()`, which reads through the content cache.
 */

const { loadContent, DEFAULT_DATA_DIRECTORY } = require('./contentCache');
const { getProductionTuning, buildingProducts, dailyUpkeepCredits } = require('./economy/production');

/** Used when `game_internals.json` has no `recipes` block. Keep in step with that file. */
const DEFAULT_RECIPE_TUNING = Object.freeze({
  markup: 1.9,
  referenceRating: 5
});

/** The categories worlds rate (stellarObjects.json `productivityModifiers`). */
const RATED_CATEGORIES = Object.freeze(['metal', 'food', 'chemicals', 'energy']);

/** Recipe categories: a rated category, or `general` for the world's average rating (D-92). */
const RECIPE_CATEGORIES = Object.freeze([...RATED_CATEGORIES, 'general']);

/** Goods of these categories may exist without a recipe until their phase (smallFighters, P6). */
const CATEGORIES_WITHOUT_RECIPES = Object.freeze(['military']);

/** Highest world productivity rating. */
const MAX_RATING = 10;

/**
 * Read the recipes tuning block, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{markup: number, referenceRating: number}} Recipe tuning.
 * @example
 * const { markup } = getRecipeTuning(game.getInternals()); // 1.9
 */
function getRecipeTuning(internals = {}) {
  const block = internals?.recipes || {};
  return {
    // At or below 1 a made good would be worth no more than what goes into it.
    markup: Number.isFinite(block.markup) && block.markup > 1 ? block.markup : DEFAULT_RECIPE_TUNING.markup,
    // At 0 a Factory makes nothing, so a run's processing cost would be infinite.
    referenceRating: Number.isFinite(block.referenceRating) && block.referenceRating > 0
      && block.referenceRating <= MAX_RATING
      ? block.referenceRating
      : DEFAULT_RECIPE_TUNING.referenceRating
  };
}

/**
 * Parsed recipes.json (cached, deep-frozen).
 * @param {string} [dataDirectory] - Data directory holding recipes.json.
 * @returns {Object<string, Object>} Recipes by id.
 * @example
 * const recipes = loadRecipes(game.getDataDirectory());
 * recipes.flour.inputs; // { wheat: 4 }
 */
function loadRecipes(dataDirectory = DEFAULT_DATA_DIRECTORY) {
  return loadContent('recipes', dataDirectory);
}

/**
 * The rating a world runs a recipe at: its rating in the recipe's category, or for `general` recipes the
 * average of the rated categories (D-92).
 * @param {Object} world - Stellar object with `productivityModifiers`.
 * @param {Object} recipe - Recipe with `category`.
 * @returns {number} Rating, 0-10.
 * @example
 * recipeRating({ productivityModifiers: { metal: 3, food: 10, chemicals: 2, energy: 7 } }, { category: 'general' }); // 5.5
 */
function recipeRating(world, recipe) {
  const ratings = world?.productivityModifiers || {};
  const ratingOf = category => Math.max(0, Number(ratings[category]) || 0);
  if (recipe?.category === 'general') {
    return RATED_CATEGORIES.reduce((sum, category) => sum + ratingOf(category), 0) / RATED_CATEGORIES.length;
  }
  return ratingOf(recipe?.category);
}

/**
 * Runs a building makes of its recipe in a day at a rating (D-91): manufactorUnits × rating ÷ 10 ×
 * production.unitsPerRatePoint. May be fractional; factories carry the fraction (M2.3).
 * @param {Object} buildingData - Building definition with `manufactorUnits`.
 * @param {number} rating - World rating for the recipe, 0-10.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Runs a day, 0 or more.
 * @example
 * runsPerDay(buildingsData.Factory, 5, internals); // 15
 */
function runsPerDay(buildingData, rating, internals = {}) {
  const units = Math.max(0, Number(buildingData?.manufactorUnits) || 0);
  const safeRating = Math.min(MAX_RATING, Math.max(0, Number(rating) || 0));
  return units * (safeRating / MAX_RATING) * getProductionTuning(internals).unitsPerRatePoint;
}

/**
 * What one run costs its building in wages and energy, spread over its runs a day at the reference rating.
 * @param {Object} buildingData - Building definition with `manufactorUnits` and `operationCosts`.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Credits per run (unrounded), or Infinity for a building that makes no runs.
 * @example
 * processingCostPerRun(buildingsData.Factory, internals); // 6.67 (100 a day ÷ 15 runs)
 */
function processingCostPerRun(buildingData, internals = {}) {
  const runs = runsPerDay(buildingData, getRecipeTuning(internals).referenceRating, internals);
  if (runs <= 0) return Infinity;
  return dailyUpkeepCredits(buildingData, internals) / runs;
}

/**
 * Whether a recipe quantity map is non-empty and every quantity is a positive number.
 * @param {*} quantities - `inputs` or `outputs` of a recipe.
 * @returns {boolean} True when well formed.
 * @example
 * isQuantityMap({ wheat: 4 }); // true
 */
function isQuantityMap(quantities) {
  if (!quantities || typeof quantities !== 'object' || Array.isArray(quantities)) return false;
  const entries = Object.values(quantities);
  return entries.length > 0 && entries.every(quantity => Number.isFinite(quantity) && quantity > 0);
}

/**
 * Problems with one recipe on its own: building, category, and the goods it names.
 * @param {string} id - Recipe id.
 * @param {Object} recipe - Recipe definition.
 * @param {Object} goodsData - goods.json.
 * @param {Object} buildingsData - buildings.json.
 * @returns {string[]} Problems found (developer-facing text).
 * @example
 * recipeProblems('flour', recipes.flour, goodsData, buildingsData); // []
 */
function recipeProblems(id, recipe, goodsData, buildingsData) {
  const problems = [];
  const building = buildingsData?.[recipe?.building];
  if (!building) {
    problems.push(`recipe ${id}: unknown building "${recipe?.building}"`);
  } else {
    if (!(Number(building.manufactorUnits) > 0)) {
      problems.push(`recipe ${id}: building ${recipe.building} has no manufactorUnits`);
    }
    // Upkeep goods would make a run's cost depend on the values being derived.
    if (Object.keys(building.operationCosts?.goods || {}).length > 0) {
      problems.push(`recipe ${id}: building ${recipe.building} uses upkeep goods, which recipe buildings may not`);
    }
  }
  if (!RECIPE_CATEGORIES.includes(recipe?.category)) {
    problems.push(`recipe ${id}: category "${recipe?.category}" is not one of ${RECIPE_CATEGORIES.join(', ')}`);
  }
  for (const side of ['inputs', 'outputs']) {
    if (!isQuantityMap(recipe?.[side])) {
      problems.push(`recipe ${id}: ${side} must name at least one good with a positive quantity`);
      continue;
    }
    for (const goodName of Object.keys(recipe[side])) {
      if (!goodsData?.[goodName]) {
        problems.push(`recipe ${id}: unknown good "${goodName}" in ${side}`);
      } else if (side === 'outputs' && goodsData[goodName].type === 'raw') {
        problems.push(`recipe ${id}: makes raw good ${goodName}; raw goods come from extraction buildings`);
      }
    }
  }
  return problems;
}

/**
 * Check recipes against goods and buildings. Every recipe is well formed; every made good has a recipe and
 * no stored value; every good without a recipe has a value; every raw good has a producer and is used by a
 * recipe. Loops are found when values are derived (`src/goods.js`).
 * @param {Object} recipes - recipes.json.
 * @param {Object} goodsData - goods.json.
 * @param {Object} buildingsData - buildings.json.
 * @returns {string[]} Problems found, empty when the content is valid (developer-facing text).
 * @example
 * validateRecipes(loadRecipes(dir), goodsData, buildingsData); // []
 */
function validateRecipes(recipes, goodsData, buildingsData) {
  if (!recipes || typeof recipes !== 'object' || Array.isArray(recipes)) {
    return ['recipes must be an object keyed by recipe id'];
  }
  const problems = [];
  const made = new Set();
  const used = new Set();
  for (const [id, recipe] of Object.entries(recipes)) {
    problems.push(...recipeProblems(id, recipe, goodsData, buildingsData));
    Object.keys(recipe?.outputs || {}).forEach(goodName => made.add(goodName));
    Object.keys(recipe?.inputs || {}).forEach(goodName => used.add(goodName));
  }

  const produced = new Set(Object.values(buildingsData || {}).flatMap(building => buildingProducts(building)));
  for (const [goodName, good] of Object.entries(goodsData || {})) {
    const hasValue = Number.isFinite(good.value) && good.value > 0;
    if (made.has(goodName)) {
      if (good.value !== undefined) {
        problems.push(`good ${goodName}: made by a recipe, so its value is derived; remove "value" from goods.json`);
      }
    } else if (!hasValue) {
      problems.push(`good ${goodName}: no recipe makes it, so goods.json must give it a positive value`);
    }
    if (good.type === 'raw') {
      if (!produced.has(goodName)) problems.push(`good ${goodName}: raw, but no building lists it in products`);
      if (!used.has(goodName)) problems.push(`good ${goodName}: raw, but no recipe uses it`);
    } else if (!made.has(goodName) && !CATEGORIES_WITHOUT_RECIPES.includes(good.category)) {
      problems.push(`good ${goodName}: ${good.type}, but no recipe makes it`);
    }
  }
  return problems;
}

/**
 * A recipe's stage: one more than the highest stage among its inputs (raw goods are stage 0).
 * @param {Object} recipe - Recipe with `inputs`.
 * @param {Object} goodsCatalog - Goods with `stage`, from `loadGoods()` in src/goods.js.
 * @returns {number} Stage, 1 or more.
 * @example
 * recipeStage(recipes.bread, goods); // 2 (flour is stage 1)
 */
function recipeStage(recipe, goodsCatalog) {
  const inputStages = Object.keys(recipe?.inputs || {}).map(goodName => goodsCatalog?.[goodName]?.stage || 0);
  return 1 + Math.max(0, ...inputStages);
}

module.exports = {
  DEFAULT_RECIPE_TUNING,
  RATED_CATEGORIES,
  RECIPE_CATEGORIES,
  getRecipeTuning,
  loadRecipes,
  recipeRating,
  runsPerDay,
  processingCostPerRun,
  validateRecipes,
  recipeStage
};
