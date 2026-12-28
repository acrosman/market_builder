/**
 * Remote orders (M1.8, D-05, D-06, D-131 to D-135): the player manages owned worlds from anywhere, and an order
 * takes as long to arrive as the shortest path from the ship. In the same system it takes effect at once.
 *
 * - Quoting: `quoteBuild()` is what the confirmation window shows (#70). `placeBuild()` prices the build again and
 *   refuses if it now costs more than the player agreed to.
 * - Placing: a remote build pays its whole cost into escrow and takes its local goods off the world's market
 *   straight away, so the price can't move and two orders can't claim the same goods (D-131). It counts toward
 *   the world's building limits while it travels. An order can't be cancelled (D-133).
 * - Landing: the clock calls `landDueOrders()` each tick. An order that can't be carried out gives back its
 *   credits (to the company) and its goods (to the market).
 *
 * `OrderQueue` (src/orderQueue.js) keeps the orders; the building rules are in src/construction.js. M3.1 adds
 * acquiring a world, and M4.1 orders from rivals, whose travel time counts from their headquarters.
 */
const { ORDER_TYPES } = require('./orderQueue');
const { REASONS } = require('./economy/money');
const { getCalendarTuning, describeClock } = require('./time/calendar');
const {
  buildRefusal,
  findControllingCorporation,
  insufficientCredits,
  quoteConstruction,
  takeBuildGoods,
  constructBuilding,
  checkBuildingProduct,
  messagesOf,
  buildPricing,
  buildPayment,
  switchRefusal,
  switchBuilding,
  buildOptionsAt
} = require('./construction');

/**
 * Notices a landing order reports, each with a `time.notices.*` message. Part of the clock's `NOTICE_TYPES`.
 * @type {Readonly<{ORDER_BUILD_LANDED: string, ORDER_SWITCH_LANDED: string, ORDER_REFUSED: string,
 *   ORDER_REFUNDED: string}>}
 */
const ORDER_NOTICE_TYPES = Object.freeze({
  ORDER_BUILD_LANDED: 'order_build_landed',
  ORDER_SWITCH_LANDED: 'order_switch_landed',
  ORDER_REFUSED: 'order_refused',
  ORDER_REFUNDED: 'order_refunded'
});

/**
 * How long an order to a world would take from the player's ship, and when it would arrive.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @returns {{delayTicks: number, dueTick: number, arrival: {dayOfWeek: number, week: number}}|null} Null when no
 *   route joins the two systems.
 * @example
 * const { delayTicks } = orderTravel(game, world); // 17
 */
function orderTravel(game, world) {
  const route = game.getUniverse().findShortestPath(game.getPlayer().location, world.location);
  if (!route) {
    return null;
  }
  const dueTick = game.getTicks() + route.cost;
  return { delayTicks: route.cost, dueTick, arrival: arrivalAt(game, dueTick) };
}

/**
 * The day and week of a tick, as players see them.
 * @param {Object} game - The game.
 * @param {number} tick - Game clock reading.
 * @returns {{dayOfWeek: number, week: number}} Day of the week (from 1) and week.
 * @example
 * arrivalAt(game, 17); // { dayOfWeek: 2, week: 1 }
 */
function arrivalAt(game, tick) {
  const { dayOfWeek, week } = describeClock(tick, getCalendarTuning(game.getInternals()).ticksPerDay);
  return { dayOfWeek, week };
}

/**
 * The world an order is for, if the player controls it and a message can reach it.
 * @param {Object} game - The game.
 * @param {number} worldId - Stellar object id, from the renderer.
 * @returns {{world: Object, travel: Object}|{failure: {success: false, reason: string}}} The world and
 *   `orderTravel()`, or why not.
 * @example
 * const { world, travel, failure } = orderTarget(game, 3);
 */
function orderTarget(game, worldId) {
  const refuse = (key, fallback) => ({ failure: { success: false, reason: game.getMessage(key, {}, fallback) } });
  const world = game.findStellarObject(worldId);
  if (!world || !game.getPlayer().controlsStellarObject(world, game.getCorporations())) {
    return refuse('construction.reasons.not_controlled', 'You do not control this stellar object');
  }
  const travel = orderTravel(game, world);
  if (!travel) {
    return refuse('orders.reasons.no_route', 'No route reaches that world');
  }
  return { world, travel };
}

/**
 * What a building is set to make, for display: its recipe's label for a Factory, otherwise the good's.
 * @param {Object} game - The game.
 * @param {string} buildingType - Building type from buildings.json.
 * @param {string|null} product - Good id or recipe id.
 * @returns {string|null} Label, or null when it makes nothing.
 * @example
 * productLabel(game, 'Farm', 'cotton'); // 'Cotton'
 */
function productLabel(game, buildingType, product) {
  if (!product) {
    return null;
  }
  const recipe = game.getRecipes()[product];
  return recipe?.building === buildingType
    ? recipe.label || product
    : game.getMarket().getGoodsData()[product]?.label || product;
}

/**
 * Price one more building at a world for the player's order, counting builds already on their way to it.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @param {string} buildingType - Building type from buildings.json.
 * @param {string} [product] - What it will make.
 * @returns {Object} From `quoteConstruction()`.
 * @example
 * const quoted = priceBuild(game, world, 'Farm', 'cotton');
 */
function priceBuild(game, world, buildingType, product) {
  return quoteConstruction(world, buildingType, game.getBuildingsData(), buildPricing(game), {
    product: product ?? undefined,
    pendingTypes: game.getOrders().pendingBuildTypes(world.id),
    getMessage: messagesOf(game)
  });
}

/**
 * What the confirmation window shows before a build (#70, D-132): every cost, who pays, and when it arrives.
 * Changes nothing.
 * @param {Object} game - The game.
 * @param {{worldId: number, buildingType: string, product: (string|undefined)}} request - The build.
 * @returns {Object} `{ success: true, worldId, worldName, buildingType, buildingLabel, product, productLabel, goods,
 *   buildCredits, total, buildTicks, delayTicks, arrival, companyName, companyPays, playerPays, affordable, reason }`
 *   (`goods` lists each good's local and imported units and cost; `reason` says why it isn't affordable), or
 *   `{ success: false, reason }`.
 * @example
 * const quote = quoteBuild(game, { worldId: 3, buildingType: 'Farm', product: 'cotton' });
 */
function quoteBuild(game, { worldId, buildingType, product } = {}) {
  const { world, travel, failure } = orderTarget(game, worldId);
  if (failure) {
    return failure;
  }
  const quoted = priceBuild(game, world, buildingType, product);
  if (!quoted.success) {
    return quoted;
  }

  const payment = buildPayment(game, world);
  const affordable = payment.availableCredits >= quoted.total;
  const goodsData = game.getMarket().getGoodsData();
  return {
    success: true,
    worldId: world.id,
    worldName: world.name,
    buildingType,
    buildingLabel: quoted.label,
    product: quoted.product,
    productLabel: productLabel(game, buildingType, quoted.product),
    goods: quoted.purchase.purchases.map(purchase => ({
      ...purchase,
      label: goodsData[purchase.goodName]?.label || purchase.goodName
    })),
    buildCredits: quoted.buildCredits,
    total: quoted.total,
    buildTicks: quoted.ticks,
    delayTicks: travel.delayTicks,
    arrival: travel.arrival,
    companyName: controllingCompany(game, world)?.name ?? null,
    ...payment.split(quoted.total),
    affordable,
    reason: affordable
      ? null
      : insufficientCredits(payment.getMessage, quoted.total, payment.availableCredits).reason
  };
}

/**
 * The player's company in charge of a world.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @returns {Object|null} The company, or null when the player owns the world in person.
 * @example
 * const company = controllingCompany(game, world);
 */
function controllingCompany(game, world) {
  return findControllingCorporation(world, game.getPlayer(), game.getCorporations());
}

/**
 * Order a building at a world the player controls, at the price they confirmed. Priced again here: if it now costs
 * more than `agreedTotal` nothing happens and the new quote comes back; if it costs less, they pay less. In the
 * same system it is queued at once, otherwise the order travels with its cost in escrow and its goods set aside.
 * @param {Object} game - The game.
 * @param {Object} request - The build.
 * @param {number} request.worldId - Stellar object id.
 * @param {string} request.buildingType - Building type from buildings.json.
 * @param {string} [request.product] - What it will make, or a Factory's recipe.
 * @param {number} request.agreedTotal - The total the player confirmed.
 * @returns {Object} In the same system, the result of `constructBuilding()` plus `remote: false`, `objectId` and
 *   `message`; otherwise `{ success: true, remote: true, orderId, totalCost, delayTicks, arrival, message }`. Or
 *   `{ success: false, reason }`, with `priceRisen: true` and the new `quote` when the price went up.
 * @example
 * const result = placeBuild(game, { worldId: 3, buildingType: 'Farm', product: 'cotton', agreedTotal: 1195 });
 */
function placeBuild(game, { worldId, buildingType, product, agreedTotal } = {}) {
  const { world, travel, failure } = orderTarget(game, worldId);
  if (failure) {
    return failure;
  }
  const quoted = priceBuild(game, world, buildingType, product);
  if (!quoted.success) {
    return quoted;
  }
  if (!Number.isInteger(agreedTotal)) {
    return { success: false, reason: game.getMessage('orders.reasons.not_confirmed', {}, 'Confirm the cost first') };
  }
  if (quoted.total > agreedTotal) {
    return {
      success: false,
      priceRisen: true,
      reason: game.getMessage('orders.reasons.price_risen', { agreedTotal, total: quoted.total },
        `The price rose from ${agreedTotal} cr to ${quoted.total} cr`),
      quote: quoteBuild(game, { worldId, buildingType, product })
    };
  }
  return travel.delayTicks > 0
    ? sendBuild(game, world, buildingType, quoted, travel)
    : buildNow(game, world, buildingType, quoted.product);
}

/**
 * Queue a building at a world in the ship's own system, paying for it now.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @param {string} buildingType - Building type from buildings.json.
 * @param {string|null} product - What it will make.
 * @returns {Object} See `placeBuild()`.
 * @example
 * return buildNow(game, world, 'Farm', 'cotton');
 */
function buildNow(game, world, buildingType, product) {
  const result = constructBuilding(world, buildingType, game.getBuildingsData(), buildPayment(game, world),
    buildPricing(game), { product: product ?? undefined, pendingTypes: game.getOrders().pendingBuildTypes(world.id) });
  if (!result.success) {
    return result;
  }
  return {
    ...result,
    remote: false,
    objectId: world.id,
    message: game.getMessage('navigation.build_success',
      { buildingType: result.buildingLabel, ticks: result.ticksRemaining, totalCost: result.totalCost.toLocaleString() },
      `${result.buildingLabel} queued for construction`)
  };
}

/**
 * Send a build order to a world in another system: its cost into escrow, its local goods off the market.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @param {string} buildingType - Building type from buildings.json.
 * @param {Object} quoted - From `priceBuild()`.
 * @param {{delayTicks: number, dueTick: number, arrival: Object}} travel - From `orderTravel()`.
 * @returns {Object} See `placeBuild()`.
 * @example
 * return sendBuild(game, world, 'Farm', quoted, travel);
 */
function sendBuild(game, world, buildingType, quoted, travel) {
  const payment = buildPayment(game, world);
  const { availableCredits } = payment;
  if (!payment.hold(game.getEscrow(), quoted.total)) {
    return insufficientCredits(payment.getMessage, quoted.total, availableCredits);
  }
  const order = game.getOrders().add({
    issuer: controllingCompany(game, world)?.name ?? null,
    type: ORDER_TYPES.BUILD,
    targetId: world.id,
    payload: { buildingType, label: quoted.label, product: quoted.product, ticks: quoted.ticks },
    placedTick: game.getTicks(),
    dueTick: travel.dueTick,
    escrow: quoted.total,
    lockedQuote: {
      toWorld: quoted.toWorld,
      toGalaxy: quoted.toGalaxy,
      localGoods: takeBuildGoods(world, quoted.purchase)
    }
  });
  return {
    success: true,
    remote: true,
    orderId: order.id,
    totalCost: quoted.total,
    delayTicks: travel.delayTicks,
    arrival: travel.arrival,
    message: game.getMessage('orders.build_sent', {
      buildingType: quoted.label,
      objectName: world.name,
      totalCost: quoted.total.toLocaleString(),
      ticks: travel.delayTicks,
      ...travel.arrival
    }, `Order sent to ${world.name}`)
  };
}

/**
 * Order a finished building to make something else (or a Factory to run another recipe). In the same system it
 * switches at once, otherwise the order travels. It costs nothing, and is checked again when it lands.
 * @param {Object} game - The game.
 * @param {{worldId: number, buildingId: number, product: string}} request - The switch.
 * @returns {Object} In the same system, the result of `switchBuilding()` plus `remote: false`; otherwise
 *   `{ success: true, remote: true, orderId, delayTicks, arrival, message }`. Or `{ success: false, reason }`.
 * @example
 * const { message } = placeSwitch(game, { worldId: 3, buildingId: 1, product: 'cotton' });
 */
function placeSwitch(game, { worldId, buildingId, product } = {}) {
  const { world, travel, failure } = orderTarget(game, worldId);
  if (failure) {
    return failure;
  }
  const check = checkBuildingProduct(world, buildingId, product, game.getBuildingsData(), game.getRecipes());
  if (!check.success) {
    return switchRefusal(game, check);
  }
  if (travel.delayTicks === 0) {
    return { ...switchBuilding(game, world, buildingId, product), remote: false };
  }
  const order = game.getOrders().add({
    issuer: controllingCompany(game, world)?.name ?? null,
    type: ORDER_TYPES.SET_PRODUCT,
    targetId: world.id,
    payload: { buildingId, buildingType: check.buildingType, product },
    placedTick: game.getTicks(),
    dueTick: travel.dueTick
  });
  return {
    success: true,
    remote: true,
    orderId: order.id,
    delayTicks: travel.delayTicks,
    arrival: travel.arrival,
    message: game.getMessage('orders.switch_sent', {
      buildingType: game.getBuildingsData()[check.buildingType].label || check.buildingType,
      objectName: world.name,
      productLabel: productLabel(game, check.buildingType, product),
      ticks: travel.delayTicks,
      ...travel.arrival
    }, `Order sent to ${world.name}`)
  };
}

/**
 * Whether whoever gave an order still owns its world.
 * @param {Object} game - The game.
 * @param {Object} order - The order.
 * @param {Object} world - Its world.
 * @returns {boolean} True when the order may be carried out.
 * @example
 * if (!issuerOwns(game, order, world)) { ... }
 */
function issuerOwns(game, order, world) {
  if (order.issuer === null) {
    return world.owner === game.getPlayer().name;
  }
  return world.owner === order.issuer ||
    Boolean(game.findCorporation(order.issuer)?.stellarObjects?.includes(world.id));
}

/**
 * Give back what an order held and report why it couldn't be carried out: its credits to the company that placed
 * it, its goods to the world's market.
 * @param {Object} game - The game.
 * @param {Object} order - The order.
 * @param {Object} world - Its world.
 * @param {string} reason - Localized reason.
 * @returns {Object} Notice for the player.
 * @example
 * return returnOrder(game, order, world, reason);
 */
function returnOrder(game, order, world, reason) {
  Object.entries(order.lockedQuote?.localGoods || {}).forEach(([goodName, units]) => {
    world.adjustMarketStock(goodName, units);
  });
  if (order.escrow > 0) {
    const issuer = order.issuer === null ? game.getPlayer() : game.findCorporation(order.issuer);
    game.getMoney().transfer(game.getEscrow(), issuer, order.escrow, REASONS.ORDER_REFUND);
  }
  return {
    type: order.escrow > 0 ? ORDER_NOTICE_TYPES.ORDER_REFUNDED : ORDER_NOTICE_TYPES.ORDER_REFUSED,
    objectId: world.id,
    objectName: world.name,
    reason,
    refund: order.escrow.toLocaleString()
  };
}

/**
 * Start the construction a build order carries, paying its locked price out of escrow.
 * @param {Object} game - The game.
 * @param {Object} order - The order.
 * @param {Object} world - Its world.
 * @returns {Object} Notice for the player.
 * @example
 * const notice = landBuild(game, order, world);
 */
function landBuild(game, order, world) {
  const { buildingType, label, product, ticks } = order.payload;
  const refusal = buildRefusal(world, buildingType, game.getBuildingsData());
  if (refusal) {
    return returnOrder(game, order, world, game.getMessage(refusal.key, refusal.vars, refusal.fallback));
  }
  const { toWorld, toGalaxy } = order.lockedQuote;
  if (toWorld > 0) {
    game.getMoney().transfer(game.getEscrow(), world, toWorld, REASONS.CONSTRUCTION);
  }
  if (toGalaxy > 0) {
    game.getMoney().transfer(game.getEscrow(), game.getGalaxy(), toGalaxy, REASONS.CONSTRUCTION_IMPORT);
  }
  world.buildings.enqueue(buildingType, { label, ticks, product });
  return {
    type: ORDER_NOTICE_TYPES.ORDER_BUILD_LANDED,
    objectId: world.id,
    objectName: world.name,
    buildingLabel: label,
    ticks
  };
}

/**
 * Carry out a switch order.
 * @param {Object} game - The game.
 * @param {Object} order - The order.
 * @param {Object} world - Its world.
 * @returns {Object} Notice for the player.
 * @example
 * const notice = landSwitch(game, order, world);
 */
function landSwitch(game, order, world) {
  const result = switchBuilding(game, world, order.payload.buildingId, order.payload.product);
  if (!result.success) {
    return returnOrder(game, order, world, result.reason);
  }
  return {
    type: ORDER_NOTICE_TYPES.ORDER_SWITCH_LANDED,
    objectId: world.id,
    objectName: world.name,
    message: result.message
  };
}

/**
 * How each type of order is carried out when it lands.
 * @type {Readonly<Object<string, Function>>}
 */
const LANDINGS = Object.freeze({
  [ORDER_TYPES.BUILD]: landBuild,
  [ORDER_TYPES.SET_PRODUCT]: landSwitch
});

/**
 * Carry out every order due by now. Only the clock calls this, once a tick.
 * @param {Object} game - The game.
 * @returns {Object[]} A notice for each order, in landing order.
 * @example
 * landDueOrders(game).forEach(notify);
 */
function landDueOrders(game) {
  return game.getOrders().takeDue(game.getTicks()).map((order) => {
    const world = game.findStellarObject(order.targetId);
    if (!issuerOwns(game, order, world)) {
      return returnOrder(game, order, world,
        game.getMessage('orders.reasons.world_lost', {}, 'The world no longer belongs to you'));
    }
    return LANDINGS[order.type](game, order, world);
  });
}

/**
 * The orders on their way to a world, for display.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @returns {{id: number, text: string}[]} One localized line per order, soonest first.
 * @example
 * describeOrders(game, world); // [{ id: 1, text: 'Build Farm (Cotton): arrives Day 2, Week 1 ...' }]
 */
function describeOrders(game, world) {
  return game.getOrders().list(world.id).map((order) => {
    const { buildingType, buildingId, product } = order.payload;
    const isBuild = order.type === ORDER_TYPES.BUILD;
    const making = productLabel(game, buildingType, product);
    const sameType = world.buildings.list().filter(entry => entry.type === buildingType);
    const key = isBuild ? (making ? 'build_making' : 'build') : 'switch';
    const action = game.getMessage(`orders.actions.${key}`, {
      buildingType: game.getBuildingsData()[buildingType]?.label || buildingType,
      productLabel: making,
      number: sameType.findIndex(entry => entry.id === buildingId) + 1
    }, buildingType);
    return {
      id: order.id,
      text: game.getMessage(order.escrow > 0 ? 'orders.line_cost' : 'orders.line', {
        action,
        ticks: order.dueTick - game.getTicks(),
        totalCost: order.escrow.toLocaleString(),
        ...arrivalAt(game, order.dueTick)
      }, action)
    };
  });
}

/**
 * What the interface shows about managing one world from here: its place, room, distance and incoming orders.
 * @param {Object} game - The game.
 * @param {Object} world - A world the player controls.
 * @returns {Object} `{ id, name, className, systemName, value, slots, delayTicks, arrival, orders }`. `slots` counts
 *   builds on their way as used; `delayTicks` is null when no route reaches the world.
 * @example
 * const summary = describeWorld(game, world);
 */
function describeWorld(game, world) {
  const travel = orderTravel(game, world);
  const system = game.getUniverse().systems.find(entry => entry.id === world.location);
  const { used, limit } = world.getBuildingSlots();
  return {
    id: world.id,
    name: world.name,
    className: world.className,
    systemName: system?.name || String(world.location),
    value: world.value || 0,
    slots: { used: used + game.getOrders().pendingBuildTypes(world.id).length, limit },
    delayTicks: travel?.delayTicks ?? null,
    arrival: travel?.arrival ?? null,
    orders: describeOrders(game, world)
  };
}

/**
 * The build menu for a world the player controls, wherever the ship is.
 * @param {Object} game - The game.
 * @param {number} worldId - Stellar object id.
 * @returns {Object} `{ success: true, world, options }` (`describeWorld()`, `getBuildOptions()`), or
 *   `{ success: false, reason }`.
 * @example
 * const { world, options } = getBuildMenu(game, 3);
 */
function getBuildMenu(game, worldId) {
  const { world, failure } = orderTarget(game, worldId);
  if (failure) {
    return failure;
  }
  return { success: true, world: describeWorld(game, world), options: buildOptionsAt(game, world) };
}

/**
 * The worlds a player's company runs, for the company window's Worlds tab (D-134).
 * @param {Object} game - The game.
 * @param {Object} company - One of the player's companies.
 * @returns {Object[]} `describeWorld()` for each.
 * @example
 * const worlds = getCompanyWorlds(game, game.getPlayer().corporation);
 */
function getCompanyWorlds(game, company) {
  return game.getUniverse().stellarObjects
    .filter(world => controllingCompany(game, world) === company)
    .map(world => describeWorld(game, world));
}

module.exports = {
  ORDER_NOTICE_TYPES,
  orderTravel,
  quoteBuild,
  placeBuild,
  placeSwitch,
  landDueOrders,
  describeOrders,
  getBuildMenu,
  getCompanyWorlds
};
