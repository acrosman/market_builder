/**
 * Construction rules (D-73): what a world may build, building and paying for it, starting buildings, the build
 * menu's options, and setting what a building makes (D-50). A world's buildings themselves are kept by
 * `WorldBuildings` (src/buildings.js). The player's builds and switches go through `src/orders.js` (M1.8), which
 * uses these rules when an order is placed and when it lands. A Factory's "product" is the recipe it runs (M2.3,
 * `buildingChoices()` in src/economy/factories.js).
 */

const { createConstructionPayment } = require('./economy/companyFinance');
const { quotePurchase } = require('./pricing');
const { maxPerWorld } = require('./buildings');
const { buildingChoices, instanceRecipe, projectedMargin } = require('./economy/factories');
const { experienceDays, describeExperience, switchedExperience } = require('./economy/factoryExperience');

/**
 * What a building makes when it was set to `chosen`: that, if it is still one of its choices, otherwise its first
 * choice; null for a building that makes nothing.
 * @param {string[]} choices - From `buildingChoices()`.
 * @param {string|null} [chosen] - The product or recipe it was set to.
 * @returns {string|null} Good id or recipe id.
 * @example
 * resolveChoice(['wheat', 'cotton'], 'cotton'); // 'cotton'
 */
function resolveChoice(choices, chosen) {
  if (choices.length === 0) return null;
  return choices.includes(chosen) ? chosen : choices[0];
}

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
 * construction, and builds ordered but still on their way (M1.8), count toward both limits.
 * @param {Object} world - Stellar object.
 * @param {string} buildingType - Building type from buildings.json.
 * @param {Object} buildingsData - Building definitions from buildings.json.
 * @param {string[]} [pendingTypes=[]] - Building types on order for this world (`pendingBuildTypes()`).
 * @returns {{key: string, vars: Object, fallback: string}|null} The refusal as a message, or null.
 * @example
 * const refusal = buildRefusal(world, 'Farm', buildingsData);
 */
function buildRefusal(world, buildingType, buildingsData, pendingTypes = []) {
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
  const pendingOfType = pendingTypes.filter(type => type === buildingType).length;
  if (world.buildings.count(buildingType) + pendingOfType >= max) {
    return {
      key: 'construction.reasons.type_limit_reached',
      vars: { buildingType: label, max },
      fallback: `This world already has as many ${label} buildings as it can hold (${max})`
    };
  }
  const slots = world.getBuildingSlots();
  const used = slots.used + pendingTypes.length;
  const { limit } = slots;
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
 * The refusal when the payers can't cover a build.
 * @param {Function} [getMessage] - Message resolver.
 * @param {number} requiredCredits - The whole cost.
 * @param {number} availableCredits - What the company and the player hold together.
 * @returns {{success: false, reason: string}} The refusal.
 * @example
 * return insufficientCredits(payment.getMessage, 1200, 300);
 */
function insufficientCredits(getMessage, requiredCredits, availableCredits) {
  return {
    success: false,
    reason: localize(getMessage, 'construction.reasons.insufficient_building_credits',
      { requiredCredits, availableCredits },
      `Not enough credits to build here. Need ${requiredCredits} cr, have ${availableCredits} cr`)
  };
}

/**
 * Work out what one more building would cost now, checking it may be built here, without changing anything: the
 * build credits plus the build-cost goods, priced through `quotePurchase()` at the current market price, with any
 * shortfall imported from the galaxy (D-42). Says nothing about who can afford it.
 * @param {Object} world - Stellar object.
 * @param {string} buildingType - Building type from buildings.json.
 * @param {Object} buildingsData - Building definitions from buildings.json.
 * @param {Object} [pricing={}] - `{ goodsData, internals, recipes }` for pricing the build-cost goods; `recipes`
 *   gives a Factory's choices (M2.3).
 * @param {Object} [options={}] - Options.
 * @param {string} [options.product] - What a production building will make: one of its `products`, or for a
 *   Factory one of its recipes; the first when omitted (D-50).
 * @param {string[]} [options.pendingTypes] - Building types on order for this world, for the limits (M1.8).
 * @param {Function} [options.getMessage] - Message resolver, for a refusal.
 * @returns {Object} `{ success: true, label, product, ticks, buildCredits, purchase, toWorld, toGalaxy, total }`
 *   (`purchase` from `quotePurchase()`; `toWorld` is build credits plus local goods, `toGalaxy` the imports), or
 *   `{ success: false, reason }`.
 * @example
 * const { total } = quoteConstruction(world, 'Farm', buildingsData, { goodsData, internals, recipes });
 */
function quoteConstruction(world, buildingType, buildingsData, pricing = {}, options = {}) {
  const { getMessage } = options;
  const refusal = buildRefusal(world, buildingType, buildingsData, options.pendingTypes);
  if (refusal) {
    return { success: false, reason: localize(getMessage, refusal.key, refusal.vars, refusal.fallback) };
  }

  const buildingData = buildingsData[buildingType];
  const label = buildingData.label || buildingType;
  const products = buildingChoices(buildingType, buildingData, pricing.recipes);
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
  return {
    success: true,
    label,
    product,
    ticks: buildCost.ticks,
    buildCredits,
    purchase,
    toWorld: buildCredits + purchase.localTotal,
    toGalaxy: purchase.importTotal,
    total: buildCredits + purchase.total
  };
}

/**
 * Take a quoted build's local goods off the world's market.
 * @param {Object} world - Stellar object.
 * @param {{purchases: Object[]}} purchase - From `quotePurchase()`.
 * @returns {Object<string, number>} The units taken, by good id.
 * @example
 * const localGoods = takeBuildGoods(world, quote.purchase); // { refinedMetal: 5 }
 */
function takeBuildGoods(world, purchase) {
  const taken = {};
  purchase.purchases.forEach(({ goodName, localQuantity }) => {
    if (localQuantity > 0) {
      world.adjustMarketStock(goodName, -localQuantity);
      taken[goodName] = localQuantity;
    }
  });
  return taken;
}

/**
 * Queue a building at a world and pay for it at the price `quoteConstruction()` gives now. Build credits and local
 * goods are paid to the world's wallet, imports to the galaxy.
 * @param {Object} world - Stellar object.
 * @param {string} buildingType - Building type from buildings.json.
 * @param {Object} buildingsData - Building definitions from buildings.json.
 * @param {Object} [payment={}] - Who pays: `{ availableCredits, pay({ world, toWorld, toGalaxy }), getMessage }`,
 *   from `createConstructionPayment()` in `src/economy/companyFinance.js`.
 * @param {Object} [pricing={}] - `{ goodsData, internals, recipes }`, as for `quoteConstruction()`.
 * @param {Object} [options={}] - `{ product, pendingTypes }`, as for `quoteConstruction()`.
 * @returns {Object} `{ success: true, buildingId, buildingType, buildingLabel, product, ticksRemaining, goodsCost,
 *   importCost, totalCost }` (totalCost is build credits plus goods; product null for a building that makes
 *   nothing), or `{ success: false, reason }`.
 * @example
 * const result = constructBuilding(world, 'Farm', buildingsData, payment, { goodsData, internals }, { product: 'cotton' });
 */
function constructBuilding(world, buildingType, buildingsData, payment = {}, pricing = {}, options = {}) {
  const getMessage = payment?.getMessage;
  const quoted = quoteConstruction(world, buildingType, buildingsData, pricing, { ...options, getMessage });
  if (!quoted.success) {
    return quoted;
  }

  const { label, product, ticks, purchase, toWorld, toGalaxy, total } = quoted;
  const availableCredits = Number(payment?.availableCredits || 0);
  if (availableCredits < total) {
    return insufficientCredits(getMessage, total, availableCredits);
  }

  const entry = world.buildings.enqueue(buildingType, { label, ticks, product });
  const paid = typeof payment?.pay === 'function' && payment.pay({ world, toWorld, toGalaxy });
  if (!paid) {
    world.buildings.cancel(entry.id);
    return insufficientCredits(getMessage, total, availableCredits);
  }
  takeBuildGoods(world, purchase);

  return {
    success: true,
    buildingId: entry.id,
    buildingType,
    buildingLabel: label,
    product,
    ticksRemaining: ticks,
    goodsCost: purchase.total,
    importCost: purchase.importTotal,
    totalCost: total
  };
}

/**
 * Give a world a finished building at no cost and with no construction time, as in a new company's starting
 * package. Follows the construction rules: supported here, under the type and world limits. A production
 * building makes its first product (a Factory runs its first recipe).
 * @param {Object} world - Stellar object.
 * @param {string} buildingType - Building type from buildings.json.
 * @param {Object} buildingsData - Building definitions from buildings.json.
 * @param {Object} [recipes={}] - recipes.json, for a Factory's first recipe.
 * @returns {boolean} True if the building was added.
 * @example
 * grantBuilding(homeWorld, 'Farm', buildingsData); // true
 */
function grantBuilding(world, buildingType, buildingsData, recipes = {}) {
  if (buildRefusal(world, buildingType, buildingsData)) {
    return false;
  }
  const choices = buildingChoices(buildingType, buildingsData[buildingType], recipes);
  world.buildings.add(buildingType, { product: resolveChoice(choices) });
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
 * Describe a Factory's recipes for the recipe picker (M2.3): each recipe's id (as `goodName`, the picker's value)
 * and label, with what one run uses and makes, the runs a day on this world, and the projected margin a day at
 * today's prices (`projectedMargin()`).
 * @param {Object} world - Stellar object.
 * @param {string[]} recipeIds - From `buildingChoices()`.
 * @param {Object} buildingData - The Factory's definition.
 * @param {Object} recipes - recipes.json.
 * @param {Object} goodsData - Goods catalog.
 * @param {Object} internals - Parsed game_internals.json.
 * @returns {{goodName: string, label: string, recipe: {inputs: Object[], outputs: Object[], runsPerDay: number,
 *   perDay: number}}[]} Labelled recipes; `inputs` and `outputs` are `{ goodName, label, quantity }`.
 * @example
 * labelRecipes(farmWorld, ['flour'], buildingsData.Factory, recipes, goodsData, internals)[0].recipe.runsPerDay; // 30
 */
function labelRecipes(world, recipeIds, buildingData, recipes, goodsData, internals) {
  const list = (quantities) => Object.entries(quantities || {}).map(([goodName, quantity]) => ({
    goodName,
    label: goodsData?.[goodName]?.label || goodName,
    quantity
  }));
  return recipeIds.map((recipeId) => {
    const recipe = recipes[recipeId];
    return {
      goodName: recipeId,
      label: recipe.label || recipeId,
      recipe: {
        inputs: list(recipe.inputs),
        outputs: list(recipe.outputs),
        ...projectedMargin(world, recipe, buildingData, goodsData, internals)
      }
    };
  });
}

/**
 * What each recipe would do in one finished Factory (M2.6): its runs and projected margin a day with the experience
 * the Factory would have on that recipe, which a switch may cut (D-124).
 * @param {Object} world - Stellar object.
 * @param {Object} instance - The Factory.
 * @param {string[]} recipeIds - From `buildingChoices()`.
 * @param {Object} buildingData - The Factory's definition.
 * @param {Object} recipes - recipes.json.
 * @param {Object} goodsData - Goods catalog.
 * @param {Object} internals - Parsed game_internals.json.
 * @returns {Object<string, {runsPerDay: number, perDay: number, stage: number, bonusPercent: number}>} By recipe id.
 * @example
 * recipeOutlook(world, factory, ['chemicals', 'chemicalsFromGas'], buildingData, recipes, goodsData, internals)
 *   .chemicalsFromGas.stage; // one less than the Factory's stage on chemicals
 */
function recipeOutlook(world, instance, recipeIds, buildingData, recipes, goodsData, internals) {
  return Object.fromEntries(recipeIds.map((recipeId) => {
    const after = recipeId === instance.product
      ? { experienceDays: experienceDays(instance) }
      : switchedExperience(instance, recipeId, recipes, internals);
    const { stage, bonusPercent } = describeExperience(after.experienceDays, internals);
    return [recipeId, {
      ...projectedMargin(world, recipes[recipeId], buildingData, goodsData, internals, after), stage, bonusPercent
    }];
  }));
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
 * @param {Object} [recipes={}] - recipes.json: a Factory's `products` are its recipes, each with a `recipe`
 *   description (`labelRecipes()`, M2.3).
 * @param {string[]} [pendingTypes=[]] - Building types on order for this world (M1.8), counted in `count` and the
 *   limits but not listed in `instances`.
 * @returns {Object[]} One option per supported type: `{ type, label, buildCost, goodsCost, goodsTotal,
 *   goodsImportTotal, image, data, products, count, maxPerWorld, canBuild, refusal, instances }`. `goodsTotal`
 *   is what the build-cost goods cost now (local market plus imports) and `goodsImportTotal` the imported part,
 *   both null only when a cost names an unknown good. `instances` are `{ id, number, product, built,
 *   ticksRemaining }`, numbered from 1 within the type; a finished Factory's also have `experience`
 *   (`describeExperience()`) and `outlook` (`recipeOutlook()`, M2.6).
 * @example
 * const options = getBuildOptions(world, buildingsData, goodsData, internals, getMessage);
 */
function getBuildOptions(world, buildingsData, goodsData = {}, internals = {}, getMessage, recipes = {},
  pendingTypes = []) {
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
      const refusal = buildRefusal(world, buildingType, buildingsData, pendingTypes);
      const choices = buildingChoices(buildingType, buildingData, recipes);
      const isFactory = Number(buildingData.manufactorUnits) > 0 && choices.length > 0 &&
        Boolean(recipes[choices[0]]);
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
        products: isFactory
          ? labelRecipes(world, choices, buildingData, recipes, goodsData, internals)
          : labelProducts(choices, goodsData),
        count: ofType.length + pendingTypes.filter(type => type === buildingType).length,
        maxPerWorld: maxPerWorld(buildingData),
        canBuild: refusal === null,
        refusal: refusal ? localize(getMessage, refusal.key, refusal.vars, refusal.fallback) : null,
        instances: ofType.map((entry, index) => ({
          id: entry.id,
          number: index + 1,
          product: isFactory
            ? (instanceRecipe(entry, recipes) ? entry.product : null)
            : resolveChoice(choices, entry.product),
          built: entry.built,
          ticksRemaining: entry.built ? 0 : entry.ticksRemaining,
          ...(isFactory && entry.built ? {
            experience: describeExperience(experienceDays(entry), internals),
            outlook: recipeOutlook(world, entry, choices, buildingData, recipes, goodsData, internals)
          } : {})
        }))
      };
    });
}

/**
 * Whether a finished building can be set to make something: it is built here, and the product (a good, or a
 * Factory's recipe) is one of its choices.
 * @param {Object} world - Stellar object.
 * @param {number} buildingId - Instance id.
 * @param {string} product - Good id or recipe id.
 * @param {Object} buildingsData - Building definitions from buildings.json.
 * @param {Object} [recipes={}] - recipes.json, for a Factory's choices.
 * @returns {{success: boolean, reason?: string, buildingType: (string|null)}} Reason `not_built` or
 *   `invalid_product` when it can't.
 * @example
 * checkBuildingProduct(homeWorld, 1, 'cotton', buildingsData); // { success: true, buildingType: 'Farm' }
 */
function checkBuildingProduct(world, buildingId, product, buildingsData, recipes = {}) {
  const instance = world.buildings.get(buildingId);
  if (!instance) {
    return { success: false, reason: 'not_built', buildingType: null };
  }
  if (!buildingChoices(instance.type, buildingsData?.[instance.type], recipes).includes(product)) {
    return { success: false, reason: 'invalid_product', buildingType: instance.type };
  }
  return { success: true, buildingType: instance.type };
}

/**
 * Set what a finished production building makes, or the recipe a Factory runs, from the next daily cycle (D-50,
 * M2.3). Switching keeps any fraction of a unit (or run) already made; it counts toward the new one. A Factory
 * loses experience: one stage when the new recipe makes the same goods, all of it otherwise (M2.6, D-124).
 * @param {Object} world - Stellar object.
 * @param {number} buildingId - Instance id.
 * @param {string} product - Good id, one of the building's `products`, or a Factory's recipe id.
 * @param {Object} buildingsData - Building definitions from buildings.json.
 * @param {Object} [recipes={}] - recipes.json, for a Factory's choices.
 * @param {Object} [internals={}] - Parsed game_internals.json, for a Factory's experience stages.
 * @returns {{success: true, buildingType: string, product: string}|{success: false, reason: string,
 *   buildingType: (string|null)}} Reason `not_built` or `invalid_product`.
 * @example
 * setBuildingProduct(homeWorld, 1, 'cotton', buildingsData); // { success: true, buildingType: 'Farm', product: 'cotton' }
 */
function setBuildingProduct(world, buildingId, product, buildingsData, recipes = {}, internals = {}) {
  const check = checkBuildingProduct(world, buildingId, product, buildingsData, recipes);
  if (!check.success) {
    return check;
  }
  const instance = world.buildings.get(buildingId);
  if (instance.product !== product && recipes[product]?.building === instance.type) {
    world.buildings.setExperience(buildingId, switchedExperience(instance, product, recipes, internals));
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
 * What pricing a build needs from the game.
 * @param {Object} game - The game.
 * @returns {{goodsData: Object, internals: Object, recipes: Object}} The `pricing` argument of
 *   `quoteConstruction()` and `constructBuilding()`.
 * @example
 * const quoted = quoteConstruction(world, 'Farm', game.getBuildingsData(), buildPricing(game));
 */
function buildPricing(game) {
  return { goodsData: game.getMarket().getGoodsData(), internals: game.getInternals(), recipes: game.getRecipes() };
}

/**
 * Who pays for the player's builds at a world: the company that controls it, topped up from the player's credits.
 * @param {Object} game - The game.
 * @param {Object} world - A world the player controls.
 * @returns {Object} Payment from `createConstructionPayment()`.
 * @example
 * const payment = buildPayment(game, world);
 */
function buildPayment(game, world) {
  return createConstructionPayment({
    money: game.getMoney(),
    company: findControllingCorporation(world, game.getPlayer(), game.getCorporations()),
    player: game.getPlayer(),
    galaxy: game.getGalaxy(),
    getMessage: messagesOf(game)
  });
}

/**
 * Turn a refusal from `checkBuildingProduct()` into a localized result.
 * @param {Object} game - The game.
 * @param {{reason: string, buildingType: (string|null)}} check - The refusal.
 * @returns {{success: false, reason: string}} Localized refusal.
 * @example
 * return switchRefusal(game, check);
 */
function switchRefusal(game, check) {
  const buildingType = game.getBuildingsData()?.[check.buildingType]?.label || check.buildingType || '';
  return {
    success: false,
    reason: game.getMessage(`construction.reasons.product_${check.reason}`, { buildingType },
      'That building cannot make that')
  };
}

/**
 * Set what one finished building at a world makes, from the next day (D-50, D-72), and say so. The caller has
 * checked who controls the world (`src/orders.js`).
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @param {number} buildingId - Instance id at this world.
 * @param {string} product - Good id, one of the building's `products`, or a Factory's recipe id (M2.3).
 * @returns {{success: true, message: string, buildingId: number, buildingType: string, product: string,
 *   objectId: number}|{success: false, reason: string}} The result, with localized text either way.
 * @example
 * const { message } = switchBuilding(game, world, 1, 'cotton');
 */
function switchBuilding(game, world, buildingId, product) {
  const buildingsData = game.getBuildingsData();
  const recipes = game.getRecipes();
  const internals = game.getInternals();
  const stageNow = () => describeExperience(experienceDays(world.buildings.get(buildingId)), internals).stage;
  const stageBefore = stageNow();
  const result = setBuildingProduct(world, buildingId, product, buildingsData, recipes, internals);
  if (!result.success) {
    return switchRefusal(game, result);
  }
  const buildingLabel = buildingsData?.[result.buildingType]?.label || result.buildingType;

  const recipe = recipes[product];
  if (recipe && recipe.building === result.buildingType) {
    const stage = stageNow();
    const vars = { buildingType: buildingLabel, recipeLabel: recipe.label || product, objectName: world.name,
      stageBefore, stage };
    return {
      success: true,
      buildingId,
      buildingType: result.buildingType,
      product,
      objectId: world.id,
      message: game.getMessage(stage < stageBefore ? 'construction.recipe_set_experience' : 'construction.recipe_set', vars,
        `${buildingLabel} will run ${recipe.label || product} from tomorrow`)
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
 * The build menu's options at a world, counting builds still on their way to it.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @returns {Object[]} Options from `getBuildOptions()`.
 * @example
 * const options = buildOptionsAt(game, world);
 */
function buildOptionsAt(game, world) {
  const { goodsData, internals, recipes } = buildPricing(game);
  return getBuildOptions(world, game.getBuildingsData(), goodsData, internals, messagesOf(game), recipes,
    game.getOrders().pendingBuildTypes(world.id));
}

/**
 * The build menu's options at the player's current world. Empty when the player isn't at a world they control.
 * @param {Object} game - The game.
 * @returns {Object[]} Options from `getBuildOptions()`.
 * @example
 * const options = getBuildableBuildingsForCurrentObject(game);
 */
function getBuildableBuildingsForCurrentObject(game) {
  const { world, failure } = controlledLocalWorld(game);
  return failure ? [] : buildOptionsAt(game, world);
}

module.exports = {
  supportsBuilding,
  buildRefusal,
  findControllingCorporation,
  controlledLocalWorld,
  insufficientCredits,
  quoteConstruction,
  takeBuildGoods,
  constructBuilding,
  grantBuilding,
  getBuildOptions,
  checkBuildingProduct,
  setBuildingProduct,
  messagesOf,
  buildPricing,
  buildPayment,
  switchRefusal,
  switchBuilding,
  buildOptionsAt,
  getBuildableBuildingsForCurrentObject
};
