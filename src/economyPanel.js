/**
 * The world economy panel (M1.10, D-146): prices, stock and daily use on worlds in systems the player has explored,
 * seen from anywhere, one world at a time or one good across worlds; and what a building would add to a world's income
 * (D-148). A good's galaxy price (M2.5, D-154) is shown whatever is explored: it is one figure for the whole galaxy.
 * Every request about a world is checked here against the explored systems. Read only.
 */
const { askingPrice } = require('./acquisition');
const { isUnowned } = require('./ownership');
const { pricingContext, unitPrice, toWholeCredits, marketRoom } = require('./pricing');
const { dailyDemand, factoryDailyUse } = require('./economy/demand');
const { estimateNewBuilding, estimateSwitch } = require('./economy/estimates');
const { HISTORY_DAYS } = require('./economy/priceIndex');
const { getBuildOptions, findControllingCorporation } = require('./construction');

/**
 * The worlds with a market in explored systems, nearest first.
 * @param {Object} game - The game.
 * @returns {Object[]} Stellar objects.
 * @example
 * exploredMarkets(game).length; // 2 on day 1
 */
function exploredMarkets(game) {
  return game.getUniverse().stellarObjects
    .filter(world => world.marketState && game.hasExploredSystem(world.location));
}

/**
 * Find a world the panel may show.
 * @param {Object} game - The game.
 * @param {number} worldId - Stellar object id.
 * @returns {Object|null} The world, or null when it has no market or its system isn't explored.
 * @example
 * findExploredMarket(game, 3)?.name;
 */
function findExploredMarket(game, worldId) {
  return exploredMarkets(game).find(world => world.id === worldId) || null;
}

/**
 * Describe a world for the panel's list.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @returns {{id: number, name: string, className: string, systemName: string, distanceTicks: (number|null),
 *   isOwn: boolean, askingPrice: (number|null)}} `distanceTicks` from the player's ship, null when no route reaches it;
 *   `askingPrice` null for a world that isn't for sale (M3.1).
 * @example
 * describeWorld(game, homeWorld).isOwn; // true
 */
function describeWorld(game, world) {
  const universe = game.getUniverse();
  return {
    id: world.id,
    name: world.name,
    className: world.className,
    systemName: universe.systems.find(system => system.id === world.location)?.name || String(world.location),
    distanceTicks: universe.findShortestPath(game.getPlayer().location, world.location)?.cost ?? null,
    isOwn: Boolean(findControllingCorporation(world, game.getPlayer(), game.getCorporations())),
    askingPrice: isUnowned(world) ? askingPrice(game, world) : null
  };
}

/** Days a price is compared over to say which way it is going, and the share of its usual price that counts as moving. */
const TREND_DAYS = 7;
const TREND_SHARE = 0.01;

/**
 * What a good is worth across the galaxy, and which way that is going (M2.5, D-154).
 * @param {Object} game - The game.
 * @param {string} goodName - Good id.
 * @returns {{price: number, usual: number, changePercent: number, trend: ('rising'|'falling'|'steady'),
 *   history: number[]}} Today's galaxy price, the good's value, the change from it, the trend over the last week, and up to
 *   `HISTORY_DAYS` days of prices ending today; a game younger than that starts from the value. Prices are in tenths of a
 *   credit: nobody pays the galaxy price, and a cheap good's change would vanish in whole credits.
 * @example
 * describeGalaxyPrice(game, 'bread'); // { price: 42.3, usual: 46, changePercent: -8, trend: 'falling', history: [46, ...] }
 */
function describeGalaxyPrice(game, goodName) {
  const { value } = game.getMarket().getGoodsData()[goodName];
  const index = game.getPriceIndex();
  const level = index.getLevel(goodName);
  const days = index.getHistory(goodName);
  const levels = days.length < HISTORY_DAYS ? [1, ...days] : days;
  const priceAt = past => Math.round(value * past * 10) / 10;
  const move = level - (levels.at(-1 - TREND_DAYS) ?? levels[0]);
  return {
    price: priceAt(level),
    usual: value,
    // From the price shown, so the two agree. `|| 0` turns -0 into 0.
    changePercent: Math.round(((priceAt(level) / value) - 1) * 100) || 0,
    trend: Math.abs(move) < TREND_SHARE ? 'steady' : (move > 0 ? 'rising' : 'falling'),
    history: levels.map(priceAt)
  };
}

/**
 * One good at one world.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object with a market.
 * @param {string} goodName - Good id.
 * @returns {{goodName: string, label: string, buyPrice: number, sellPrice: number, stock: number, idealStock: number,
 *   peopleUse: number, factoryUse: number, full: boolean}} Prices as a trader meets them, stock against the level the
 *   market aims for, units a day the population wants and the factories there use, and whether it buys no more (D-79).
 * @example
 * describeGood(game, homeWorld, 'bread').peopleUse; // 58
 */
function describeGood(game, world, goodName) {
  const goodsData = game.getMarket().getGoodsData();
  const internals = game.getInternals();
  const context = pricingContext(world, goodName, goodsData, internals);
  const stock = world.getMarketStock(goodName);
  return {
    goodName,
    label: goodsData[goodName].label || goodName,
    buyPrice: toWholeCredits(unitPrice(stock, context, 'buy'), 'buy'),
    sellPrice: toWholeCredits(unitPrice(stock, context, 'sell'), 'sell'),
    stock,
    idealStock: Math.round(context.idealStock),
    peopleUse: Math.round(dailyDemand(world, goodName, internals)),
    factoryUse: Math.round(factoryDailyUse(world, goodsData[goodName], internals)),
    full: marketRoom(context, stock, internals) === 0
  };
}

/**
 * What the panel lists before anything is picked.
 * @param {Object} game - The game.
 * @returns {{worlds: Object[], goods: {goodName: string, label: string}[]}} Worlds nearest first, goods by label.
 * @example
 * getEconomyOverview(game).worlds[0].name;
 */
function getEconomyOverview(game) {
  const distance = ({ distanceTicks }) => distanceTicks ?? Infinity;
  return {
    worlds: exploredMarkets(game).map(world => describeWorld(game, world))
      .sort((a, b) => distance(a) - distance(b) || a.name.localeCompare(b.name)),
    goods: Object.entries(game.getMarket().getGoodsData())
      .map(([goodName, good]) => ({ goodName, label: good.label || goodName }))
      .sort((a, b) => a.label.localeCompare(b.label))
  };
}

/**
 * One world's market, and the buildings that could earn there.
 * @param {Object} game - The game.
 * @param {number} worldId - Stellar object id.
 * @returns {{world: Object, goods: Object[], buildings: Object[]}|null} Goods it stocks or uses, by label, each with its
 *   `galaxy` price (`describeGalaxyPrice()`); each building
 *   type that makes or sells something as `{ type, label, products }`. Null for a world the panel may not show.
 * @example
 * getWorldEconomy(game, 3).goods.find(({ goodName }) => goodName === 'wheat').full;
 */
function getWorldEconomy(game, worldId) {
  const world = findExploredMarket(game, worldId);
  if (!world) return null;
  const goodsData = game.getMarket().getGoodsData();
  return {
    world: describeWorld(game, world),
    goods: Object.keys(goodsData)
      .map(goodName => ({ ...describeGood(game, world, goodName), galaxy: describeGalaxyPrice(game, goodName) }))
      .filter(({ stock, peopleUse, factoryUse }) => stock > 0 || peopleUse > 0 || factoryUse > 0)
      .sort((a, b) => a.label.localeCompare(b.label)),
    buildings: getBuildOptions(world, game.getBuildingsData(), goodsData, game.getInternals(), undefined, game.getRecipes())
      .filter(({ earns }) => earns)
      .map(({ type, label, products }) => ({ type, label,
        products: products.map(({ goodName, label: productLabel }) => ({ goodName, label: productLabel })) }))
  };
}

/**
 * One good on every world the panel may show, best price for a seller first.
 * @param {Object} game - The game.
 * @param {string} goodName - Good id.
 * @returns {{goodName: string, galaxy: Object, worlds: Object[]}|null} Its galaxy price (`describeGalaxyPrice()`), and each
 *   world with its `good` (`describeGood()`). Null for an unknown good.
 * @example
 * compareGood(game, 'bread').worlds[0].good.sellPrice;
 */
function compareGood(game, goodName) {
  if (!Object.hasOwn(game.getMarket().getGoodsData(), goodName)) return null;
  return {
    goodName,
    galaxy: describeGalaxyPrice(game, goodName),
    worlds: exploredMarkets(game)
      .map(world => ({ ...describeWorld(game, world), good: describeGood(game, world, goodName) }))
      .sort((a, b) => b.good.sellPrice - a.good.sellPrice || a.name.localeCompare(b.name))
  };
}

/**
 * Estimate what a new building, or a switch of one already there, would change in a world's net a day (D-148). On a
 * world the player doesn't own, it is what the player's company would earn there with the buildings now on it.
 * @param {Object} game - The game.
 * @param {Object} request - What to estimate.
 * @param {number} request.worldId - A world the panel may show.
 * @param {string} [request.buildingType] - Building type, for a new building.
 * @param {string} [request.product] - What it would make, or a Factory's recipe.
 * @param {number} [request.buildingId] - A finished building there to switch to `product` instead.
 * @returns {{perDay: number}|null} Whole credits a day, or null when the request names nothing that could be built.
 * @example
 * estimateBuilding(game, { worldId: 3, buildingType: 'Factory', product: 'bread' }); // { perDay: 440 }
 */
function estimateBuilding(game, { worldId, buildingType, product = null, buildingId } = {}) {
  const world = findExploredMarket(game, worldId);
  const company = world && (findControllingCorporation(world, game.getPlayer(), game.getCorporations()) ||
    game.getPlayer().corporation);
  if (!company) return null;

  const switching = buildingId === undefined ? null : world.buildings.get(buildingId);
  const type = buildingId === undefined ? buildingType : switching?.type;
  const option = getWorldEconomy(game, worldId).buildings.find(building => building.type === type);
  const valid = option && (option.products.length > 0
    ? option.products.some(({ goodName }) => goodName === product)
    : product === null);
  if (!valid) return null;
  return {
    perDay: switching
      ? estimateSwitch(game, world, company, buildingId, product)
      : estimateNewBuilding(game, world, company, type, product)
  };
}

module.exports = {
  getEconomyOverview,
  getWorldEconomy,
  compareGood,
  describeGalaxyPrice,
  estimateBuilding
};
