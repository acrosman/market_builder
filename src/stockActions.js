/**
 * The player's company stock actions (M2.2, D-95 to D-98), each taking the game first, as `construction.js` does:
 * the company stock panel's state, hold settings, loading the company's goods into the hold, unloading goods into
 * company stock, and selling the company's goods from the hold at a market. Loading and unloading are free and
 * move no money: the trip is the cost (D-67). Goods loaded stay the company's (D-96); the player's own goods
 * unloaded into stock are an investment in kind. Every request is checked here, whatever the renderer sends.
 */
const { controlledLocalWorld, findControllingCorporation } = require('./construction');
const { storageCapacity, stockRoom } = require('./economy/companyStock');
const { isProducer, resolveProduct } = require('./economy/production');
const { pricingContext, marketRoom } = require('./pricing');

/** The two refusals for a world the player isn't at or doesn't control, in this module's wording. */
const STOCK_WORLD_KEYS = Object.freeze({
  notLocal: 'company_stock.reasons.not_docked_or_landed',
  notControlled: 'company_stock.reasons.not_controlled'
});

/**
 * A refusal with a localized reason.
 * @param {Object} game - The game.
 * @param {string} key - Key under `company_stock.reasons`.
 * @param {Object} [vars={}] - Token values.
 * @returns {{success: false, reason: string}} The refusal.
 * @example
 * return refuse(game, 'invalid_quantity');
 */
function refuse(game, key, vars = {}) {
  return { success: false, reason: game.getMessage(`company_stock.reasons.${key}`, vars, key) };
}

/**
 * The world the player is at and the company that owns it, or why the stock can't be reached.
 * @param {Object} game - The game.
 * @returns {{world: Object, company: Object}|{failure: {success: false, reason: string}}} Where, and whose.
 * @example
 * const { world, company, failure } = stockWorld(game);
 */
function stockWorld(game) {
  const { world, failure } = controlledLocalWorld(game, STOCK_WORLD_KEYS);
  if (failure) {
    return { failure };
  }
  const company = findControllingCorporation(world, game.getPlayer(), game.getCorporations());
  if (!company) {
    return { failure: refuse(game, 'no_company') };
  }
  return { world, company };
}

/**
 * Check a good id and a quantity from the renderer.
 * @param {Object} game - The game.
 * @param {string} goodName - Good id.
 * @param {*} [quantity] - Units; skipped when undefined.
 * @returns {{good: Object}|{failure: {success: false, reason: string}}} The good, or why not.
 * @example
 * const { good, failure } = checkGood(game, 'wheat', 10);
 */
function checkGood(game, goodName, quantity) {
  const good = game.getMarket().getGoodsData()?.[goodName];
  if (typeof goodName !== 'string' || !good) {
    return { failure: refuse(game, 'unknown_good', { goodName: String(goodName ?? '') }) };
  }
  if (quantity !== undefined && (!Number.isInteger(quantity) || quantity <= 0)) {
    return { failure: refuse(game, 'invalid_quantity') };
  }
  return { good };
}

/**
 * Message values shared by every result.
 * @param {Object} world - Stellar object.
 * @param {Object} company - Corporation.
 * @param {Object} good - Good definition.
 * @param {string} goodName - Good id.
 * @param {number} [quantity] - Units.
 * @returns {Object} Token values.
 */
function resultVars(world, company, good, goodName, quantity) {
  return { quantity, goodName: good.label || goodName, companyName: company.name, objectName: world.name };
}

/**
 * The company stock panel's state at the player's current world (D-98): storage, every good the panel lists
 * (stored, held, in the hold, or made by a building here) and the producing buildings, each flagged when its
 * market is full now (the parking lot's "full market" item).
 * @param {Object} game - The game.
 * @returns {Object} `{ success: true, objectId, objectName, companyName, capacity, used, cargoSpaceLeft, goods:
 *   [{ goodName, label, stock, held, companyCargo, playerCargo }], buildings: [{ id, type, label, product,
 *   productLabel, marketFull }] }`, or `{ success: false, reason }`.
 * @example
 * const state = getCompanyStockState(game);
 */
function getCompanyStockState(game) {
  const { world, company, failure } = stockWorld(game);
  if (failure) {
    return failure;
  }
  const player = game.getPlayer();
  const goodsData = game.getMarket().getGoodsData();
  const buildingsData = game.getBuildingsData();
  const internals = game.getInternals();

  const buildings = world.buildings.list()
    .filter(instance => isProducer(buildingsData?.[instance.type]))
    .map((instance) => {
      const product = resolveProduct(buildingsData[instance.type], instance.product);
      const ctx = world.marketState ? pricingContext(world, product, goodsData, internals) : null;
      return {
        id: instance.id,
        type: instance.type,
        label: buildingsData[instance.type].label || instance.type,
        product,
        productLabel: goodsData?.[product]?.label || product,
        marketFull: Boolean(ctx) && marketRoom(ctx, world.getMarketStock(product), internals) === 0
      };
    });

  const goodIds = new Set([
    ...Object.keys(company.getStockAt(world.id)),
    ...company.getHeldGoods(world.id),
    ...Object.keys(player.companyCargo || {}),
    ...Object.keys(player.cargo || {}),
    ...buildings.map(building => building.product)
  ]);
  const goods = [...goodIds]
    .filter(goodName => goodsData?.[goodName])
    .map(goodName => ({
      goodName,
      label: goodsData[goodName].label || goodName,
      stock: company.getStock(world.id, goodName),
      held: company.isHeld(world.id, goodName),
      companyCargo: player.getCompanyCargoQuantity(goodName),
      playerCargo: player.getCargoQuantity(goodName)
    }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return {
    success: true,
    objectId: world.id,
    objectName: world.name,
    companyName: company.name,
    capacity: storageCapacity(world, buildingsData),
    used: company.getStockTotal(world.id),
    cargoSpaceLeft: game.getMarket().cargoSpaceLeft(player),
    goods,
    buildings
  };
}

/**
 * Hold a good's output at the player's current world, or stop holding it (D-95). Takes effect from the next day.
 * @param {Object} game - The game.
 * @param {string} goodName - Good id.
 * @param {boolean} held - True to hold.
 * @returns {{success: true, message: string, held: boolean}|{success: false, reason: string}} Result.
 * @example
 * setStockHold(game, 'wheat', true);
 */
function setStockHold(game, goodName, held) {
  const { world, company, failure } = stockWorld(game);
  if (failure) {
    return failure;
  }
  const checked = checkGood(game, goodName);
  if (checked.failure) {
    return checked.failure;
  }
  const hold = held === true;
  company.setHeld(world.id, goodName, hold);
  return {
    success: true,
    held: hold,
    message: game.getMessage(`company_stock.results.${hold ? 'hold_on' : 'hold_off'}`,
      resultVars(world, company, checked.good, goodName), '')
  };
}

/**
 * Load the company's goods from its stock at the player's current world into the hold (D-67, D-96). Free.
 * @param {Object} game - The game.
 * @param {string} goodName - Good id.
 * @param {number} quantity - Whole units, more than 0.
 * @returns {{success: true, message: string}|{success: false, reason: string}} Result.
 * @example
 * loadCompanyStock(game, 'wheat', 60);
 */
function loadCompanyStock(game, goodName, quantity) {
  const { world, company, failure } = stockWorld(game);
  if (failure) {
    return failure;
  }
  const checked = checkGood(game, goodName, quantity);
  if (checked.failure) {
    return checked.failure;
  }
  const available = company.getStock(world.id, goodName);
  if (available < quantity) {
    return refuse(game, 'insufficient_stock', { available });
  }
  const market = game.getMarket();
  const player = game.getPlayer();
  const cargoNeeded = market.calculateGoodMass(checked.good, quantity);
  const availableSpace = market.cargoSpaceLeft(player);
  if (cargoNeeded > availableSpace) {
    return refuse(game, 'insufficient_cargo_space', {
      cargoNeeded: cargoNeeded.toFixed(2), availableSpace: availableSpace.toFixed(2)
    });
  }
  company.removeStock(world.id, goodName, quantity);
  player.addCompanyCargo(goodName, quantity);
  return {
    success: true,
    message: game.getMessage('company_stock.results.loaded', resultVars(world, company, checked.good, goodName, quantity), '')
  };
}

/**
 * Unload goods from the hold into the company's stock at the player's current world, within its storage. Free.
 * `source` 'company' unloads the company's own cargo (D-67); 'player' puts the player's own goods into the
 * company's stock, an investment in kind (D-96). Either way no money moves.
 * @param {Object} game - The game.
 * @param {string} goodName - Good id.
 * @param {number} quantity - Whole units, more than 0.
 * @param {'company'|'player'} [source='company'] - Whose cargo to unload.
 * @returns {{success: true, message: string}|{success: false, reason: string}} Result.
 * @example
 * unloadToCompanyStock(game, 'wheat', 60);
 * unloadToCompanyStock(game, 'chemicals', 10, 'player');
 */
function unloadToCompanyStock(game, goodName, quantity, source = 'company') {
  const { world, company, failure } = stockWorld(game);
  if (failure) {
    return failure;
  }
  const checked = checkGood(game, goodName, quantity);
  if (checked.failure) {
    return checked.failure;
  }
  const player = game.getPlayer();
  const own = source === 'player';
  const available = own ? player.getCargoQuantity(goodName) : player.getCompanyCargoQuantity(goodName);
  if (available < quantity) {
    return refuse(game, 'insufficient_cargo', { available });
  }
  const room = stockRoom(company, world, game.getBuildingsData());
  if (room < quantity) {
    return refuse(game, 'insufficient_storage', { room });
  }
  if (own) {
    player.removeCargo(goodName, quantity);
  } else {
    player.removeCompanyCargo(goodName, quantity);
  }
  company.addStock(world.id, goodName, quantity);
  return {
    success: true,
    message: game.getMessage(`company_stock.results.${own ? 'invested' : 'unloaded'}`,
      resultVars(world, company, checked.good, goodName, quantity), '')
  };
}

/**
 * Sell the company's goods from the hold at the market the player is docked at or landed on, any world's, the
 * credits paid to the player's company (D-96).
 * @param {Object} game - The game.
 * @param {number} stellarObjectId - The market's world.
 * @param {string} goodName - Good id.
 * @param {number} quantity - Whole units, more than 0.
 * @returns {{success: boolean, reason?: string, message: string, total?: number}} The market's result.
 * @example
 * sellCompanyCargo(game, 1, 'wheat', 60);
 */
function sellCompanyCargo(game, stellarObjectId, goodName, quantity) {
  const player = game.getPlayer();
  const company = player?.corporation;
  if (!company) {
    const failure = refuse(game, 'no_company');
    return { ...failure, message: failure.reason };
  }
  return game.getMarket().sellCompanyCargo(player, company, stellarObjectId, goodName, quantity);
}

module.exports = {
  getCompanyStockState,
  setStockHold,
  loadCompanyStock,
  unloadToCompanyStock,
  sellCompanyCargo
};
