/**
 * Construction rules (D-73): what a world may build, building and paying for it, starting buildings, the build
 * menu's options, and setting what a building makes (D-50). A world's buildings themselves are kept by
 * `WorldBuildings` (src/buildings.js). The `...AtCurrentObject` functions are the player's actions at the world
 * they are docked at or landed on; the `Game` methods of the same names delegate to them. A Factory's "product"
 * is the recipe it runs (M2.3, `buildingChoices()` in src/economy/factories.js).
 */

const { createConstructionPayment } = require('./economy/companyFinance');
const { quotePurchase } = require('./pricing');
const { maxPerWorld, runningBuildings } = require('./buildings');
const { buildingChoices, instanceRecipe, factoryRunsPerDay } = require('./economy/factories');
const { companyCashReserve } = require('./economy/factoryTuning');
const { isRetailCenter } = require('./economy/retail');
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
 * @param {Function} [options.getMessage] - Message resolver, for a refusal.
 * @returns {Object} `{ success: true, label, product, ticks, buildCredits, purchase, total }` (`purchase` from
 *   `quotePurchase()`), or `{ success: false, reason }`.
 * @example
 * const { total } = quoteConstruction(world, 'Farm', buildingsData, { goodsData, internals, recipes });
 */
function quoteConstruction(world, buildingType, buildingsData, pricing = {}, options = {}) {
  const { getMessage } = options;
  const refusal = buildRefusal(world, buildingType, buildingsData);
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
    total: buildCredits + purchase.total
  };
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
 * @param {Object} [options={}] - `{ product }`, as for `quoteConstruction()`.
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

  const { label, product, ticks, buildCredits, purchase, total } = quoted;
  const availableCredits = Number(payment?.availableCredits || 0);
  if (availableCredits < total) {
    return insufficientCredits(getMessage, total, availableCredits);
  }

  const entry = world.buildings.enqueue(buildingType, { label, ticks, product });
  const paid = typeof payment?.pay === 'function' && payment.pay({
    world,
    toWorld: buildCredits + purchase.localTotal,
    toGalaxy: purchase.importTotal
  });
  if (!paid) {
    world.buildings.cancel(entry.id);
    return insufficientCredits(getMessage, total, availableCredits);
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
 * Runs a day as shown to the player.
 * @param {number} runs - Unrounded runs.
 * @returns {number} To a tenth.
 * @example
 * roundRuns(6.6000001); // 6.6
 */
function roundRuns(runs) {
  return Math.round(runs * 10) / 10;
}

/**
 * Describe a Factory's recipes for the recipe picker (M2.3): each recipe's id (as `goodName`, the picker's value)
 * and label, with what one run uses and makes and the runs a day on this world. What it would earn is asked for
 * separately, as it takes longer (`estimateNewBuilding()`, src/economy/estimates.js).
 * @param {Object} world - Stellar object.
 * @param {string[]} recipeIds - From `buildingChoices()`.
 * @param {Object} buildingData - The Factory's definition.
 * @param {Object} recipes - recipes.json.
 * @param {Object} goodsData - Goods catalog.
 * @param {Object} internals - Parsed game_internals.json.
 * @returns {{goodName: string, label: string, recipe: {inputs: Object[], outputs: Object[], runsPerDay: number}}[]}
 *   Labelled recipes; `inputs` and `outputs` are `{ goodName, label, quantity }`.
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
        runsPerDay: roundRuns(factoryRunsPerDay(world, buildingData, recipe, internals))
      }
    };
  });
}

/**
 * What each recipe would do in one finished Factory (M2.6): its runs a day with the experience the Factory would
 * have on that recipe, which a switch may cut (D-124).
 * @param {Object} world - Stellar object.
 * @param {Object} instance - The Factory.
 * @param {string[]} recipeIds - From `buildingChoices()`.
 * @param {Object} buildingData - The Factory's definition.
 * @param {Object} recipes - recipes.json.
 * @param {Object} internals - Parsed game_internals.json.
 * @returns {Object<string, {runsPerDay: number, stage: number, bonusPercent: number}>} By recipe id.
 * @example
 * recipeOutlook(world, factory, ['chemicals', 'chemicalsFromGas'], buildingData, recipes, internals)
 *   .chemicalsFromGas.stage; // one less than the Factory's stage on chemicals
 */
function recipeOutlook(world, instance, recipeIds, buildingData, recipes, internals) {
  return Object.fromEntries(recipeIds.map((recipeId) => {
    const after = recipeId === instance.product
      ? { experienceDays: experienceDays(instance) }
      : switchedExperience(instance, recipeId, recipes, internals);
    const { stage, bonusPercent } = describeExperience(after.experienceDays, internals);
    return [recipeId, {
      runsPerDay: roundRuns(factoryRunsPerDay(world, buildingData, recipes[recipeId], internals, after)),
      stage,
      bonusPercent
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
 * @returns {Object[]} One option per supported type: `{ type, label, buildCost, goodsCost, goodsTotal,
 *   goodsImportTotal, image, data, products, count, maxPerWorld, earns, canBuild, refusal,
 *   instances }`. `goodsTotal`
 *   is what the build-cost goods cost now (local market plus imports) and `goodsImportTotal` the imported part,
 *   both null only when a cost names an unknown good. `instances` are `{ id, number, product, built,
 *   mothballed, ticksRemaining }`, numbered from 1 within the type; a finished Factory's also have `experience`
 *   (`describeExperience()`) and `outlook` (`recipeOutlook()`, M2.6).
 * @example
 * const options = getBuildOptions(world, buildingsData, goodsData, internals, getMessage);
 */
function getBuildOptions(world, buildingsData, goodsData = {}, internals = {}, getMessage, recipes = {}) {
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
        count: ofType.length,
        maxPerWorld: maxPerWorld(buildingData),
        // Whether it can earn, so the menu can ask for an estimate (M1.10, D-148)
        earns: choices.length > 0 || isRetailCenter(buildingData),
        canBuild: refusal === null,
        refusal: refusal ? localize(getMessage, refusal.key, refusal.vars, refusal.fallback) : null,
        instances: ofType.map((entry, index) => ({
          id: entry.id,
          number: index + 1,
          product: isFactory
            ? (instanceRecipe(entry, recipes) ? entry.product : null)
            : resolveChoice(choices, entry.product),
          built: entry.built,
          mothballed: Boolean(entry.mothballed),
          ticksRemaining: entry.built ? 0 : entry.ticksRemaining,
          ...(isFactory && entry.built ? {
            experience: describeExperience(experienceDays(entry), internals),
            outlook: recipeOutlook(world, entry, choices, buildingData, recipes, internals)
          } : {})
        }))
      };
    });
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
  const instance = world.buildings.get(buildingId);
  if (!instance) {
    return { success: false, reason: 'not_built', buildingType: null };
  }
  if (!buildingChoices(instance.type, buildingsData?.[instance.type], recipes).includes(product)) {
    return { success: false, reason: 'invalid_product', buildingType: instance.type };
  }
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
 * @param {Object|null} company - The controlling company, or null when the player owns the world in person.
 * @returns {Object} Payment from `createConstructionPayment()`.
 * @example
 * const payment = buildPayment(game, findControllingCorporation(world, player, corporations));
 */
function buildPayment(game, company) {
  return createConstructionPayment({
    money: game.getMoney(),
    company,
    player: game.getPlayer(),
    galaxy: game.getGalaxy(),
    getMessage: messagesOf(game)
  });
}

/**
 * Queue construction of a building at the player's current world, paid by the company that controls it. The
 * interface goes through `confirmBuildAtCurrentObject()`, which holds the price to what the player agreed to.
 * @param {Object} game - The game.
 * @param {string} buildingType - Building type from buildings.json.
 * @param {string} [product] - What a production building will make (D-50), or a Factory's recipe (M2.3); its
 *   first when omitted.
 * @returns {Object} Result from `constructBuilding()`, plus `objectId` on success.
 * @example
 * const result = buildBuildingAtCurrentObject(game, 'Farm', 'cotton');
 */
function buildBuildingAtCurrentObject(game, buildingType, product) {
  const { world, failure } = controlledLocalWorld(game);
  if (failure) {
    return failure;
  }

  const company = findControllingCorporation(world, game.getPlayer(), game.getCorporations());
  const result = constructBuilding(world, buildingType, game.getBuildingsData(), buildPayment(game, company),
    buildPricing(game), { product: product ?? undefined });
  return result.success ? { ...result, objectId: world.id } : result;
}

/**
 * Warn when a build would leave a company that buys goods for its buildings with less cash than its factory reserve,
 * so its Factories and Retail Centers stop buying (D-110).
 * @param {Object} game - The game.
 * @param {Object} company - The company paying, or null.
 * @param {Object} world - Where it builds.
 * @param {string} buildingType - What it builds.
 * @param {number} companyPays - Its part of the cost.
 * @returns {{reserve: number, cashAfter: number}|null} Null when there is nothing to warn about.
 * @example
 * reserveWarning(game, company, world, 'Factory', 9400); // { reserve: 1000, cashAfter: 600 }
 */
function reserveWarning(game, company, world, buildingType, companyPays) {
  if (!company) return null;
  const buildingsData = game.getBuildingsData();
  const buysGoods = type => Number(buildingsData[type]?.manufactorUnits) > 0 || isRetailCenter(buildingsData[type]);
  const reserve = companyCashReserve(company, game.getInternals());
  const cashAfter = company.getBalance() - companyPays;
  const types = [buildingType, ...runningBuildings(world).map(({ type }) => type)];
  return cashAfter < reserve && types.some(buysGoods) ? { reserve, cashAfter } : null;
}

/**
 * What the confirmation window shows before a build at the player's current world (#70, D-139): every cost and who
 * pays. Changes nothing.
 * @param {Object} game - The game.
 * @param {{buildingType: string, product: (string|undefined)}} request - The build.
 * @returns {Object} `{ success: true, worldName, buildingType, buildingLabel, product, productLabel, goods,
 *   buildCredits, total, buildTicks, companyName, companyPays, playerPays, reserveWarning, affordable, reason }`
 *   (`goods` lists each good's local and imported units and cost; `reserveWarning` is `reserveWarning()`'s; `reason`
 *   says why it isn't affordable), or `{ success: false, reason }`.
 * @example
 * const quote = quoteBuildAtCurrentObject(game, { buildingType: 'Farm', product: 'cotton' });
 */
function quoteBuildAtCurrentObject(game, { buildingType, product } = {}) {
  const { world, failure } = controlledLocalWorld(game);
  if (failure) {
    return failure;
  }
  const pricing = buildPricing(game);
  const quoted = quoteConstruction(world, buildingType, game.getBuildingsData(), pricing,
    { product: product ?? undefined, getMessage: messagesOf(game) });
  if (!quoted.success) {
    return quoted;
  }

  const company = findControllingCorporation(world, game.getPlayer(), game.getCorporations());
  const payment = buildPayment(game, company);
  const affordable = payment.availableCredits >= quoted.total;
  const split = payment.split(quoted.total);
  const recipe = pricing.recipes[quoted.product];
  const made = recipe?.building === buildingType ? recipe : pricing.goodsData[quoted.product];
  return {
    success: true,
    worldName: world.name,
    buildingType,
    buildingLabel: quoted.label,
    product: quoted.product,
    productLabel: quoted.product && (made?.label || quoted.product),
    goods: quoted.purchase.purchases.map(purchase => ({
      ...purchase,
      label: pricing.goodsData[purchase.goodName]?.label || purchase.goodName
    })),
    buildCredits: quoted.buildCredits,
    total: quoted.total,
    buildTicks: quoted.ticks,
    companyName: company?.name ?? null,
    ...split,
    reserveWarning: affordable ? reserveWarning(game, company, world, buildingType, split.companyPays) : null,
    affordable,
    reason: affordable ? null : insufficientCredits(payment.getMessage, quoted.total, payment.availableCredits).reason
  };
}

/**
 * Build at the player's current world at the price they confirmed (#70, D-139). It is priced again here: if it now
 * costs more than `agreedTotal` nothing happens and the new quote comes back; if it costs less, they pay less.
 * @param {Object} game - The game.
 * @param {Object} request - The build.
 * @param {string} request.buildingType - Building type from buildings.json.
 * @param {string} [request.product] - What it will make, or a Factory's recipe.
 * @param {number} request.agreedTotal - The total the player confirmed.
 * @returns {Object} The result of `buildBuildingAtCurrentObject()`, or `{ success: false, reason }`, with
 *   `priceRisen: true` and the new `quote` when the price went up.
 * @example
 * const result = confirmBuildAtCurrentObject(game, { buildingType: 'Farm', product: 'cotton', agreedTotal: 1195 });
 */
function confirmBuildAtCurrentObject(game, { buildingType, product, agreedTotal } = {}) {
  const quote = quoteBuildAtCurrentObject(game, { buildingType, product });
  if (!quote.success) {
    return quote;
  }
  if (!Number.isInteger(agreedTotal)) {
    return {
      success: false,
      reason: game.getMessage('construction.reasons.not_confirmed', {}, 'Confirm the cost before building')
    };
  }
  if (quote.total > agreedTotal) {
    return {
      success: false,
      priceRisen: true,
      reason: game.getMessage('construction.reasons.price_risen',
        { agreedTotal: agreedTotal.toLocaleString(), total: quote.total.toLocaleString() },
        `The price rose from ${agreedTotal} cr to ${quote.total} cr`),
      quote
    };
  }
  return buildBuildingAtCurrentObject(game, buildingType, product);
}

/**
 * Set what one finished building at the player's current world makes, from the next day (D-50, D-72).
 * @param {Object} game - The game.
 * @param {number} buildingId - Instance id at this world.
 * @param {string} product - Good id, one of the building's `products`, or a Factory's recipe id (M2.3).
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
  const recipes = game.getRecipes();
  const internals = game.getInternals();
  const stageNow = () => describeExperience(experienceDays(world.buildings.get(buildingId)), internals).stage;
  const stageBefore = stageNow();
  const result = setBuildingProduct(world, buildingId, product, buildingsData, recipes, internals);
  const buildingLabel = buildingsData?.[result.buildingType]?.label || result.buildingType || '';
  if (!result.success) {
    return {
      success: false,
      reason: game.getMessage(`construction.reasons.product_${result.reason}`, { buildingType: buildingLabel },
        'That building cannot make that')
    };
  }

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
    messagesOf(game), game.getRecipes());
}

module.exports = {
  supportsBuilding,
  buildRefusal,
  findControllingCorporation,
  controlledLocalWorld,
  quoteConstruction,
  constructBuilding,
  grantBuilding,
  getBuildOptions,
  setBuildingProduct,
  buildBuildingAtCurrentObject,
  quoteBuildAtCurrentObject,
  confirmBuildAtCurrentObject,
  setBuildingProductAtCurrentObject,
  getBuildableBuildingsForCurrentObject
};
