/**
 * What would pay at a world (M4.1b, D-185): the buildings a company could add there, and what each set would earn.
 *
 * Every good the people there want gives a candidate or two, sized to what the world's buildings lack. A quick sum ranks
 * them, then the best few run through the player's own settled estimate (src/economy/estimates.js), which counts how far
 * the output would push the price (M2.5) and what other companies already make. That takes about 35 ms a candidate, so
 * `planWorld()` is for now and then, never for every world every day.
 */
const { dailyBasket, factoryDailyUse, ownDailyCapacity } = require('../economy/demand');
const { settleWorld, settledWorldNet } = require('../economy/estimates');
const { dailyOutput, dailyUpkeepCredits } = require('../economy/production');
const { isRetailCenter } = require('../economy/retail');
const { maxPerWorld } = require('../buildings');
const { galaxyPrice, productionFactorFor } = require('../pricing');
const { recipeRating, runsPerDay } = require('../recipes');
const { buildCost } = require('./actions');
const { getRivalTuning } = require('./tuning');

/** About what a market pays for a good it has plenty of, as a share of the good's price there; for ranking only. */
const SETTLED_SELL_SHARE = 0.5;

/** A maker is added once what is missing passes this share of what one makes: a tenth of a mill isn't worth a mill. */
const WORTH_ADDING = 0.25;

/**
 * A world with its queue finished, as much of one as the demand helpers read.
 * @param {Object} world - Stellar object.
 * @returns {Object} A read-only stand-in with `buildings.list()`.
 * @example
 * ownDailyCapacity(finished(world), goodsData.flour, internals);
 */
function finished(world) {
  const instances = [...world.buildings.list(), ...world.buildings.queued()];
  return { productivityModifiers: world.productivityModifiers, population: world.population, className: world.className,
    buildings: { list: () => instances } };
}

/**
 * The best building to make a good with at a world.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @param {string} goodName - Good id.
 * @returns {{type: string, product: string, perDay: number, inputs: Object<string, number>}|null} The building, what it
 *   makes in a day and what it uses; null when nothing can make the good there.
 * @example
 * makerOf(game, farmWorld, 'flour'); // { type: 'Factory', product: 'flour', perDay: 24, inputs: { wheat: 24 } }
 */
function makerOf(game, world, goodName) {
  const goodsData = game.getMarket().getGoodsData();
  const buildingsData = game.getBuildingsData();
  const internals = game.getInternals();
  const options = goodsData[goodName].madeBy.map(({ building, recipe: id }) => {
    if (id === null) {
      return { type: building, product: goodName, inputs: {},
        perDay: dailyOutput(world, buildingsData[building], goodName, goodsData, internals) };
    }
    const recipe = game.getRecipes()[id];
    const runs = runsPerDay(buildingsData[building], recipeRating(world, recipe), internals);
    return { type: building, product: id, perDay: runs * recipe.outputs[goodName],
      inputs: Object.fromEntries(Object.entries(recipe.inputs).map(([input, perRun]) => [input, perRun * runs])) };
  });
  return options.filter(({ perDay }) => perDay > 0).sort((a, b) => b.perDay - a.perDay)[0] || null;
}

/**
 * Add what it takes to make more of a good at a world to a list, raw goods first.
 * @param {Object} game - The game.
 * @param {Object} world - From `finished()`.
 * @param {string} goodName - Good id.
 * @param {number} units - Units a day wanted beyond what buildings there already use.
 * @param {boolean} full - True to feed the chain fully; false for at most one new building a stage.
 * @param {Object[]} list - Buildings so far, added to.
 * @returns {boolean} False when something in the chain can't be made there.
 * @example
 * addChain(game, finished(world), 'bread', 60, false, list);
 */
function addChain(game, world, goodName, units, full, list) {
  const good = game.getMarket().getGoodsData()[goodName];
  const internals = game.getInternals();
  const capacity = ownDailyCapacity(world, good, internals);
  const spare = Math.max(0, capacity - factoryDailyUse(world, good, internals));
  const maker = makerOf(game, world, goodName);
  if (!maker) return spare > 0;
  const missing = Math.max(0, (units - spare) / maker.perDay);
  const count = full ? Math.ceil(missing - WORTH_ADDING) : Number(spare === 0);
  if (count <= 0) return true;
  for (const [input, perDay] of Object.entries(maker.inputs)) {
    if (!addChain(game, world, input, perDay * Math.min(count, missing), full, list)) return false;
  }
  for (let added = 0; added < count; added++) {
    list.push({ type: maker.type, product: maker.product });
  }
  return true;
}

/**
 * Whether a world has the room and the building limits for a set of buildings, those it would reopen aside.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @param {Object[]} builds - From a candidate.
 * @returns {boolean} True when they fit.
 * @example
 * fits(game, world, [{ type: 'Farm', product: 'cotton' }]); // true
 */
function fits(game, world, builds) {
  const added = builds.filter(({ reopen }) => reopen === undefined);
  const { used, limit } = world.getBuildingSlots();
  return used + added.length <= limit && added.every(({ type }) => world.buildings.count(type) +
    added.filter(other => other.type === type).length <= maxPerWorld(game.getBuildingsData()[type]));
}

/**
 * Use mothballed buildings that make the same thing before building new ones.
 * @param {Object} world - Stellar object.
 * @param {Object[]} builds - `{ type, product }` each.
 * @returns {Object[]} The same, with `reopen` (a building id) on those a mothballed building can stand in for.
 * @example
 * reuseMothballed(world, [{ type: 'Farm', product: 'wheat' }]); // [{ type: 'Farm', product: 'wheat', reopen: 1 }]
 */
function reuseMothballed(world, builds) {
  const idle = world.buildings.list().filter(({ mothballed }) => mothballed);
  return builds.map((build) => {
    const index = idle.findIndex(({ type, product }) => type === build.type && (product ?? undefined) === build.product);
    return index < 0 ? build : { ...build, reopen: idle.splice(index, 1)[0].id };
  });
}

/**
 * The sets of buildings worth thinking about at a world, before any is estimated.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @returns {{product: string, kind: ('chain'|'feed'|'retail'), builds: Object[], cost: number, quickNet: number}[]}
 *   Candidates that fit there. `quickNet` is a rough credits a day, for ranking chains against each other.
 * @example
 * candidatesAt(game, farmWorld).map(({ product }) => product); // ['bread', 'bread', 'clothing', ...]
 */
function candidatesAt(game, world) {
  if (!world.marketState) return [];
  const goodsData = game.getMarket().getGoodsData();
  const buildingsData = game.getBuildingsData();
  const internals = game.getInternals();
  const after = finished(world);
  const found = [];
  const add = (kind, product, plain, sales) => {
    const builds = reuseMothballed(world, plain);
    if (builds.length === 0 || !fits(game, world, builds)) return;
    const costs = builds.map(build => (build.reopen === undefined ? buildCost(game, world, build) : 0));
    if (costs.includes(null)) return;
    const upkeep = builds.reduce((sum, { type }) => sum + dailyUpkeepCredits(buildingsData[type], internals), 0);
    found.push({ product, kind, builds, cost: costs.reduce((sum, cost) => sum + cost, 0), quickNet: sales - upkeep });
  };

  for (const [goodName, wanted] of Object.entries(dailyBasket(world, internals))) {
    const good = goodsData[goodName];
    const unmet = wanted - ownDailyCapacity(after, good, internals);
    const maker = makerOf(game, world, goodName);
    if (!maker || unmet <= 0) continue;
    const price = galaxyPrice(good) * productionFactorFor(good, world.productivityModifiers?.[good.category] || 0);
    const sales = Math.min(unmet, maker.perDay) * price * SETTLED_SELL_SHARE;
    const chains = [false, true].map((full) => {
      const list = [];
      return addChain(game, after, goodName, maker.perDay, full, list) ? list : [];
    });
    add('chain', goodName, chains[0], sales);
    if (chains[1].length !== chains[0].length) add('chain', goodName, chains[1], sales);
  }

  // Another maker of whatever the world's own factories are shortest of.
  const shortest = Object.entries(goodsData)
    .map(([goodName, good]) => ({ goodName, use: factoryDailyUse(after, good, internals),
      made: ownDailyCapacity(after, good, internals) }))
    .filter(({ use, made }) => use > made).sort((a, b) => (a.made / a.use) - (b.made / b.use))[0];
  const feeder = shortest && makerOf(game, world, shortest.goodName);
  if (feeder) add('feed', shortest.goodName, [{ type: feeder.type, product: feeder.product }], 0);

  const center = Object.keys(buildingsData).find(type => isRetailCenter(buildingsData[type]));
  if (center) add('retail', center, [{ type: center }], 0);
  return found;
}

/**
 * Make a plan's changes on a copied world.
 * @param {Object} copy - The copy.
 * @param {Object[]} builds - From a candidate.
 * @returns {void}
 * @example
 * settledWorldNet(game, world, company, copy => applyBuilds(copy, builds));
 */
function applyBuilds(copy, builds) {
  for (const { type, product, reopen } of builds) {
    if (reopen === undefined) {
      copy.buildings.add(type, { product: product ?? null });
    } else {
      copy.buildings.setMothballed(reopen, false);
    }
  }
}

/**
 * What a change in galaxy prices would do to a company's sales on its other worlds, which a plan's own estimate leaves out.
 * @param {Object} view - A strategy's view.
 * @param {Object} world - The world the plan is for.
 * @param {PriceIndex} before - Levels without the plan.
 * @param {PriceIndex} after - Levels with it.
 * @returns {number} Credits a day, below 0 when the plan would undercut the company's own goods.
 * @example
 * effectElsewhere(view, home, before.prices, after.prices); // -140
 */
function effectElsewhere({ game, company }, world, before, after) {
  const goodsData = game.getMarket().getGoodsData();
  const flows = game.getPriceIndex().getFlows();
  let change = 0;
  for (const id of company.stellarObjects.filter(other => other !== world.id)) {
    const { made = {}, used = {} } = flows[id] || {};
    for (const goodName of new Set([...Object.keys(made), ...Object.keys(used)])) {
      const sold = (made[goodName] || 0) - (used[goodName] || 0);
      change += sold * goodsData[goodName].value * SETTLED_SELL_SHARE * (after.getLevel(goodName) - before.getLevel(goodName));
    }
  }
  return change;
}

/**
 * Whether a plan would put more of a good on the market while its price is low, or would be: no rival adds to a glut. Judged
 * by output, since a price already at its floor can't fall further.
 * @param {Object} world - The world the plan is for.
 * @param {PriceIndex} before - Levels and flows without the plan, settled.
 * @param {PriceIndex} after - The same with it.
 * @param {number} lowest - Level below which it adds nothing.
 * @returns {boolean} True when the plan adds to a good that would end up below it.
 * @example
 * addsToGlut(home, before.prices, after.prices, 0.9); // true for a tenth bakery
 */
function addsToGlut(world, before, after, lowest) {
  const surplus = (prices, goodName) => {
    const { made = {}, used = {} } = prices.getFlows()[world.id] || {};
    return (made[goodName] || 0) - (used[goodName] || 0);
  };
  return Object.keys(after.levels).some(goodName => after.getLevel(goodName) < lowest &&
    surplus(after, goodName) > surplus(before, goodName) + 1);
}

/**
 * The best set of buildings a company could add at a world, by how soon it pays for itself.
 * @param {Object} view - A strategy's view.
 * @param {Object} world - The world, its own or one it might buy.
 * @param {Object<string, number>} [taste={}] - How much the company favors a good, by good id; 1 for one not named.
 * @returns {{product: string, builds: Object[], cost: number, gain: number}|null} The set, what it costs and what it would add
 *   to the company's net a day; null when nothing would earn anything.
 * @example
 * planWorld(view, home); // { product: 'furniture', builds: [...], cost: 11200, gain: 390 }
 */
function planWorld({ game, company }, world, taste = {}) {
  const { plansCompared, lowestLevel } = getRivalTuning(game.getInternals());
  const liking = product => taste[product] ?? 1;
  const candidates = candidatesAt(game, world);
  const chains = candidates.filter(({ kind, quickNet }) => kind === 'chain' && quickNet > 0)
    .sort((a, b) => (b.quickNet * liking(b.product) / (b.cost + 1)) - (a.quickNet * liking(a.product) / (a.cost + 1)))
    .slice(0, plansCompared);
  const compared = [...chains, ...candidates.filter(({ kind }) => kind !== 'chain')];
  if (compared.length === 0) return null;

  const before = settleWorld(game, world, company);
  const plans = [];
  for (const { product, builds, cost } of compared) {
    const after = settleWorld(game, world, company, copy => applyBuilds(copy, builds));
    const elsewhere = effectElsewhere({ game, company }, world, before.prices, after.prices);
    const gain = Math.round(after.net - before.net + elsewhere);
    if (gain > 0 && !addsToGlut(world, before.prices, after.prices, lowestLevel)) plans.push({ product, builds, cost, gain });
  }
  return plans.sort((a, b) => (b.gain * liking(b.product) / (b.cost + 1)) - (a.gain * liking(a.product) / (a.cost + 1)))[0] || null;
}

/**
 * The buildings at a world that the company would be better off without, worst first. Judged by the last week's books, and
 * then by the settled estimate, since a building can lose money and still feed one that earns it back.
 * @param {Object} view - A strategy's view.
 * @param {Object} world - A world the company owns.
 * @param {number} [most=3] - The most to look at; each takes an estimate.
 * @returns {number[]} Building ids to mothball.
 * @example
 * losingBuildings(view, home); // [1]
 */
function losingBuildings({ game, company }, world, most = 3) {
  if (world.buildings.queued().length > 0) return []; // A chain still going up loses money until it is whole
  const days = company.ledger.getDays().map(({ worlds }) => worlds[world.id]?.buildings || {});
  const suspects = world.buildings.list().filter(({ mothballed }) => !mothballed).map(({ id }) => {
    const nets = days.map(buildings => buildings[id]?.net).filter(Number.isFinite);
    return { id, days: nets.length, net: nets.reduce((sum, net) => sum + net, 0) };
  }).filter(entry => entry.days > 0 && entry.days === days.length && entry.net < 0)
    .sort((a, b) => a.net - b.net).slice(0, most);
  if (suspects.length === 0) return [];

  const closed = [];
  let best = settledWorldNet(game, world, company);
  for (const { id } of suspects) {
    const net = settledWorldNet(game, world, company, copy =>
      [...closed, id].forEach(buildingId => copy.buildings.setMothballed(buildingId, true)));
    if (net > best + 1) {
      closed.push(id);
      best = net;
    }
  }
  return closed;
}

module.exports = { makerOf, candidatesAt, planWorld, losingBuildings };
