/**
 * Building at the player's current world: the build menu's options, construction, and setting what a
 * production building makes (D-50). Each function takes the game as its first argument; the `Game` methods of
 * the same names delegate here.
 */

const { createConstructionPayment } = require('./economy/companyFinance');

/**
 * The world the player is docked at or landed on, if they control it; otherwise a localized refusal.
 * @param {Object} game - The game.
 * @returns {{world: Object}|{failure: {success: false, reason: string}}} The world, or why not.
 * @example
 * const { world, failure } = controlledLocalWorld(game);
 */
function controlledLocalWorld(game) {
  const world = game.getCurrentLocalObject();
  if (!world) {
    return {
      failure: {
        success: false,
        reason: game.getMessage('construction.reasons.not_docked_or_landed', {}, 'You must be docked or landed to build')
      }
    };
  }
  if (!game.getPlayer()?.controlsStellarObject(world, game.getCorporations())) {
    return {
      failure: {
        success: false,
        reason: game.getMessage('construction.reasons.not_controlled', {}, 'You do not control this stellar object')
      }
    };
  }
  return { world };
}

/**
 * Queue construction of a building at the player's current world, paid by the company that controls it.
 * @param {Object} game - The game.
 * @param {string} buildingType - Building type from buildings.json.
 * @param {string} [product] - What a production building will make (D-50); its first product when omitted.
 * @returns {Object} Build result from `StellarObject.constructBuilding()`, plus `objectId` on success.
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
    company: world.findControllingCorporation(game.getPlayer(), game.getCorporations()),
    player: game.getPlayer(),
    galaxy: game.getGalaxy(),
    getMessage: (messageKey, vars = {}, fallback = '') => game.getMessage(messageKey, vars, fallback)
  });
  const options = product === undefined || product === null ? {} : { product };
  const buildResult = world.constructBuilding(buildingType, game.getBuildingsData(), payment, {
    goodsData: game.getMarket().getGoodsData(),
    internals: game.getInternals()
  }, options);
  if (!buildResult.success) {
    return buildResult;
  }
  return { ...buildResult, objectId: world.id };
}

/**
 * Set what a built production building at the player's current world makes, from the next day (D-50).
 * @param {Object} game - The game.
 * @param {string} buildingType - Building type from buildings.json.
 * @param {string} product - Good id, one of the building's `products`.
 * @returns {{success: true, message: string, buildingType: string, product: string, objectId: number}|
 *   {success: false, reason: string}} The result, with localized text either way.
 * @example
 * const result = setBuildingProductAtCurrentObject(game, 'Farm', 'cotton');
 */
function setBuildingProductAtCurrentObject(game, buildingType, product) {
  const { world, failure } = controlledLocalWorld(game);
  if (failure) {
    return failure;
  }

  const buildingsData = game.getBuildingsData();
  const buildingLabel = buildingsData?.[buildingType]?.label || buildingType;
  const result = world.setBuildingProduct(buildingType, product, buildingsData);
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
    buildingType,
    product,
    objectId: world.id,
    message: game.getMessage('construction.product_set', { buildingType: buildingLabel, productLabel, objectName: world.name },
      `${buildingLabel} will make ${productLabel} from tomorrow`)
  };
}

/**
 * Buildings that can be built at the player's current world, with their costs and products. Empty when the
 * player isn't at a world they control.
 * @param {Object} game - The game.
 * @returns {Object[]} Build options from `StellarObject.getBuildableBuildingOptions()`.
 * @example
 * const options = getBuildableBuildingsForCurrentObject(game);
 */
function getBuildableBuildingsForCurrentObject(game) {
  const { world, failure } = controlledLocalWorld(game);
  if (failure) {
    return [];
  }
  return world.getBuildableBuildingOptions(game.getBuildingsData(), game.getMarket().getGoodsData(), game.getInternals());
}

module.exports = {
  buildBuildingAtCurrentObject,
  setBuildingProductAtCurrentObject,
  getBuildableBuildingsForCurrentObject
};
