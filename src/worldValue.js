/**
 * What a world is worth (M3.1, D-157 to D-163): a share of what it could earn, at today's galaxy prices. The asking price,
 * a company's value and its credit limit all come from here.
 *
 * Each class of world is appraised once: a stand-in with the class's usual population runs the chains that suit it
 * (`worldValue.chains`) through the game's own days until its market settles (`settledNet()`). A world's value is that,
 * repriced good by good and scaled by how many people live there. `game.updateWorldValues()` stores the values on the worlds when a game starts and
 * at the end of each week, so one price holds all week and is saved with the world.
 */
const { loadContent } = require('./contentCache');
const { Corporation } = require('./corporation');
const { StellarObject } = require('./stellarObject');
const { MEASURE_DAYS, settledNet } = require('./economy/estimates');
const { REASONS, Money } = require('./economy/money');
const { demandScale, healthyWallet } = require('./economy/wallets');

/** Used when `game_internals.json` has no `worldValue` block, key by key. Without `chains` every world is worth its slots. */
const DEFAULT_WORLD_VALUE_TUNING = Object.freeze({
  earningsShare: 0.6,
  earningsDays: 90,
  peopleWealth: 0.4,
  valuePerSlot: 750,
  minimumValue: 1500,
  chains: Object.freeze({})
});

/** Runs kept: enough for every class under a few sets of tuning. */
const MAX_REMEMBERED = 24;

/** `classNet()` at usual prices, by class and tuning. It depends on nothing in a game, so every game shares it. */
const remembered = new Map();

/**
 * Read the world value tuning, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{earningsShare: number, earningsDays: number, peopleWealth: number, valuePerSlot: number,
 *   minimumValue: number, chains: Object<string, string[]>}} World value tuning.
 * @example
 * getWorldValueTuning(game.getInternals()).earningsShare; // 0.6
 */
function getWorldValueTuning(internals = {}) {
  const block = internals?.worldValue || {};
  const read = (key, valid) => (valid(block[key]) ? block[key] : DEFAULT_WORLD_VALUE_TUNING[key]);
  const zeroOrMore = value => Number.isFinite(value) && value >= 0;
  return {
    earningsShare: read('earningsShare', zeroOrMore),
    earningsDays: read('earningsDays', zeroOrMore),
    peopleWealth: read('peopleWealth', value => zeroOrMore(value) && value > 0),
    valuePerSlot: read('valuePerSlot', zeroOrMore),
    minimumValue: read('minimumValue', value => Number.isSafeInteger(value) && value >= 0),
    chains: read('chains', value => Boolean(value) && typeof value === 'object' && !Array.isArray(value))
  };
}

/**
 * The population a class of world usually starts with: the middle of its range.
 * @param {Object} classDetails - A class in stellarObjects.json.
 * @returns {number} People.
 * @example
 * usualPopulation(types.Planet.classes['Farm World']); // 36000000000
 */
function usualPopulation({ populationLimit = 0, initialPopulationPercent: [low, high] = [0, 0] }) {
  return Math.round(populationLimit * (low + high) / 200);
}

/**
 * Add an amount of credits to a tally by good, shared out by what each good's units are worth.
 * @param {Object<string, number>} tally - Credits by good id, added to.
 * @param {number} credits - What to share out; negative for a cost.
 * @param {Object<string, number>} units - Units by good id.
 * @param {Object} goodsData - The goods catalog.
 * @returns {void}
 * @example
 * shareCredits(tally, 480, { bread: 10, clothing: 1 }, goodsData);
 */
function shareCredits(tally, credits, units, goodsData) {
  const worth = Object.entries(units || {}).map(([goodName, count]) => [goodName, count * (goodsData[goodName]?.value || 0)])
    .filter(([, amount]) => amount > 0);
  const total = worth.reduce((sum, [, amount]) => sum + amount, 0);
  for (const [goodName, amount] of worth) {
    tally[goodName] = (tally[goodName] || 0) + (credits * amount / total);
  }
}

/**
 * Units of each good in one record that aren't in another: what a building bought rather than took from company stock.
 * @param {Object<string, number>} units - Units by good id.
 * @param {Object<string, number>} [own={}] - Units to leave out.
 * @returns {Object<string, number>} What is left.
 * @example
 * without({ flour: 40 }, { flour: 30 }); // { flour: 10 }
 */
function without(units, own = {}) {
  return Object.fromEntries(Object.entries(units || {}).map(([goodName, count]) => [goodName, count - (own[goodName] || 0)]));
}

/**
 * Tally a day's sales and purchases by good. Upkeep, goods included, is left out: it barely follows galaxy prices.
 * @param {Object<string, number>} tally - Credits by good id, added to.
 * @param {Object} summary - From `runWorldDay()`.
 * @param {Object} goodsData - The goods catalog.
 * @returns {void}
 * @example
 * tallyDay(tally, summary, goodsData); // tally.bread is what bread brought in
 */
function tallyDay(tally, summary, goodsData) {
  shareCredits(tally, summary.stockRevenue, summary.stockSold, goodsData);
  for (const { product, outputs, sold, used, ownIn, ownOut, revenue, inputs } of summary.production) {
    const sales = sold || without(outputs, ownOut);
    shareCredits(tally, revenue, Object.keys(sales).length > 0 ? sales : { [product]: 1 }, goodsData);
    shareCredits(tally, -inputs, without(used || sold, ownIn), goodsData);
  }
}

/**
 * What a class of world nets a day running a set of buildings, once its market settles, with galaxy prices held still.
 * @param {string} className - Class in stellarObjects.json.
 * @param {string[]} buildings - `Type` or `Type:product`.
 * @param {Object} content - `{ goodsData, buildingsData, recipes, internals, dataDirectory }`.
 * @returns {{net: number, byGood: Object<string, number>}} Credits a day, unrounded, and the part of it each good brings in
 *   (negative for a good it buys); 0 and nothing for an unknown class.
 * @example
 * classNet('Farm World', ['Farm:wheat', 'Factory:flour'], content).net;
 */
function classNet(className, buildings, content) {
  const { dataDirectory, internals, goodsData } = content;
  const types = loadContent('stellarObjects', dataDirectory);
  const type = Object.keys(types).find(name => Object.hasOwn(types[name].classes, className));
  if (!type) return { net: 0, byGood: {} };

  const world = new StellarObject(0, type, className, 0, types[type], className, dataDirectory);
  world.population.current = usualPopulation(types[type].classes[className]);
  for (const building of buildings) {
    const [buildingType, product = null] = building.split(':');
    world.buildings.add(buildingType, { product });
  }
  const wallet = Math.round(healthyWallet(world, internals) * getWorldValueTuning(internals).peopleWealth);
  if (wallet > 0) {
    new Money().endow(world, wallet, REASONS.OPENING_BALANCE);
  }
  const byGood = {};
  const net = settledNet(world, content, new Corporation(className, ''), (summary, measured) => {
    if (measured) tallyDay(byGood, summary, goodsData);
  });
  for (const goodName of Object.keys(byGood)) {
    byGood[goodName] /= MEASURE_DAYS;
  }
  return { net, byGood };
}

/**
 * Everything a class's earnings at usual prices depend on besides the class, as text.
 * @param {Object} content - See `classNet()`.
 * @returns {string} The fingerprint.
 * @example
 * content.fingerprint = fingerprint(content);
 */
function fingerprint({ internals, dataDirectory }) {
  return JSON.stringify([dataDirectory, internals]);
}

/**
 * What a class of world could net a day, at today's galaxy prices, with the chains the tuning lists for it. The world is
 * run once, at usual prices; each good's part then moves with its galaxy price, so reworking values every week is cheap.
 * @param {string} className - Class in stellarObjects.json.
 * @param {Object} content - See `classNet()`; `goodsData` with today's prices.
 * @returns {number} Credits a day, 0 or more; 0 for a class with no chains.
 * @example
 * classEarnings('Farm World', content); // about 1400
 */
function classEarnings(className, content) {
  const { chains } = getWorldValueTuning(content.internals);
  const buildings = Object.hasOwn(chains, className) && Array.isArray(chains[className]) ? chains[className] : [];
  if (buildings.length === 0) return 0;

  const key = `${className}|${content.fingerprint ?? fingerprint(content)}`;
  if (!remembered.has(key)) {
    if (remembered.size >= MAX_REMEMBERED) {
      remembered.delete(remembered.keys().next().value);
    }
    const usual = Object.fromEntries(Object.entries(content.goodsData)
      .map(([goodName, good]) => [goodName, { ...good, price: good.value }]));
    remembered.set(key, classNet(className, buildings, { ...content, goodsData: usual }));
  }
  const { net, byGood } = remembered.get(key);
  const moved = Object.entries(byGood).reduce((sum, [goodName, credits]) => {
    const { price, value } = content.goodsData[goodName];
    return sum + (credits * (((price ?? value) / value) - 1));
  }, 0);
  return Math.max(0, net + moved);
}

/**
 * What a world is worth without its buildings: the share of its possible earnings, and at least its slots (D-163).
 * @param {Object} world - Stellar object.
 * @param {Object} content - See `classNet()`.
 * @returns {number} Whole credits.
 * @example
 * appraiseWorld(farmWorld, content); // about 50000
 */
function appraiseWorld(world, content) {
  const { earningsShare, earningsDays, valuePerSlot, minimumValue } = getWorldValueTuning(content.internals);
  const classDetails = loadContent('stellarObjects', content.dataDirectory)[world.type]?.classes?.[world.className];
  const usualDemand = classDetails ? demandScale(usualPopulation(classDetails)) : 0;
  const people = usualDemand > 0 ? demandScale(world.population?.current) / usualDemand : 0;
  const earnings = people > 0 ? classEarnings(world.className, content) * people : 0;
  return Math.round(Math.max(
    minimumValue,
    (world.buildingLimit || 0) * valuePerSlot,
    earnings * earningsDays * earningsShare
  ));
}

/**
 * What a world was appraised to net a day, read back from its value. A world worth only its slots comes out a little high.
 * @param {Object} world - Stellar object with its value set.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} Credits a day, as if it were looked after.
 * @example
 * appraisedEarnings(farmWorld, internals); // about 1240
 */
function appraisedEarnings(world, internals = {}) {
  const { earningsShare, earningsDays } = getWorldValueTuning(internals);
  return earningsShare * earningsDays > 0 ? world.getFullValue() / (earningsShare * earningsDays) : 0;
}

/**
 * Appraise every world at today's galaxy prices and store the values on them.
 * @param {Object} game - The game.
 * @returns {void}
 * @example
 * updateWorldValues(game);
 */
function updateWorldValues(game) {
  const content = {
    goodsData: game.getMarket().getGoodsData(),
    buildingsData: game.getBuildingsData(),
    recipes: game.getRecipes(),
    internals: game.getInternals(),
    dataDirectory: game.getDataDirectory()
  };
  content.fingerprint = fingerprint(content); // once, not for every world
  for (const world of game.getUniverse().stellarObjects) {
    world.setValue(appraiseWorld(world, content));
  }
}

module.exports = {
  DEFAULT_WORLD_VALUE_TUNING,
  getWorldValueTuning,
  usualPopulation,
  classNet,
  classEarnings,
  appraiseWorld,
  appraisedEarnings,
  updateWorldValues
};
