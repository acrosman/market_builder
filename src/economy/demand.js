/**
 * What populations consume each day: a basket of finished goods in three tiers (M2.4, D-59, D-116). Raw goods are
 * never in it: planets feed themselves, and raw goods only feed manufacturing chains.
 *
 * A world's daily demand for a good is its amount per demand-scale point × `demandScale(population)` (the same log
 * scale that sizes its healthy wallet) × its tier's factor there: the world class's weight for the tier
 * (`classWeights`) × how far its wallet health (balance ÷ healthy wallet) has phased the tier in (`walletPhase`).
 * The basic tier is always bought; comfort phases in as a wallet goes from half healthy to healthy, premium above
 * healthy. Built-in retail and Retail Centers (src/economy/retail.js) sell this basket. Factories add their own
 * demand for their inputs (M2.3, `factoryDailyDemand()`), which pricing counts in ideal stock so drift brings
 * inputs in. Pure functions: callers pass the internals.
 */

const { demandScale, healthyWallet } = require('./wallets');
const { recipeRating, runsPerDay } = require('../recipes');
const { getProductionTuning } = require('./production');
const { experienceFactor } = require('./factoryExperience');
const { runningBuildings } = require('../buildings');
const { deepFreeze } = require('../contentCache');

/** The basket's tiers, from what every world buys to what only rich worlds buy (D-116). */
const TIERS = Object.freeze(['basic', 'comfort', 'premium']);

/** Used when `game_internals.json` has no `demand` block, key by key. Keep in step with that file. */
const DEFAULT_DEMAND_TUNING = Object.freeze({
  tiers: Object.freeze({
    basic: Object.freeze({ bread: 10, clothing: 1.5, glassware: 3.5 }),
    comfort: Object.freeze({ preparedMeals: 8.5, furniture: 2.5, jackets: 2.5 }),
    premium: Object.freeze({ electronics: 0.5, consumerGoods: 0.5, jewelry: 0.7 })
  }),
  walletPhase: Object.freeze({
    comfort: Object.freeze([0.5, 1]),
    premium: Object.freeze([1, 1.5])
  }),
  classWeights: Object.freeze({
    'Farm World': Object.freeze({ basic: 1, comfort: 0.4, premium: 0.1 }),
    'Earth-like': Object.freeze({ basic: 1, comfort: 1, premium: 0.5 }),
    'Metal World': Object.freeze({ basic: 1, comfort: 0.6, premium: 0.3 }),
    'Trading Post': Object.freeze({ basic: 1, comfort: 1, premium: 1 }),
    'Battle Station': Object.freeze({ basic: 1, comfort: 0.5, premium: 0.2 })
  }),
  idealStockDays: 10
});

/**
 * Keep the entries of an object whose values are positive numbers (or, with `allowZero`, 0 or more).
 * @param {Object} source - Values by key.
 * @param {boolean} [allowZero=false] - Whether 0 is kept.
 * @returns {Object<string, number>} The kept entries.
 * @example
 * positiveEntries({ bread: 9, water: 0, yeast: -1 }); // { bread: 9 }
 */
function positiveEntries(source, allowZero = false) {
  const kept = {};
  for (const [key, value] of Object.entries(source || {})) {
    if (Number.isFinite(value) && (value > 0 || (allowZero && value === 0))) kept[key] = value;
  }
  return kept;
}

/** Parsed tuning by its block, for blocks that can't change: every price asks for it, several times over. */
const parsedTuning = new WeakMap();

/**
 * Read the demand tuning block, falling back to the defaults key by key (`parseDemandTuning()`). A frozen block, as
 * `loadInternals()` gives, is read once.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {Object} Demand tuning, see `parseDemandTuning()`; read-only.
 * @example
 * const { basket, tierOf } = getDemandTuning(game.getInternals()); // basket.bread: 10, tierOf.bread: 'basic'
 */
function getDemandTuning(internals = {}) {
  const block = internals?.demand;
  if (!block || typeof block !== 'object' || !Object.isFrozen(block)) return parseDemandTuning(block || {});
  if (!parsedTuning.has(block)) {
    parsedTuning.set(block, deepFreeze(parseDemandTuning(block)));
  }
  return parsedTuning.get(block);
}

/**
 * Parse the demand tuning block: each tier's goods (amounts that aren't
 * positive numbers are dropped), each phased tier's `[from, to]` wallet health, the class weights (0 or more) and
 * `idealStockDays`. Also returns `basket`, every basket good's amount, and `tierOf`, each basket good's tier.
 * @param {Object} block - `demand` from `game_internals.json`.
 * @returns {{tiers: Object, walletPhase: Object, classWeights: Object, idealStockDays: number,
 *   basket: Object<string, number>, tierOf: Object<string, string>}} Demand tuning.
 * @example
 * parseDemandTuning({}).idealStockDays; // 10
 */
function parseDemandTuning(block) {
  const tiers = {};
  const basket = {};
  const tierOf = {};
  for (const tier of TIERS) {
    const given = block.tiers?.[tier];
    tiers[tier] = given && typeof given === 'object' ? positiveEntries(given) : { ...DEFAULT_DEMAND_TUNING.tiers[tier] };
    for (const [goodName, amount] of Object.entries(tiers[tier])) {
      if (goodName in basket) continue;
      basket[goodName] = amount;
      tierOf[goodName] = tier;
    }
  }
  const walletPhase = {};
  for (const [tier, fallback] of Object.entries(DEFAULT_DEMAND_TUNING.walletPhase)) {
    const given = block.walletPhase?.[tier];
    const valid = Array.isArray(given) && given.length === 2 && given.every(Number.isFinite) && given[0] >= 0 &&
      given[1] > given[0];
    walletPhase[tier] = valid ? [given[0], given[1]] : [...fallback];
  }
  const classSource = block.classWeights && typeof block.classWeights === 'object'
    ? block.classWeights
    : DEFAULT_DEMAND_TUNING.classWeights;
  const classWeights = {};
  for (const [className, weights] of Object.entries(classSource)) {
    classWeights[className] = positiveEntries(weights, true);
  }
  return {
    tiers,
    walletPhase,
    classWeights,
    idealStockDays: Number.isFinite(block.idealStockDays) && block.idealStockDays > 0
      ? block.idealStockDays
      : DEFAULT_DEMAND_TUNING.idealStockDays,
    basket,
    tierOf
  };
}

/**
 * A world's wallet health: its balance ÷ its healthy wallet. 1 for a world with no wallet or no healthy size (a
 * bare test object, a world nobody lives on), so its tiers aren't phased out.
 * @param {Object} world - Stellar object.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} 0 or more.
 * @example
 * walletHealth(farmWorld, internals); // 0.9 with 47,000 of a healthy 52,000
 */
function walletHealth(world, internals = {}) {
  if (typeof world?.getBalance !== 'function') return 1;
  const healthy = healthyWallet(world, internals);
  return healthy > 0 ? Math.max(0, world.getBalance()) / healthy : 1;
}

/**
 * How much of a tier a world buys, 0 to its class weight (D-116): the class weight (1 for a class not listed, or a
 * tier the class doesn't list) × the tier's wallet phase (1 for the basic tier; for a phased tier, 0 below its
 * `from` health rising linearly to 1 at `to`).
 * @param {Object} world - Stellar object with `className`.
 * @param {string} tier - 'basic', 'comfort' or 'premium'.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @param {Object} [tuning] - `getDemandTuning(internals)`, when the caller has it.
 * @returns {number} Tier factor, 0 or more.
 * @example
 * tierFactor(farmWorld, 'comfort', internals); // 0.4 on a Farm World with a healthy wallet
 */
function tierFactor(world, tier, internals = {}, tuning = getDemandTuning(internals)) {
  const weight = tuning.classWeights[world?.className]?.[tier] ?? 1;
  const phase = tuning.walletPhase[tier];
  if (!phase || weight === 0) return weight;
  const [from, to] = phase;
  const share = Math.min(1, Math.max(0, (walletHealth(world, internals) - from) / (to - from)));
  return weight * share;
}

/**
 * Units of a good a world's population wants each day, unrounded. 0 for goods outside the basket.
 * @param {Object} world - Stellar object with `population.current` and `className`.
 * @param {string} goodName - Good id.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Daily demand.
 * @example
 * dailyDemand(farmWorld, 'bread', internals); // about 58 on a Farm World of 35 billion
 */
function dailyDemand(world, goodName, internals = {}) {
  const tuning = getDemandTuning(internals);
  const amount = tuning.basket[goodName] || 0;
  if (amount === 0) return 0;
  return amount * demandScale(world?.population?.current) * tierFactor(world, tuning.tierOf[goodName], internals, tuning);
}

/**
 * Whole units of each basket good a world's population wants today (rounded), leaving out goods it wants none
 * of.
 * @param {Object} world - Stellar object with `population.current` and `className`.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {Object<string, number>} Units wanted, by good id.
 * @example
 * dailyBasket(farmWorld, internals); // { bread: 58, clothing: 3, glassware: 6, preparedMeals: 4, ... }
 */
function dailyBasket(world, internals = {}) {
  const wanted = {};
  for (const goodName of Object.keys(getDemandTuning(internals).basket)) {
    const units = Math.round(dailyDemand(world, goodName, internals));
    if (units > 0) {
      wanted[goodName] = units;
    }
  }
  return wanted;
}

/**
 * A world's basket by tier, for the retail panel (D-119): each tier's factor there and each of its goods' daily
 * demand (unrounded) and amount per demand-scale point.
 * @param {Object} world - Stellar object.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{tier: string, factor: number, goods: {goodName: string, perPoint: number, demand: number}[]}[]}
 *   One entry per tier, in TIERS order.
 * @example
 * basketByTier(farmWorld, internals)[0]; // { tier: 'basic', factor: 1, goods: [{ goodName: 'bread', ... }] }
 */
function basketByTier(world, internals = {}) {
  const tuning = getDemandTuning(internals);
  const scale = demandScale(world?.population?.current);
  return TIERS.map((tier) => {
    const factor = tierFactor(world, tier, internals, tuning);
    return {
      tier,
      factor,
      goods: Object.entries(tuning.tiers[tier]).map(([goodName, perPoint]) => ({
        goodName,
        perPoint,
        demand: perPoint * scale * factor
      }))
    };
  });
}

/**
 * Units of a good the Factories on a world use each day at full capacity, unrounded: for each Factory instance
 * whose recipe uses the good (the catalog's `usedBy`, src/goods.js), the good per run × its runs a day (D-91).
 * @param {Object} world - Stellar object with `buildings` and `productivityModifiers`.
 * @param {Object} good - Catalog entry with `usedBy`.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Daily use, 0 when no Factory there uses it.
 * @example
 * factoryDailyUse(farmWorld, goodsData.wheat, internals); // 120 with a flour mill on a Farm World
 */
function factoryDailyUse(world, good, internals = {}) {
  const uses = Array.isArray(good?.usedBy) ? good.usedBy : [];
  if (uses.length === 0) return 0;
  let total = 0;
  for (const instance of runningBuildings(world)) {
    for (const use of uses) {
      if (use.recipe === instance.product && use.building === instance.type) {
        total += use.perRun * runsPerDay({ manufactorUnits: use.manufactorUnits }, recipeRating(world, use), internals)
          * experienceFactor(instance, internals);
      }
    }
  }
  return total;
}

/**
 * Units of a good the buildings on a world can make each day at full capacity, unrounded (D-112): extraction
 * buildings set to it (rate × the world's rating in its category ÷ 10 × `unitsPerRatePoint`) and Factories whose
 * recipe outputs it (per run × runs a day), from the catalog's `madeBy` (src/goods.js).
 * @param {Object} world - Stellar object with `buildings` and `productivityModifiers`.
 * @param {Object} good - Catalog entry with `madeBy` and `category`.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Daily capacity, 0 when nothing there makes it.
 * @example
 * ownDailyCapacity(farmWorld, goodsData.wheat, internals); // 60 with one wheat Farm on a Farm World
 */
function ownDailyCapacity(world, good, internals = {}) {
  const makers = Array.isArray(good?.madeBy) ? good.madeBy : [];
  if (makers.length === 0) return 0;
  const { unitsPerRatePoint } = getProductionTuning(internals);
  const extractionRating = Math.max(0, Number(world?.productivityModifiers?.[good.category]) || 0);
  let total = 0;
  for (const instance of runningBuildings(world)) {
    for (const maker of makers) {
      if (maker.building !== instance.type) continue;
      if (maker.recipe === null && instance.product === maker.good) {
        total += maker.rate * (extractionRating / 10) * unitsPerRatePoint;
      } else if (maker.recipe !== null && maker.recipe === instance.product) {
        total += maker.perRun * runsPerDay({ manufactorUnits: maker.manufactorUnits }, recipeRating(world, maker),
          internals) * experienceFactor(instance, internals);
      }
    }
  }
  return total;
}

/**
 * The factory term of a world's daily demand for a good (M2.3, D-112): what its Factories use beyond what its own
 * buildings can make. A world with a bakery wants flour, unless its own mill can make it all; pricing counts this
 * in ideal stock, so drift brings in what own supply can't cover.
 * @param {Object} world - Stellar object with `buildings` and `productivityModifiers`.
 * @param {Object} good - Catalog entry with `usedBy` and `madeBy`.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Daily demand, unrounded, 0 or more.
 * @example
 * factoryDailyDemand(farmWorld, goodsData.flour, internals); // 300 with a bakery and no mill; 0 beside a mill
 */
function factoryDailyDemand(world, good, internals = {}) {
  const use = factoryDailyUse(world, good, internals);
  return use > 0 ? Math.max(0, use - ownDailyCapacity(world, good, internals)) : 0;
}

module.exports = {
  TIERS,
  DEFAULT_DEMAND_TUNING,
  getDemandTuning,
  walletHealth,
  tierFactor,
  dailyDemand,
  dailyBasket,
  basketByTier,
  factoryDailyUse,
  ownDailyCapacity,
  factoryDailyDemand
};
