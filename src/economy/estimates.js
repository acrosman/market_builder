/**
 * What a new or switched building would add to a world's income once its market settles (M1.10, D-148).
 *
 * A price looks good until the market fills, so today's prices promise far more than a building goes on to earn. This
 * runs the world's real day (`runDay()`, src/economy/worldDay.js) on a private copy, with and without the change, until
 * the market has settled, and compares the world's net a day. The rules are the game's own, so an estimate follows any
 * change to them, and a building in a chain counts what it saves or earns for the others.
 *
 * Galaxy prices move in the copy too (M2.5), so an estimate counts how far the building's own output would push them.
 * What the copy holds still: what companies make and use on other worlds, population, a Factory's experience, and the
 * world's wallet, which is put back to today's level every day (money growth and recirculation roughly do that in
 * play). The company's cash never runs short, so a low cash reserve doesn't show here. Buildings under construction
 * count as finished, in both runs.
 * Nothing in the game changes: the copies have their own `Money`.
 */
const { Corporation } = require('../corporation');
const { StellarObject } = require('../stellarObject');
const { loadContent } = require('../contentCache');
const { setBuildingProduct } = require('../construction');
const { Money, REASONS } = require('./money');
const { Reserve } = require('./reserve');
const { PriceIndex, offMapSupply, worldFlows } = require('./priceIndex');

/** Days the copy runs before its income counts, for the market to fill or empty. */
const SETTLE_DAYS = 45;

/** Days of income averaged after that; two weeks smooths goods made or bought every few days. */
const MEASURE_DAYS = 14;

/** Credits given to the copied company and galaxy, so neither ever limits a trade. */
const AMPLE_CREDITS = 1e12;

/**
 * Copy a world, with everything under construction finished.
 * @param {Object} world - Stellar object.
 * @param {string} dataDirectory - Game data directory.
 * @returns {StellarObject} An independent copy.
 * @example
 * const copy = copyWorld(homeWorld, game.getDataDirectory());
 */
function copyWorld(world, dataDirectory) {
  const typeDetails = loadContent('stellarObjects', dataDirectory)[world.type];
  const copy = StellarObject.fromJSON(world.toJSON(), typeDetails, dataDirectory);
  copy.buildings.advance(Number.MAX_SAFE_INTEGER);
  return copy;
}

/**
 * Put a world's wallet back to a level, to or from the galaxy.
 * @param {Object} world - The copied world.
 * @param {number} level - Whole credits.
 * @param {Object} ctx - Day context of the copy (`money`, `galaxy`).
 * @returns {void}
 * @example
 * resetWallet(copy, 52000, ctx);
 */
function resetWallet(world, level, ctx) {
  const gap = level - world.getBalance();
  if (gap > 0) {
    ctx.money.transfer(ctx.galaxy, world, gap, REASONS.RECIRCULATION);
  } else if (gap < 0) {
    ctx.money.transfer(world, ctx.galaxy, -gap, REASONS.RECIRCULATION);
  }
}

/**
 * Run a private world until its market settles, then average what its company nets a day: sales less upkeep and goods
 * bought. The wallet is put back to its starting level and each Factory keeps its experience every day. Changes `world`
 * and nothing else, so pass a copy or a world made for the purpose.
 * @param {Object} world - The private world, its wallet at the level to hold.
 * @param {Object} content - `{ goodsData, buildingsData, recipes, internals }`.
 * @param {Corporation} company - A private company to run it; it is given ample credits.
 * @param {Function} [afterDay] - `(summary, measured) => goodsData|undefined`, called after each day: goods with the next
 *   day's prices, for a caller whose prices move. `measured` says whether the day counts toward the average.
 * @returns {number} Credits a day, unrounded.
 * @example
 * settledNet(copy, { goodsData, buildingsData, recipes, internals }, new Corporation('Copy', ''));
 */
function settledNet(world, content, company, afterDay) {
  const ctx = { ...content, money: new Money(), galaxy: new Reserve('galaxy'), company };
  ctx.money.endow(ctx.galaxy, AMPLE_CREDITS, REASONS.OPENING_BALANCE);
  ctx.money.endow(ctx.company, AMPLE_CREDITS, REASONS.OPENING_BALANCE);
  const wallet = world.getBalance();
  const experience = world.buildings.list().map(({ id, experienceDays = 0, switchedFrom = null }) =>
    ({ id, experienceDays, switchedFrom }));

  let total = 0;
  for (let day = 1; day <= SETTLE_DAYS + MEASURE_DAYS; day++) {
    const summary = world.runDay(ctx);
    if (day > SETTLE_DAYS) {
      total += summary.revenue - summary.upkeep - summary.inputs;
    }
    resetWallet(world, wallet, ctx);
    ctx.goodsData = afterDay?.(summary, day > SETTLE_DAYS) || ctx.goodsData;
    experience.forEach(({ id, ...saved }) => world.buildings.setExperience(id, saved));
  }
  return total / MEASURE_DAYS;
}

/**
 * How a world would settle under a company: what it would net a day, and where that would leave galaxy prices.
 * @param {Object} game - The game, read only.
 * @param {Object} world - The world, read only.
 * @param {Object} company - The company that would run it, read only.
 * @param {Function} [change] - `(copy) => void`: changes the copied world's buildings before it runs.
 * @returns {{net: number, prices: PriceIndex}} Credits a day, unrounded, and the copied price levels at the end.
 * @example
 * settleWorld(game, homeWorld, company).prices.getLevel('bread'); // 0.92
 */
function settleWorld(game, world, company, change = () => {}) {
  const copy = copyWorld(world, game.getDataDirectory());
  change(copy);
  const goodsData = game.getMarket().getGoodsData();
  const prices = PriceIndex.fromJSON(game.getPriceIndex().toJSON());
  const flows = prices.getFlows();
  const offMap = offMapSupply(game.getUniverse().stellarObjects, goodsData, game.getRecipes(),
    game.getInternals());
  const internals = game.getInternals();
  const content = { goodsData, buildingsData: game.getBuildingsData(), recipes: game.getRecipes(), internals };
  const net = settledNet(copy, content, Corporation.fromJSON(company.toJSON()), (summary) => {
    prices.advance({ offMap, flows: { ...flows, [world.id]: worldFlows(summary) }, internals });
    return prices.applyTo(goodsData);
  });
  return { net, prices };
}

/**
 * A company's net a day at a world once the market has settled: sales less upkeep and goods bought.
 * @param {Object} game - The game, read only.
 * @param {Object} world - The world, read only.
 * @param {Object} company - The company that would run it, read only.
 * @param {Function} [change] - See `settleWorld()`.
 * @returns {number} Credits a day, unrounded.
 * @example
 * settledWorldNet(game, homeWorld, company); // 374.8
 */
function settledWorldNet(game, world, company, change) {
  return settleWorld(game, world, company, change).net;
}

/**
 * What one more building would add to the world's net a day.
 * @param {Object} game - The game.
 * @param {Object} world - The world it would stand on.
 * @param {Object} company - The company that would run it.
 * @param {string} buildingType - Building type.
 * @param {string|null} [product=null] - What it would make, or a Factory's recipe.
 * @returns {number} Whole credits a day, negative for a building that would lose money.
 * @example
 * estimateNewBuilding(game, homeWorld, company, 'Factory', 'bread'); // 430
 */
function estimateNewBuilding(game, world, company, buildingType, product = null) {
  const before = settledWorldNet(game, world, company);
  const after = settledWorldNet(game, world, company, (copy) => copy.buildings.add(buildingType, { product }));
  return Math.round(after - before);
}

/**
 * What switching a building to another product or recipe would change in the world's net a day.
 * @param {Object} game - The game.
 * @param {Object} world - The world it stands on.
 * @param {Object} company - The company that runs it.
 * @param {number} buildingId - A finished building.
 * @param {string} product - Good id or recipe id to switch to.
 * @returns {number} Whole credits a day more (or fewer) than now.
 * @example
 * estimateSwitch(game, homeWorld, company, 1, 'cotton'); // -7
 */
function estimateSwitch(game, world, company, buildingId, product) {
  const before = settledWorldNet(game, world, company);
  const after = settledWorldNet(game, world, company, (copy) =>
    setBuildingProduct(copy, buildingId, product, game.getBuildingsData(), game.getRecipes(), game.getInternals()));
  return Math.round(after - before);
}

/**
 * What mothballing a building, or reopening it, would change in the world's net a day (M3.3).
 * @param {Object} game - The game.
 * @param {Object} world - The world it stands on.
 * @param {Object} company - The company that runs it.
 * @param {number} buildingId - A finished building.
 * @param {boolean} mothballed - True to mothball it, false to reopen it.
 * @returns {number} Whole credits a day more (or fewer) than now.
 * @example
 * estimateMothball(game, homeWorld, company, 1, true); // 35 for a Farm losing 35 a day
 */
function estimateMothball(game, world, company, buildingId, mothballed) {
  const before = settledWorldNet(game, world, company);
  const after = settledWorldNet(game, world, company, (copy) => copy.buildings.setMothballed(buildingId, mothballed));
  return Math.round(after - before);
}

module.exports = {
  SETTLE_DAYS,
  MEASURE_DAYS,
  settledNet,
  settleWorld,
  settledWorldNet,
  estimateNewBuilding,
  estimateSwitch,
  estimateMothball
};
