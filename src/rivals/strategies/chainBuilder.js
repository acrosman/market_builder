/**
 * The first strategy (M4.1a): build each world's usual chains (`worldValue.chains`) in order, borrowing up to a share of
 * what it owns, and when every world is full, buy another it has found, or explore to find one.
 * TODO(M4.1b): choose recipes by margin, mothball what loses money, and trade on the way.
 */
const bank = require('../../bank');
const { askingPrice } = require('../../acquisition');
const { isForSale } = require('../../ownership');
const { getWorldValueTuning } = require('../../worldValue');
const { getRivalTuning } = require('../tuning');
const { routesFrom } = require('../travel');
const actions = require('../actions');

/**
 * Draw this rival's habits.
 * @param {Object} stream - Random stream.
 * @param {Object} internals - Parsed `game_internals.json`.
 * @returns {{cashBuffer: number, maxDebtShare: number}} Cash it keeps back, and the most it borrows against what it owns.
 * @example
 * createTraits(random.stream('traits'), internals); // { cashBuffer: 2210, maxDebtShare: 0.31 }
 */
function createTraits(stream, internals) {
  const { cashBuffer, maxDebtShare } = getRivalTuning(internals);
  return { cashBuffer: stream.int(...cashBuffer), maxDebtShare: stream.float(...maxDebtShare) };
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
 * The next building a world's chains still lack that can be built there.
 * @param {Object} view - The view.
 * @param {Object} world - Stellar object.
 * @returns {{type: string, product: (string|undefined), cost: number}|null} The building, or null when it has them all.
 * @example
 * nextBuilding(view, world); // { type: 'Farm', product: 'yeast', cost: 1300 }
 */
function nextBuilding({ game }, world) {
  const chain = getWorldValueTuning(game.getInternals()).chains[world.className] || [];
  const standing = [...world.buildings.list(), ...world.buildings.queued()];
  const wanted = new Map();
  for (const entry of chain) {
    const [type, product] = entry.split(':');
    wanted.set(entry, (wanted.get(entry) || 0) + 1);
    const have = standing.filter(b => b.type === type && (!product || b.product === product)).length;
    if (have >= wanted.get(entry)) continue;
    const cost = actions.buildCost(game, world, { type, product });
    if (cost !== null) return { type, product, cost };
  }
  return null;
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
  const needed = Math.max(0, price + view.rival.traits.cashBuffer - view.company.getBalance());
  if (needed === 0) return 0;
  return needed <= room(view, extraCollateral) ? needed : null;
}

/**
 * Repay with cash above the buffer: drawing again is free, so idle cash beside a debt only costs interest.
 * @param {Object} view - The view.
 * @returns {Object[]} Events.
 * @example
 * manage(view);
 */
function manage(view) {
  const spare = view.company.getBalance() - view.rival.traits.cashBuffer;
  if (spare <= 0 || view.company.getOutstandingDebt() <= 0) return [];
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
 * Where to go: a world with a building it can pay for; with every world full, a world it can buy; with none known, an
 * unexplored system. Otherwise it waits for the money.
 * @param {Object} view - The view.
 * @returns {{systemId: number, worldId: (number|null)}|null} The trip, or null to stay.
 * @example
 * chooseDestination(view); // { systemId: 4, worldId: 11 }
 */
function chooseDestination(view) {
  const { game, rival, random } = view;
  const universe = game.getUniverse();
  const routes = routesFrom(universe, rival.location);
  const trip = world => ({ systemId: world.location, worldId: world.id,
    ticks: (routes.get(world.location)?.ticks ?? Infinity) + (rival.at === world.id ? 0 : 1) });

  const wanting = ownWorlds(view).map(world => ({ world, next: nextBuilding(view, world) })).filter(({ next }) => next);
  if (wanting.length > 0) {
    const ready = wanting.filter(({ next }) => loanFor(view, next.cost) !== null).map(({ world }) => trip(world));
    return strip(nearest(ready, random));
  }

  const chains = getWorldValueTuning(game.getInternals()).chains;
  const known = universe.stellarObjects.filter(world => isForSale(world) && chains[world.className] &&
    rival.hasExplored(world.location));
  if (known.length > 0) {
    const affordable = known.filter(world => {
      const price = askingPrice(game, world);
      return loanFor(view, price, price) !== null;
    });
    return strip(nearest(affordable.map(trip), random));
  }

  const unexplored = [...routes].filter(([systemId]) => !rival.hasExplored(systemId))
    .map(([systemId, { ticks }]) => ({ systemId, worldId: null, ticks }));
  return strip(nearest(unexplored, random));
}

/**
 * A destination without the distance used to choose it.
 * @param {Object|null} place - With `systemId` and `worldId`.
 * @returns {{systemId: number, worldId: (number|null)}|null} The trip.
 * @example
 * strip({ systemId: 4, worldId: null, ticks: 9 }); // { systemId: 4, worldId: null }
 */
function strip(place) {
  return place ? { systemId: place.systemId, worldId: place.worldId } : null;
}

/**
 * Buy the world if it came for that, then build all it can there.
 * @param {Object} view - The view.
 * @param {Object} world - The world the ship is at.
 * @returns {Object[]} Events.
 * @example
 * visit(view, world);
 */
function visit(view, world) {
  const { game, company } = view;
  const events = [];
  const borrowFor = (price, extraCollateral = 0) => {
    const loan = loanFor(view, price, extraCollateral);
    if (loan === null) return false;
    if (loan === 0) return true;
    const event = actions.borrow(view, loan, extraCollateral);
    if (event) events.push(event);
    return Boolean(event);
  };

  if (isForSale(world) && ownWorlds(view).every(own => !nextBuilding(view, own))) {
    const price = askingPrice(game, world);
    if (borrowFor(price, price)) {
      events.push(...[actions.buyWorld(view, world)].filter(Boolean));
    }
  }
  if (world.owner !== company.name) return events;
  for (let next = nextBuilding(view, world); next && borrowFor(next.cost); next = nextBuilding(view, world)) {
    const built = actions.build(view, world, next);
    if (!built) break;
    events.push(built);
  }
  return events;
}

module.exports = { id: 'chain_builder', createTraits, manage, chooseDestination, visit, nextBuilding };
