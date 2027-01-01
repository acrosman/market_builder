/**
 * Scenarios for the balance harness: a started game built with no interface, the way a new game is built
 * from the setup screens, plus tuning overrides and buildings placed before day 1.
 *
 * Galaxies:
 * - `default`: generated from the `galaxy` block of `game_internals.json` (the New Universe form's defaults)
 * - `small`: the three-world test universe (`createTestUniverse()`), the case where fixed growth inflated
 * - `{ systemCount, connectionCount, stellarObjectCount }`: generated with those counts, normalized as the
 *   form's input is
 *
 * Extra worlds (D-81): a scenario may hand the company more worlds by class (for example a Metal World, to
 * measure a Mine) before day 1. This is a harness-only shortcut; in the game a company gets more worlds only by
 * buying them, which `buy` does during the run (M3.1, src/sim/purchase.js).
 */

const { Game } = require('../game');
const { createUniverse } = require('../universe');
const { getGalaxyTuning, normalizeGalaxyParams } = require('../galaxy');
const { loadInternals } = require('../internals');
const { loadContent, deepFreeze } = require('../contentCache');
const { constructBuilding, getBuildOptions } = require('../construction');
const { createConstructionPayment } = require('../economy/companyFinance');
const bank = require('../bank');
const { Corporation } = require('../corporation');
const { REASONS } = require('../economy/money');
const { transferWorld, isForSale } = require('../ownership');
const { describeSolvency } = require('../solvency');
const { createTestUniverse } = require('../testFixtures');

const SETTINGS_DIRECTORY = 'data/default/en-us';

/** The player and company every harness game starts with. */
const SIM_PLAYER = Object.freeze({
  name: 'Harness',
  pronouns: { subject: 'they', object: 'them', possessive: 'their', reflexive: 'themself' },
  description: 'Balance harness player',
  corporation: { name: 'Harness Holdings', description: 'Balance harness company' }
});

/**
 * Copy the shipped internals and set values in it by dotted path. Paths must name an existing block; a key
 * may be new within it.
 * @param {Object} internals - Parsed `game_internals.json` (may be frozen; it isn't changed).
 * @param {Object<string, *>} [overrides={}] - Values by path, e.g. `{ 'moneyGrowth.salesShare': 0.1 }`.
 * @returns {Object} A changed copy.
 * @throws {Error} When a path's block doesn't exist.
 * @example
 * applyOverrides(loadInternals(), { 'drift.rate': 0.1 }).drift.rate; // 0.1
 */
function applyOverrides(internals, overrides = {}) {
  const copy = structuredClone(internals);
  for (const [dottedPath, value] of Object.entries(overrides)) {
    const keys = dottedPath.split('.');
    const last = keys.pop();
    let target = copy;
    for (const key of keys) {
      if (typeof target?.[key] !== 'object' || target[key] === null) {
        throw new Error(`Unknown tuning block in override: ${dottedPath}`);
      }
      target = target[key];
    }
    if (keys.length === 0 || last === '') {
      throw new Error(`An override names a key inside a block: ${dottedPath}`);
    }
    target[last] = value;
  }
  return copy;
}

/**
 * Build the scenario's universe.
 * @param {string|Object} galaxy - `default`, `small`, or counts.
 * @param {Object} internals - Tuning in effect.
 * @param {Object} settings - Parsed `game_settings.json`.
 * @param {number} [rivals=0] - Rival companies, each needing a Farm World (M4.1). `small` has none to spare.
 * @returns {Universe} A new universe.
 * @throws {Error} For an unknown galaxy name.
 * @example
 * const universe = buildUniverse('default', internals, settings);
 */
function buildUniverse(galaxy, internals, settings, rivals = 0) {
  if (galaxy === 'small') {
    return createTestUniverse();
  }
  if (galaxy !== 'default' && (typeof galaxy !== 'object' || galaxy === null)) {
    throw new Error(`Unknown galaxy: ${galaxy}`);
  }
  const tuning = getGalaxyTuning(internals);
  const required = settings.starting_system?.required_objects;
  const counts = normalizeGalaxyParams(galaxy === 'default' ? {} : galaxy, tuning,
    Array.isArray(required) ? required.length : 0, 1 + rivals);
  return createUniverse(counts.systemCount, counts.connectionCount, counts.stellarObjectCount, tuning.typeWeights,
    { farmWorlds: 1 + rivals });
}

/**
 * What a building would cost to build on a world now: its build credits plus its build-cost goods at today's
 * prices. Used for the starting buildings, which were granted free.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @param {string} type - Building type.
 * @returns {number|null} Credits, or null when the world doesn't support the type.
 * @example
 * estimateBuildCost(game, homeWorld, 'Farm'); // 1210
 */
function estimateBuildCost(game, world, type) {
  const option = getBuildOptions(world, game.getBuildingsData(), game.getMarket().getGoodsData(),
    game.getInternals(), undefined, game.getRecipes()).find((candidate) => candidate.type === type);
  if (!option) return null;
  return Number(option.buildCost?.credits || 0) + Number(option.goodsTotal || 0);
}

/**
 * Hand the company an unowned world of a class, with a market and room for buildings, as if it had acquired
 * it before day 1 (harness only, D-81). The world keeps its wallet and market.
 * @param {Object} game - Started game.
 * @param {Object} company - The player's company.
 * @param {string} className - Stellar object class, e.g. `Metal World`.
 * @returns {Object} The world.
 * @throws {Error} When the galaxy has no such world left.
 * @example
 * const metalWorld = grantWorld(game, company, 'Metal World');
 */
function grantWorld(game, company, className) {
  const world = game.getUniverse().stellarObjects.find((candidate) =>
    candidate.className === className &&
    isForSale(candidate) &&
    candidate.capabilities?.market === true &&
    candidate.capabilities?.buildings === true &&
    candidate.buildingLimit > 0);
  if (!world) {
    throw new Error(`No unowned ${className} with a market and room for buildings in this galaxy`);
  }
  transferWorld(game, world, company);
  return world;
}

/**
 * Build a scenario's buildings before day 1, paid by the company as the player would pay (topped up from the
 * player's credits). Each goes on the home world, or on the extra world of the class it names.
 * @param {Object} game - Started game.
 * @param {Object} company - The player's company.
 * @param {Object} homeWorld - Its home world.
 * @param {{type: string, product?: string, world?: string}[]} builds - Buildings, in order.
 * @param {Map<string, Object>} [extraWorlds=new Map()] - Extra worlds by class, from `grantWorld()`.
 * @returns {{worldId: number, buildingId: number, type: string, product: string|null, cost: number}[]} What
 *   was queued, with what each cost.
 * @throws {Error} When a building can't be built, with the game's reason, or names a world class the scenario
 *   didn't grant.
 * @example
 * placeBuilds(game, company, homeWorld, [{ type: 'Mine', world: 'Metal World' }], extraWorlds);
 */
function placeBuilds(game, company, homeWorld, builds, extraWorlds = new Map()) {
  const payment = createConstructionPayment({
    money: game.getMoney(),
    company,
    player: game.getPlayer(),
    galaxy: game.getGalaxy(),
    getMessage: (key, vars, fallback) => game.getMessage(key, vars, fallback)
  });
  const pricing = { goodsData: game.getMarket().getGoodsData(), internals: game.getInternals(),
    recipes: game.getRecipes() };
  return builds.map(({ type, product, world: className }) => {
    const world = className ? extraWorlds.get(className) : homeWorld;
    if (!world) {
      throw new Error(`Can't build ${type} on a ${className}: add it with --world first`);
    }
    const result = constructBuilding(world, type, game.getBuildingsData(), payment, pricing, { product });
    if (!result.success) {
      throw new Error(`Can't build ${type}${product ? ` (${product})` : ''}: ${result.reason}`);
    }
    return { worldId: world.id, buildingId: result.buildingId, type, product: result.product, cost: result.totalCost };
  });
}

/**
 * A company that only borrows. It owns no worlds but counts as well covered, so it pays a low rate; at a high one its interest
 * would soon swell the bank's money and hide what its loan does to everyone else's rate.
 */
class OtherBorrower extends Corporation {
  /**
   * What backs its loan: twenty times what it owes.
   * @returns {number} Credits.
   */
  calculateCollateral() {
    return this.getOutstandingDebt() * 20;
  }
}

/**
 * Lend part of the bank's money to a company of its own, which holds ten times what it owes, so it always pays and is never
 * warned. Loan rates rise with what others owe (harness only, M3.4).
 * @param {Object} game - Started game.
 * @param {number} share - Fraction of all the bank's money, below 1.
 * @returns {Object} The company.
 * @throws {Error} For a share that isn't a fraction from 0 up to 1.
 * @example
 * addOtherBorrower(game, 0.4);
 */
function addOtherBorrower(game, share) {
  if (!(share > 0 && share < 1)) {
    throw new Error(`The share others owe must be between 0 and 1, got ${share}`);
  }
  const other = new OtherBorrower('Other Borrower', 'Owes the bank in harness runs', false);
  game.addCorporation(other);
  const debt = Math.round(bank.describeLending(game).funds * share);
  game.getMoney().transfer(game.getBank(), other, debt, REASONS.LOAN_DRAWN);
  other.addDebt(debt);
  game.getMoney().transfer(game.getGalaxy(), other, debt * 9, REASONS.OWNER_INVESTMENT);
  return other;
}

/**
 * Put a company in debt for money it has already spent, past its credit limit if need be (harness only, M3.4).
 * @param {Object} game - Started game.
 * @param {Object} company - Corporation.
 * @param {number} share - Debt ÷ everything it owns, cash included. Above 1 it owes more than it owns.
 * @returns {number} Credits it owes.
 * @throws {Error} When the share isn't a positive number, or the bank doesn't hold that much.
 * @example
 * giveDebt(game, company, 0.7);
 */
function giveDebt(game, company, share) {
  if (!(Number.isFinite(share) && share > 0)) {
    throw new Error(`The debt share must be more than 0, got ${share}`);
  }
  const debt = Math.ceil(describeSolvency(game, company).value * share) - company.getOutstandingDebt();
  if (debt <= 0) return company.getOutstandingDebt();
  const lent = game.getMoney().transfer(game.getBank(), game.getGalaxy(), debt, REASONS.LOAN_DRAWN);
  if (!lent.success) {
    throw new Error(`The bank can't lend ${debt} for a debt share of ${share}`);
  }
  company.addDebt(debt);
  return company.getOutstandingDebt();
}

/**
 * Build a scenario: a started game, its company and home world, the starting buildings with an estimated
 * cost, and any extra buildings queued. Call inside `withRandom()` for a repeatable game.
 * @param {Object} [options={}] - Scenario.
 * @param {string|Object} [options.galaxy='default'] - `default`, `small`, or counts.
 * @param {Object<string, *>} [options.overrides={}] - Tuning by dotted path (see `applyOverrides()`).
 * @param {string[]} [options.worlds=[]] - Classes of extra worlds handed to the company (D-81), one each.
 * @param {{type: string, product?: string, world?: string}[]} [options.builds=[]] - Buildings to queue, on the
 *   home world or on the extra world of the class named in `world`.
 * @param {{good: string, world?: string}[]} [options.holds=[]] - Goods the company holds from day 1 (M2.2,
 *   D-95), on the home world or on the extra world of the class named in `world`.
 * @param {number|string} [options.borrow=0] - Credits the company borrows before the builds are paid (M1.9), or `limit` for all it may.
 * @param {number} [options.debtShare=0] - Debt to start day 1 with, as a fraction of everything the company owns (M3.4). The money
 *   it borrowed is already spent, so its cash stays as it is.
 * @param {number} [options.othersOwe=0] - Fraction of the bank's money lent to another company that always pays (M3.4).
 * @param {string|null} [options.buy=null] - Class of a world the company buys during the run (M3.1). Builds naming that class
 *   wait for it (`waiting`).
 * @param {number} [options.rivals=0] - Rival companies playing alongside (M4.1).
 * @returns {{game: Game, company: Object, homeWorld: Object, extraWorlds: Object[], buildings: Object[],
 *   waiting: Object[]}} The scenario, where `buildings` lists every building's `{ worldId, buildingId, type, product, cost, granted }`.
 * @example
 * const { game, homeWorld } = createScenario({ galaxy: 'small', builds: [{ type: 'Farm', product: 'cotton' }] });
 * createScenario({ worlds: ['Metal World'], builds: [{ type: 'Mine', world: 'Metal World' }] });
 */
function createScenario({ galaxy = 'default', overrides = {}, worlds = [], builds = [], holds = [], borrow = 0, debtShare = 0, othersOwe = 0,
  buy = null, rivals = 0 } = {}) {
  if (buy && worlds.includes(buy)) {
    throw new Error(`${buy} can't be both granted and bought: builds couldn't tell the two apart`);
  }
  const waiting = builds.filter(({ world }) => buy && world === buy);
  const internals = deepFreeze(applyOverrides(loadInternals(), overrides)); // Frozen, as the game's own is
  const settings = loadContent('game_settings', SETTINGS_DIRECTORY);
  const universe = buildUniverse(galaxy, internals, settings, rivals);
  const game = new Game(universe, structuredClone(settings), internals);
  game.initializeGame(structuredClone(SIM_PLAYER), { rivals });

  const company = game.getPlayer().corporation;
  const homeWorld = game.findStellarObject(company.getHomeWorldId());
  const granted = homeWorld.buildings.list().map((instance) => ({
    worldId: homeWorld.id,
    buildingId: instance.id,
    type: instance.type,
    product: instance.product ?? null,
    cost: estimateBuildCost(game, homeWorld, instance.type),
    granted: true
  }));
  const extraWorlds = new Map([...new Set(worlds)].map((className) => [className, grantWorld(game, company, className)]));
  if (othersOwe) {
    addOtherBorrower(game, othersOwe);
  }
  if (borrow) {
    const loan = bank.borrow(game, company, borrow === 'limit' ? bank.describeCredit(game, company).available : borrow);
    if (!loan.success) {
      throw new Error(`Can't borrow ${borrow}: ${loan.reason}${loan.vars.available === undefined ? '' : ` (${loan.vars.available} available)`}`);
    }
  }
  const placed = placeBuilds(game, company, homeWorld, builds.filter(build => !waiting.includes(build)), extraWorlds)
    .map((entry) => ({ ...entry, granted: false }));
  if (debtShare) {
    giveDebt(game, company, debtShare);
  }
  for (const { good, world: className } of holds) {
    const world = className ? extraWorlds.get(className) : homeWorld;
    if (!world || !game.getMarket().getGoodsData()[good]) {
      throw new Error(`Can't hold ${good}${className ? ` on a ${className}` : ''}: unknown good, or add the world with --world first`);
    }
    company.setHeld(world.id, good, true);
  }
  return { game, company, homeWorld, extraWorlds: [...extraWorlds.values()], buildings: [...granted, ...placed], waiting };
}

module.exports = {
  SIM_PLAYER,
  applyOverrides,
  buildUniverse,
  estimateBuildCost,
  grantWorld,
  placeBuilds,
  addOtherBorrower,
  giveDebt,
  createScenario
};
