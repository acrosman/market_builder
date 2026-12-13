/**
 * Construction rules (D-73): what a world may build, building and paying for it, starting buildings, the build
 * menu's options, and setting what a building makes (D-50). A world's buildings themselves are kept by
 * `WorldBuildings` (src/buildings.js). The `...AtCurrentObject` functions are the player's actions at the world
 * they are docked at or landed on; the `Game` methods of the same names delegate to them.
 */

const { createConstructionPayment } = require('./economy/companyFinance');
const { quotePurchase } = require('./pricing');
const { buildingProducts, resolveProduct } = require('./economy/production');
const { maxPerWorld } = require('./buildings');

/**
 * Resolve a localized message through a payment's or game's `getMessage`, or fall back to English.
 * @param {Function|undefined} getMessage - `(key, vars, fallback) => string`.
 * @param {string} messageKey - Key under game_messages.json.
 * @param {Object} vars - Template variables.
 * @param {string} fallback - English text when there is no resolver.
 * @returns {string} Message text.
 * @example
 * const reason = localize(payment.getMessage, 'construction.reasons.unknown_building_type', {}, 'Unknown building type');
 */
function localize(getMessage, messageKey, vars, fallback) {
  return typeof getMessage === 'function' ? getMessage(messageKey, vars, fallback) : fallback;
}

/**
 * Whether a world can have a building type at all: it takes buildings, the type is buildable, and the world
 * has the capability a defence building needs (`isShieldGenerator`, `isCannon`).
 * @param {Object} world - Stellar object.
 * @param {Object} buildingData - Building definition from buildings.json.
 * @returns {boolean} True when the world supports it.
 * @example
 * supportsBuilding(world, buildingsData.Mine); // true
 */
function supportsBuilding(world, buildingData) {
  if (!world?.capabilities?.buildings || !buildingData || buildingData.buildable === false) {
    return false;
  }
  if (buildingData.isShieldGenerator && !world.capabilities.shields) {
    return false;
  }
  if (buildingData.isCannon && !world.capabilities.cannons) {
    return false;
  }
  return true;
}

/**
 * Why a world can't take one more building of a type, or null when it can: the type is unknown or unsupported,
 * the world already has as many of the type as it may (D-71), or it has no room left (D-65). Buildings under
 * construction count toward both limits.
 * @param {Object} world - Stellar object.
 * @param {string} buildingType - Building type from buildings.json.
 * @param {Object} buildingsData - Building definitions from buildings.json.
 * @returns {{key: string, vars: Object, fallback: string}|null} The refusal as a message, or null.
 * @example
 * const refusal = buildRefusal(world, 'Farm', buildingsData);
 */
function buildRefusal(world, buildingType, buildingsData) {
  const buildingData = buildingsData?.[buildingType];
  if (!buildingData) {
    return { key: 'construction.reasons.unknown_building_type', vars: {}, fallback: 'Unknown building type' };
  }
  const label = buildingData.label || buildingType;
  if (!supportsBuilding(world, buildingData)) {
    return {
      key: 'construction.reasons.unsupported_building',
      vars: { buildingType: label },
      fallback: `${label} is not supported here`
    };
  }
  const max = maxPerWorld(buildingData);
  if (world.buildings.count(buildingType) >= max) {
    return {
      key: 'construction.reasons.type_limit_reached',
      vars: { buildingType: label, max },
      fallback: `This world already has as many ${label} buildings as it can hold (${max})`
    };
  }
  const { used, limit } = world.getBuildingSlots();
  if (used >= limit) {
    return {
      key: 'construction.reasons.building_limit_reached',
      vars: { used, limit },
      fallback: `No room for more buildings here (${used} of ${limit})`
    };
  }
  return null;
}

/**
 * Find the player-controlled company that should pay for construction at a world: the one that owns it by
 * name, then one that lists it among its assets.
 * @param {Object} world - Stellar object.
 * @param {Object} player - Active player.
 * @param {Object[]} corporations - All companies.
 * @returns {Object|null} The company, or null.
 * @example
 * const company = findControllingCorporation(world, game.getPlayer(), game.getCorporations());
 */
function findControllingCorporation(world, player, corporations) {
  const owned = player?.getOwnedCorporations(corporations) || [];
  return owned.find(corporation => corporation?.name && corporation.name === world.owner) ||
    owned.find(corporation => Array.isArray(corporation?.stellarObjects) &&
      corporation.stellarObjects.some(assetId => Number(assetId) === Number(world.id))) ||
    null;
}

/**
 * Turn a failed build-cost purchase into a localized message. Shortfalls are imported, so the only failure
 * left is a cost naming a good that doesn't exist (a data error).
 * @param {{vars: Object}} failure - From `quotePurchase()`.
 * @param {Object} goodsData - Goods definitions, for labels.
 * @param {Function} [getMessage] - Message resolver.
 * @returns {string} Localized reason.
 * @example
 * const reason = describePurchaseFailure({ vars: { goodName: 'unobtainium' } }, goodsData, getMessage);
 */
function describePurchaseFailure(failure, goodsData, getMessage) {
  const goodName = goodsData?.[failure.vars?.goodName]?.label || failure.vars?.goodName || '';
  return localize(getMessage, 'construction.reasons.unknown_good', { goodName },
    `Unknown building material: ${goodName}`);
}

/**
 * Queue a building at a world and pay for it: the build credits plus the build-cost goods, bought from the
 * world's own market through `quotePurchase()` at the current price, with any shortfall imported from the
 * galaxy (D-42). Build credits and local goods are paid to the world's wallet, imports to the galaxy.
 * @param {Object} world - Stellar object.
 * @param {string} buildingType - Building type from buildings.json.
 * @param {Object} buildingsData - Building definitions from buildings.json.
 * @param {Object} [payment={}] - Who pays: `{ availableCredits, pay({ world, toWorld, toGalaxy }), getMessage }`,
 *   from `createConstructionPayment()` in `src/economy/companyFinance.js`.
 * @param {Object} [pricing={}] - `{ goodsData, internals }` for pricing the build-cost goods.
 * @param {Object} [options={}] - Options.
 * @param {string} [options.product] - What a production building will make; one of its `products`, the first
 *   when omitted (D-50).
 * @returns {Object} `{ success: true, buildingId, buildingType, buildingLabel, product, ticksRemaining, goodsCost,
 *   importCost, totalCost }` (totalCost is build credits plus goods; product null for a building that makes
 *   nothing), or `{ success: false, reason }`.
 * @example
 * const result = constructBuilding(world, 'Farm', buildingsData, payment, { goodsData, internals }, { product: 'cotton' });
 */
function constructBuilding(world, buildingType, buildingsData, payment = {}, pricing = {}, options = {}) {
  const getMessage = payment?.getMessage;
  const refusal = buildRefusal(world, buildingType, buildingsData);
  if (refusal) {
    return { success: false, reason: localize(getMessage, refusal.key, refusal.vars, refusal.fallback) };
  }

  const buildingData = buildingsData[buildingType];
  const label = buildingData.label || buildingType;
  const products = buildingProducts(buildingData);
  const product = products.length > 0 ? (options.product ?? products[0]) : null;
  if (product !== null && !products.includes(product)) {
    return {
      success: false,
      reason: localize(getMessage, 'construction.reasons.invalid_product', { buildingType: label },
        `${label} can't make that`)
    };
  }

  const buildCost = buildingData.buildCost || {};
  if (!(buildCost.ticks > 0)) {
    return {
      success: false,
      reason: localize(getMessage, 'construction.reasons.unknown_building_type', {}, 'Unknown building type')
    };
  }
  const purchase = quotePurchase(world, buildCost.goods || {}, pricing.goodsData, pricing.internals);
  if (!purchase.success) {
    return { success: false, reason: describePurchaseFailure(purchase, pricing.goodsData, getMessage) };
  }

  // TODO(D-41): `buildingCredits` stays in stellarObjects.json unused; decide whether it becomes a subsidy.
  const buildCredits = Number(buildCost.credits || 0);
  const requiredCredits = buildCredits + purchase.total;
  const availableCredits = Number(payment?.availableCredits || 0);
  const insufficientCredits = () => ({
    success: false,
    reason: localize(getMessage, 'construction.reasons.insufficient_building_credits',
      { requiredCredits, availableCredits },
      `Not enough credits to build here. Need ${requiredCredits} cr, have ${availableCredits} cr`)
  });
  if (availableCredits < requiredCredits) {
    return insufficientCredits();
  }

  const entry = world.buildings.enqueue(buildingType, { label, ticks: buildCost.ticks, product });
  const paid = typeof payment?.pay === 'function' && payment.pay({
    world,
    toWorld: buildCredits + purchase.localTotal,
    toGalaxy: purchase.importTotal
  });
  if (!paid) {
    world.buildings.cancel(entry.id);
    return insufficientCredits();
  }

  purchase.purchases.forEach(({ goodName, localQuantity }) => {
    if (localQuantity > 0) {
      world.adjustMarketStock(goodName, -localQuantity);
    }
  });

  return {
    success: true,
    buildingId: entry.id,
    buildingType,
    buildingLabel: label,
    product,
    ticksRemaining: buildCost.ticks,
    goodsCost: purchase.total,
    importCost: purchase.importTotal,
    totalCost: requiredCredits
  };
}

/**
 * Give a world a finished building at no cost and with no construction time, as in a new company's starting
 * package. Follows the construction rules: supported here, under the type and world limits. A production
 * building makes its first product.
 * @param {Object} world - Stellar object.
 * @param {string} buildingType - Building type from buildings.json.
 * @param {Object} buildingsData - Building definitions from buildings.json.
 * @returns {boolean} True if the building was added.
 * @example
 * grantBuilding(homeWorld, 'Farm', buildingsData); // true
 */
function grantBuilding(world, buildingType, buildingsData) {
  if (buildRefusal(world, buildingType, buildingsData)) {
    return false;
  }
  world.buildings.add(buildingType, { product: resolveProduct(buildingsData[buildingType]) });
  return true;
}

/**
 * Label a product list for the interface.
 * @param {string[]} goodNames - Good ids.
 * @param {Object} goodsData - Goods definitions.
 * @returns {{goodName: string, label: string}[]} Labelled products.
 * @example
 * labelProducts(['wheat'], goodsData); // [{ goodName: 'wheat', label: 'Wheat' }]
 */
function labelProducts(goodNames, goodsData) {
  return goodNames.map(goodName => ({ goodName, label: goodsData?.[goodName]?.label || goodName }));
}

/**
 * The build menu for a world: each building type it supports, with its cost now, how many are here against the
 * type limit, whether one more can be built and why not, and each building of the type (finished or under
 * construction) with what it makes (D-72).
 * @param {Object} world - Stellar object.
 * @param {Object} buildingsData - Building definitions from buildings.json.
 * @param {Object} [goodsData={}] - Goods definitions, for labels and prices.
 * @param {Object} [internals={}] - Parsed game_internals.json, for pricing.
 * @param {Function} [getMessage] - Message resolver, for the refusal text.
 * @returns {Object[]} One option per supported type: `{ type, label, buildCost, goodsCost, goodsTotal,
 *   goodsImportTotal, image, data, products, count, maxPerWorld, canBuild, refusal, instances }`. `goodsTotal`
 *   is what the build-cost goods cost now (local market plus imports) and `goodsImportTotal` the imported part,
 *   both null only when a cost names an unknown good. `instances` are `{ id, number, product, built,
 *   ticksRemaining }`, numbered from 1 within the type.
 * @example
 * const options = getBuildOptions(world, buildingsData, goodsData, internals, getMessage);
 */
function getBuildOptions(world, buildingsData, goodsData = {}, internals = {}, getMessage) {
  if (!buildingsData || !world?.capabilities?.buildings) {
    return [];
  }
  const finished = world.buildings.list();
  const queued = world.buildings.queued();

  return Object.entries(buildingsData)
    .filter(([, buildingData]) => supportsBuilding(world, buildingData))
    .map(([buildingType, buildingData]) => {
      const requiredGoods = buildingData.buildCost?.goods || {};
      const purchase = quotePurchase(world, requiredGoods, goodsData, internals);
      const refusal = buildRefusal(world, buildingType, buildingsData);
      const ofType = [
        ...finished.filter(entry => entry.type === buildingType).map(entry => ({ ...entry, built: true })),
        ...queued.filter(entry => entry.type === buildingType).map(entry => ({ ...entry, built: false }))
      ];
      return {
        type: buildingType,
        label: buildingData.label || buildingType,
        buildCost: buildingData.buildCost,
        goodsCost: Object.entries(requiredGoods).map(([goodName, quantity]) => ({
          goodName,
          label: goodsData?.[goodName]?.label || goodName,
          quantity
        })),
        goodsTotal: purchase.success ? purchase.total : null,
        goodsImportTotal: purchase.success ? purchase.importTotal : null,
        image: buildingData.image || '',
        data: buildingData,
        products: labelProducts(buildingProducts(buildingData), goodsData),
        count: ofType.length,
        maxPerWorld: maxPerWorld(buildingData),
        canBuild: refusal === null,
        refusal: refusal ? localize(getMessage, refusal.key, refusal.vars, refusal.fallback) : null,
        instances: ofType.map((entry, index) => ({
          id: entry.id,
          number: index + 1,
          product: resolveProduct(buildingData, entry.product),
          built: entry.built,
          ticksRemaining: entry.built ? 0 : entry.ticksRemaining
        }))
      };
    });
}

/**
 * Set what a finished production building makes, from the next daily cycle (D-50). Switching keeps any
 * fraction of a unit already made; it counts toward the new product.
 * @param {Object} world - Stellar object.
 * @param {number} buildingId - Instance id.
 * @param {string} product - Good id, one of the building's `products`.
 * @param {Object} buildingsData - Building definitions from buildings.json.
 * @returns {{success: true, buildingType: string, product: string}|{success: false, reason: string,
 *   buildingType: (string|null)}} Reason `not_built` or `invalid_product`.
 * @example
 * setBuildingProduct(homeWorld, 1, 'cotton', buildingsData); // { success: true, buildingType: 'Farm', product: 'cotton' }
 */
function setBuildingProduct(world, buildingId, product, buildingsData) {
  const instance = world.buildings.get(buildingId);
  if (!instance) {
    return { success: false, reason: 'not_built', buildingType: null };
  }
  if (!buildingProducts(buildingsData?.[instance.type]).includes(product)) {
    return { success: false, reason: 'invalid_product', buildingType: instance.type };
  }
  world.buildings.setProduct(buildingId, product);
  return { success: true, buildingType: instance.type, product };
}

/**
 * The world the player is docked at or landed on, if they control it; otherwise a localized refusal.
 * @param {Object} game - The game.
 * @param {{notLocal: string, notControlled: string}} [keys] - Message keys for the two refusals; the build
 *   wording by default.
 * @returns {{world: Object}|{failure: {success: false, reason: string}}} The world, or why not.
 * @example
 * const { world, failure } = controlledLocalWorld(game);
 */
function controlledLocalWorld(game, keys = {
  notLocal: 'construction.reasons.not_docked_or_landed',
  notControlled: 'construction.reasons.not_controlled'
}) {
  const world = game.getCurrentLocalObject();
  if (!world) {
    return {
      failure: {
        success: false,
        reason: game.getMessage(keys.notLocal, {}, 'You must be docked or landed to build')
      }
    };
  }
  if (!game.getPlayer()?.controlsStellarObject(world, game.getCorporations())) {
    return {
      failure: {
        success: false,
        reason: game.getMessage(keys.notControlled, {}, 'You do not control this stellar object')
      }
    };
  }
  return { world };
}

/**
 * A message resolver bound to the game.
 * @param {Object} game - The game.
 * @returns {Function} `(key, vars, fallback) => string`.
 * @example
 * const getMessage = messagesOf(game);
 */
function messagesOf(game) {
  return (messageKey, vars = {}, fallback = '') => game.getMessage(messageKey, vars, fallback);
}

/**
 * Queue construction of a building at the player's current world, paid by the company that controls it.
 * @param {Object} game - The game.
 * @param {string} buildingType - Building type from buildings.json.
 * @param {string} [product] - What a production building will make (D-50); its first product when omitted.
 * @returns {Object} Result from `constructBuilding()`, plus `objectId` on success.
 * @example
 * const result = buildBuildingAtCurrentObject(game, 'Farm', 'cotton');
 */
function buildBuildingAtCurrentObject(game, buildingType, product) {
  const { world, failure } = controlledLocalWorld(game);
  if (failure) {
    return failure;
  }

  const payment = createConstructionPayment({
    money: game.getMoney(),
    company: findControllingCorporation(world, game.getPlayer(), game.getCorporations()),
    player: game.getPlayer(),
    galaxy: game.getGalaxy(),
    getMessage: messagesOf(game)
  });
  const options = product === undefined || product === null ? {} : { product };
  const result = constructBuilding(world, buildingType, game.getBuildingsData(), payment, {
    goodsData: game.getMarket().getGoodsData(),
    internals: game.getInternals()
  }, options);
  return result.success ? { ...result, objectId: world.id } : result;
}

/**
 * Set what one finished building at the player's current world makes, from the next day (D-50, D-72).
 * @param {Object} game - The game.
 * @param {number} buildingId - Instance id at this world.
 * @param {string} product - Good id, one of the building's `products`.
 * @returns {{success: true, message: string, buildingId: number, buildingType: string, product: string,
 *   objectId: number}|{success: false, reason: string}} The result, with localized text either way.
 * @example
 * const result = setBuildingProductAtCurrentObject(game, 1, 'cotton');
 */
function setBuildingProductAtCurrentObject(game, buildingId, product) {
  const { world, failure } = controlledLocalWorld(game);
  if (failure) {
    return failure;
  }

  const buildingsData = game.getBuildingsData();
  const result = setBuildingProduct(world, buildingId, product, buildingsData);
  const buildingLabel = buildingsData?.[result.buildingType]?.label || result.buildingType || '';
  if (!result.success) {
    return {
      success: false,
      reason: game.getMessage(`construction.reasons.product_${result.reason}`, { buildingType: buildingLabel },
        'That building cannot make that')
    };
  }

  const productLabel = game.getMarket().getGoodsData()?.[product]?.label || product;
  return {
    success: true,
    buildingId,
    buildingType: result.buildingType,
    product,
    objectId: world.id,
    message: game.getMessage('construction.product_set', { buildingType: buildingLabel, productLabel, objectName: world.name },
      `${buildingLabel} will make ${productLabel} from tomorrow`)
  };
}

/**
 * The build menu at the player's current world. Empty when the player isn't at a world they control.
 * @param {Object} game - The game.
 * @returns {Object[]} Options from `getBuildOptions()`.
 * @example
 * const options = getBuildableBuildingsForCurrentObject(game);
 */
function getBuildableBuildingsForCurrentObject(game) {
  const { world, failure } = controlledLocalWorld(game);
  if (failure) {
    return [];
  }
  return getBuildOptions(world, game.getBuildingsData(), game.getMarket().getGoodsData(), game.getInternals(),
    messagesOf(game));
}

module.exports = {
  supportsBuilding,
  buildRefusal,
  findControllingCorporation,
  controlledLocalWorld,
  constructBuilding,
  grantBuilding,
  getBuildOptions,
  setBuildingProduct,
  buildBuildingAtCurrentObject,
  setBuildingProductAtCurrentObject,
  getBuildableBuildingsForCurrentObject
};
