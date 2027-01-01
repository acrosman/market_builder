/**
 * Who owns a world (M3.1). A world names its owner and a company lists its worlds; `transferWorld()` changes both
 * together, so they can't disagree. It moves no money: what a world costs is up to the caller (src/acquisition.js).
 */
const { createBuildingPricer } = require('./companyValue');
const { INDEPENDENT_OWNER } = require('./corporation');
const { daysPassed } = require('./time/calendar');

/**
 * The system every game starts in. Its worlds are neutral territory: no company, the player's or a rival's, ever owns
 * one (D-165).
 * @type {number}
 */
const NEUTRAL_SYSTEM_ID = 1;

/**
 * The most valuable world a company owns, its buildings included.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation.
 * @param {number|null} [exceptId=null] - A world to leave out, such as one it is selling.
 * @returns {Object|null} Stellar object, or null for none.
 * @example
 * mostValuableWorld(game, company, home.id)?.name; // 'Haven'
 */
function mostValuableWorld(game, company, exceptId = null) {
  const priceBuildings = createBuildingPricer(game);
  const worth = world => world.value + priceBuildings(world);
  return company.stellarObjects.filter(id => id !== exceptId).map(id => game.findStellarObject(id)).filter(Boolean)
    .sort((a, b) => worth(b) - worth(a) || a.id - b.id)[0] || null;
}

/**
 * Give a company that has worlds but no home world one: its most valuable (D-204).
 * @param {Object} game - The game.
 * @param {Object} company - Corporation.
 * @returns {void}
 * @example
 * ensureHomeWorld(game, company);
 */
function ensureHomeWorld(game, company) {
  if (company.getHomeWorldId() === null && company.stellarObjects.length > 0) {
    company.setHomeWorldId(mostValuableWorld(game, company)?.id ?? null);
  }
}

/**
 * Give a world to a company, or make it independent. Its buildings, those under construction included, stay on it and
 * work for the new owner. Goods the old owner stored there go to the new one; goods at a world nobody owns are lost. A company
 * that loses its home world makes its most valuable world home.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @param {Object|null} company - The new owner, or null for nobody.
 * @returns {void}
 * @throws {Error} When a company would get a world in neutral territory; callers check `isForSale()` first.
 * @example
 * transferWorld(game, world, company);
 */
function transferWorld(game, world, company) {
  if (company && isNeutral(world)) {
    throw new Error(`${world.name} is neutral territory; ${company.name} can't own it`);
  }
  if (!company || !company.stellarObjects.includes(world.id)) {
    world.setOwnedSince(company ? daysPassed(game) : null);
  }
  for (const previous of game.getCorporations()) {
    if (previous === company) continue;
    previous.removeStellarObject(world.id);
    const stock = previous.clearStockAt(world.id);
    if (company) {
      Object.entries(stock).forEach(([goodName, units]) => company.addStock(world.id, goodName, units));
    }
    if (previous.getHomeWorldId() === world.id) {
      previous.setHomeWorldId(null);
      ensureHomeWorld(game, previous);
    }
  }
  world.setOwner(company ? company.name : INDEPENDENT_OWNER);
  if (company) {
    company.addStellarObject(world.id);
    ensureHomeWorld(game, company);
  }
}

/**
 * Whether a company may sell or abandon a world: its own, and not its last (D-204).
 * @param {Object|null} company - Corporation.
 * @param {Object} world - Stellar object.
 * @returns {boolean} True when it may.
 * @example
 * canGiveUp(company, home); // false while it is the only world
 */
function canGiveUp(company, world) {
  return Boolean(company) && company.stellarObjects.length > 1 && company.stellarObjects.includes(world.id);
}

/**
 * Whether anyone owns a world.
 * @param {Object} world - Stellar object.
 * @returns {boolean} True when nobody does.
 * @example
 * isUnowned(world); // true
 */
function isUnowned(world) {
  return world.owner === INDEPENDENT_OWNER;
}

/**
 * Whether a world is neutral territory, which nobody can ever own (D-165).
 * @param {Object} world - Stellar object.
 * @returns {boolean} True for every world in the starting system.
 * @example
 * isNeutral(world); // false
 */
function isNeutral(world) {
  return world.location === NEUTRAL_SYSTEM_ID;
}

/**
 * Whether a company can buy a world: nobody owns it (D-159) and it isn't neutral territory (D-165).
 * @param {Object} world - Stellar object.
 * @returns {boolean} True when it is for sale.
 * @example
 * isForSale(world); // true
 */
function isForSale(world) {
  return isUnowned(world) && !isNeutral(world);
}

module.exports = { NEUTRAL_SYSTEM_ID, mostValuableWorld, ensureHomeWorld, transferWorld, canGiveUp, isUnowned, isNeutral, isForSale };
