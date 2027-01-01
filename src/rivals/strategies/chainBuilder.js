/**
 * The first strategy (M4.1, D-185, D-187): put money where it comes back soonest. It plans each of its worlds now and then,
 * and the nearest of each class it could buy (`../plans.js`), flies to the plan that pays back fastest and builds it. With
 * nothing it can pay for, it looks in on its worlds, mothballing what loses money, or explores. On the way it carries goods
 * that sell for more where it is going (`../trading.js`).
 * It never buys a world just to use up cash: that bought out the galaxy (D-195). It counts what one more world adds to its
 * administration before buying, and sells a world that doesn't cover its part of it (M4.1c).
 *
 * `rival.memory` holds `plans`, by world id (`{ day, plan }`, `plan` null when nothing pays there), and `visits`, the day it
 * was last at each world.
 */
const bank = require('../../bank');
const { askingPrice } = require('../../acquisition');
const { isForSale } = require('../../ownership');
const { getDemandTuning } = require('../../economy/demand');
const { administrationOf, outposts } = require('../../holdings');
const { DAYS_PER_WEEK, daysPassed } = require('../../time/calendar');
const { appraisedEarnings } = require('../../worldValue');
const { getRivalTuning } = require('../tuning');
const { routesFrom } = require('../travel');
const { planWorld, losingBuildings } = require('../plans');
const { loadForTrip, unloadAt } = require('../trading');
const { quoteSale } = require('../../worldSale');
const actions = require('../actions');

/** Building prices rise as materials run short, so a set of buildings is paid for only with this much over its quote. */
const COST_MARGIN = 1.1;

/**
 * Draw this rival's habits.
 * @param {Object} stream - Random stream.
 * @param {Object} internals - Parsed `game_internals.json`.
 * @returns {{cashBuffer: number, maxDebtShare: number, maxPaybackDays: number, taste: Object<string, number>}} Cash it keeps
 *   back, the most it borrows against what it owns, the slowest payback it accepts, and how much it favors each good.
 * @example
 * createTraits(random.stream('traits'), internals); // { cashBuffer: 2210, maxDebtShare: 0.31, maxPaybackDays: 74, taste: {...} }
 */
function createTraits(stream, internals) {
  const { cashBuffer, maxDebtShare, maxPaybackDays, taste } = getRivalTuning(internals);
  return {
    cashBuffer: stream.int(...cashBuffer),
    maxDebtShare: stream.float(...maxDebtShare),
    maxPaybackDays: stream.int(...maxPaybackDays),
    taste: Object.fromEntries(Object.keys(getDemandTuning(internals).basket).map(good => [good, stream.float(...taste)]))
  };
}

/**
 * What the rival remembers, filled in the first time and for rivals saved before M4.1b.
 * @param {Object} view - The view.
 * @returns {{plans: Object<string, Object>, visits: Object<string, number>}} The live memory.
 * @example
 * memoryOf(view).visits[3]; // 12
 */
function memoryOf({ rival }) {
  rival.memory.plans = rival.memory.plans || {};
  rival.memory.visits = rival.memory.visits || {};
  return rival.memory;
}

/**
 * The worlds a company owns.
 * @param {Object} view - The view.
 * @returns {Object[]} Stellar objects.
 * @example
 * ownWorlds(view);
 */
function ownWorlds({ game, company }) {
  return company.stellarObjects.map(id => game.findStellarObject(id)).filter(Boolean);
}

/**
 * The world of each class it knows and could buy that is nearest its home.
 * @param {Object} view - The view.
 * @returns {Object[]} Stellar objects with markets, at most one a class.
 * @example
 * worldsToBuy(view).map(({ className }) => className); // ['Farm World', 'Earth-like']
 */
function worldsToBuy({ game, rival, company }) {
  const universe = game.getUniverse();
  const home = game.findStellarObject(company.getHomeWorldId());
  const routes = routesFrom(universe, home?.location ?? rival.location);
  const distance = world => routes.get(world.location)?.ticks ?? Infinity;
  const nearestOf = new Map();
  for (const world of universe.stellarObjects) {
    if (!isForSale(world) || !world.marketState || !rival.hasExplored(world.location)) continue;
    const best = nearestOf.get(world.className);
    if (!best || distance(world) < distance(best)) nearestOf.set(world.className, world);
  }
  return [...nearestOf.values()];
}

/**
 * The cash a rival keeps in hand: its buffer for each world, since Factories and Retail Centers buy their goods only with
 * cash above `factories.cashReserve`, and sell little when they can't.
 * @param {Object} view - The view.
 * @returns {number} Whole credits.
 * @example
 * bufferOf(view); // 6630 with three worlds
 */
function bufferOf({ rival, company }) {
  return rival.traits.cashBuffer * Math.max(1, company.stellarObjects.length);
}

/**
 * How much more the rival is willing and able to borrow.
 * @param {Object} view - The view.
 * @param {number} [extraCollateral=0] - A world it would buy with the money.
 * @returns {number} Whole credits.
 * @example
 * room(view); // 4200
 */
function room({ game, rival, company }, extraCollateral = 0) {
  const credit = bank.describeCredit(game, company, extraCollateral);
  const own = Math.floor(credit.collateral * rival.traits.maxDebtShare) - credit.debt;
  return Math.max(0, Math.min(own, credit.available));
}

/**
 * What a payment would need borrowed to leave the buffer in hand, if the rival can.
 * @param {Object} view - The view.
 * @param {number} price - Credits to pay.
 * @param {number} [extraCollateral=0] - See `room()`.
 * @returns {number|null} Credits to borrow (0 when cash covers it), or null when it can't be paid for.
 * @example
 * loanFor(view, 6400); // 1200
 */
function loanFor(view, price, extraCollateral = 0) {
  const needed = Math.ceil(Math.max(0, price + bufferOf(view) - view.company.getBalance()));
  if (needed === 0) return 0;
  return needed <= room(view, extraCollateral) ? needed : null;
}

/**
 * What borrowing more would add to the company's interest: the loan's own, and the higher rate on what it owes already.
 * @param {Object} view - The view.
 * @param {number} loan - Credits.
 * @param {number} extraCollateral - See `room()`.
 * @returns {number} Credits a day.
 * @example
 * interestOn(view, 20000, 0); // 120
 */
function interestOn({ game, company }, loan, extraCollateral) {
  if (loan <= 0) return 0;
  const { debt, collateral, weeklyRate } = bank.describeCredit(game, company);
  const after = bank.priceLoan(game, company, debt + loan, collateral + extraCollateral).weeklyRate;
  return (((debt + loan) * after) - (debt * weeklyRate)) / 7;
}

/**
 * The slowest payback a rival accepts.
 * @param {Object} rival - The rival; one saved before M4.1b has no patience of its own.
 * @param {Object} internals - Parsed `game_internals.json`.
 * @returns {number} Days.
 * @example
 * patienceOf(rival, internals); // 74
 */
function patienceOf(rival, internals) {
  return rival.traits.maxPaybackDays ?? getRivalTuning(internals).maxPaybackDays[1];
}

/**
 * What one world adds to the administration its company pays, with the worlds it has besides.
 * @param {Object} view - The view.
 * @param {Object} world - A world beyond its home world, or one it might buy.
 * @returns {number} Credits a day.
 * @example
 * administrationFor(view, world); // 144 for a second Farm World beyond home
 */
function administrationFor({ game, company }, world) {
  const others = outposts(game, company).filter(other => other !== world);
  const cost = worlds => administrationOf(worlds, game.getInternals()).total;
  return (cost([...others, world]) - cost(others)) / DAYS_PER_WEEK;
}

/**
 * Whether a world it might buy could earn enough, once built up, to be worth what it adds to the administration. Judged by the
 * whole world: its first chain alone would rarely cover it.
 * @param {Object} view - The view.
 * @param {Object} world - A world for sale.
 * @returns {boolean} True when its appraised earnings are `administrationMargin` times that, or more.
 * @example
 * isWorthHolding(view, farmWorld); // true until it has several
 */
function isWorthHolding(view, world) {
  const internals = view.game.getInternals();
  return appraisedEarnings(world, internals) >= getRivalTuning(internals).administrationMargin * administrationFor(view, world);
}

/**
 * Whether a world is better sold: past its home world, nothing would pay to build there, and over a week it earned so much less
 * than it adds to the administration that selling makes up for the part of its price the people won't pay, within the rival's
 * patience.
 * @param {Object} view - The view.
 * @param {Object} world - A world it owns.
 * @returns {boolean} True to sell it.
 * @example
 * isBurden(view, world); // false
 */
function isBurden(view, world) {
  const { game, rival, company } = view;
  if (world.id === company.getHomeWorldId() || memoryOf(view).plans[world.id]?.plan !== null) return false;
  const days = company.ledger.getDays().map(({ worlds }) => worlds[world.id]).filter(Boolean);
  if (days.length < DAYS_PER_WEEK || world.buildings.queued().length > 0) return false;
  const net = days.reduce((sum, { revenue, upkeep, inputs }) => sum + revenue - upkeep - inputs, 0) / days.length;
  const { worth, price } = quoteSale(game, company, world);
  return (administrationFor(view, world) - net) * patienceOf(rival, game.getInternals()) > worth - price;
}

/**
 * The plans it can pay for and that pay back soon enough, soonest first.
 * @param {Object} view - The view.
 * @returns {{world: Object, payback: number}[]} Worlds to go to.
 * @example
 * openPlans(view)[0]?.world.name; // 'Haven'
 */
function openPlans(view) {
  const { game, rival, company } = view;
  const slowest = patienceOf(rival, game.getInternals());
  const open = [];
  for (const [worldId, { plan }] of Object.entries(memoryOf(view).plans)) {
    const world = game.findStellarObject(Number(worldId));
    if (!plan || !world || (world.owner !== company.name && !isForSale(world))) continue;
    const price = world.owner === company.name ? 0 : askingPrice(game, world);
    const loan = loanFor(view, price + (plan.cost * COST_MARGIN), price);
    if (loan === null) continue;
    if (world.owner !== company.name && !isWorthHolding(view, world)) continue;
    const gain = (plan.gain * (rival.traits.taste?.[plan.product] ?? 1)) - interestOn(view, loan, price);
    const payback = gain > 0 ? plan.cost / gain : Infinity;
    if (payback <= slowest) open.push({ world, payback });
  }
  return open.sort((a, b) => a.payback - b.payback);
}

/**
 * Keep cash at the buffer: repay with what is above it (drawing again is free, so idle cash beside a debt only costs
 * interest), and borrow back up to it, past its own debt limit if need be, since Factories and Retail Centers stop buying
 * below `factories.cashReserve` and the company would bleed. On its turn to plan, think about one world: one never planned,
 * or planned too long ago.
 * @param {Object} view - The view.
 * @returns {Object[]} Events.
 * @example
 * manage(view);
 */
function manage(view) {
  const { game, rival, company } = view;
  const { plans } = memoryOf(view);
  const { planDays } = getRivalTuning(game.getInternals());
  const day = daysPassed(game);
  const own = ownWorlds(view);
  const stale = world => !plans[world.id] || day - plans[world.id].day >= planDays;
  const next = view.mayPlan &&
    (own.find(stale) || (openPlans(view).length === 0 ? worldsToBuy(view).find(stale) : null));
  if (next) {
    plans[next.id] = { day, plan: planWorld(view, next, rival.traits.taste) };
  }

  const spare = company.getBalance() - bufferOf(view);
  if (spare < 0) {
    return [actions.borrow(view, Math.min(-spare, bank.describeCredit(game, company).available))].filter(Boolean);
  }
  if (spare === 0 || company.getOutstandingDebt() <= 0) return [];
  return [actions.repay(view, spare)].filter(Boolean);
}

/**
 * The nearest of some places.
 * @param {Object[]} places - Each with `ticks`.
 * @param {Object} random - Breaks ties.
 * @returns {Object|null} One of the nearest, or null for none.
 * @example
 * nearest([{ ticks: 3 }, { ticks: 9 }], random);
 */
function nearest(places, random) {
  const least = Math.min(...places.map(place => place.ticks));
  return places.length === 0 ? null : random.pick(places.filter(place => place.ticks === least));
}

/**
 * Where to go: the plan that pays back soonest; then a world of its own it hasn't seen for `planDays`; then the nearest
 * system it hasn't explored. Otherwise it stays.
 * @param {Object} view - The view.
 * @returns {{systemId: number, worldId: (number|null)}|null} The trip, or null to stay.
 * @example
 * chooseDestination(view); // { systemId: 4, worldId: 11 }
 */
function chooseDestination(view) {
  const { game, rival, random } = view;
  const [best] = openPlans(view);
  if (best) return { systemId: best.world.location, worldId: best.world.id };

  const { visits } = memoryOf(view);
  const routes = routesFrom(game.getUniverse(), rival.location);
  const overdue = ownWorlds(view)
    .filter(({ id }) => daysPassed(game) - (visits[id] ?? -Infinity) >= getRivalTuning(game.getInternals()).planDays)
    .map(world => ({ systemId: world.location, worldId: world.id, ticks: routes.get(world.location)?.ticks ?? Infinity }));
  const unexplored = [...routes].filter(([systemId]) => !rival.hasExplored(systemId))
    .map(([systemId, { ticks }]) => ({ systemId, worldId: null, ticks }));
  const place = nearest(overdue, random) || nearest(unexplored, random);
  return place ? { systemId: place.systemId, worldId: place.worldId } : null;
}

/**
 * Sell or store what it brought, buy the world if it came for that, build the world's plan, and mothball what loses money.
 * @param {Object} view - The view.
 * @param {Object} world - The world the ship is at.
 * @returns {Object[]} Events.
 * @example
 * visit(view, world);
 */
function visit(view, world) {
  const { game, company } = view;
  const { plans, visits } = memoryOf(view);
  const events = unloadAt(view, world);
  const borrowFor = (price, extraCollateral = 0) => {
    const loan = loanFor(view, price, extraCollateral);
    if (!loan) return loan === 0;
    const event = actions.borrow(view, loan, extraCollateral);
    if (event) events.push(event);
    return Boolean(event);
  };

  const isGoal = openPlans(view).some(({ world: goal }) => goal === world);
  if (isGoal && isForSale(world)) {
    const price = askingPrice(game, world);
    if (borrowFor(price, price)) events.push(actions.buyWorld(view, world));
  }
  if (world.owner !== company.name) return events.filter(Boolean);

  if (isGoal) {
    const left = [...plans[world.id].plan.builds];
    while (left.length > 0) {
      const { type, product, reopen } = left[0];
      const cost = reopen === undefined ? actions.buildCost(game, world, { type, product }) : 0;
      if (cost === null || (cost > 0 && !borrowFor(cost))) break;
      const done = reopen === undefined
        ? actions.build(view, world, { type, product })
        : actions.setMothballed(view, world, reopen, false);
      if (!done) break;
      events.push(done);
      left.shift();
    }
    // Plan again tomorrow, from what stands here now: the rest of an unfinished set is the first thing that will pay.
    delete plans[world.id];
  } else if (daysPassed(game) - (visits[world.id] ?? -Infinity) >= getRivalTuning(game.getInternals()).planDays) {
    if (isBurden(view, world)) {
      events.push(actions.sellWorld(view, world));
      if (world.owner !== company.name) return events.filter(Boolean);
    }
    losingBuildings(view, world).forEach(id => events.push(actions.setMothballed(view, world, id, true)));
  }
  visits[world.id] = daysPassed(game);
  return events.filter(Boolean);
}

/**
 * Fill the hold for the trip, with cash above the buffer: goods are never bought on credit.
 * @param {Object} view - The view.
 * @param {Object} world - The world it is leaving.
 * @returns {Object[]} Events.
 * @example
 * depart(view, home);
 */
function depart(view, world) {
  const { game, rival, company } = view;
  const to = rival.destination.worldId === null ? null : game.findStellarObject(rival.destination.worldId);
  return to ? loadForTrip(view, world, to, Math.max(0, company.getBalance() - bufferOf(view))) : [];
}

module.exports = { id: 'chain_builder', createTraits, manage, chooseDestination, visit, depart };
