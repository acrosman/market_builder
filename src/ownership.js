/**
 * Who owns a world (M3.1). A world names its owner and a company lists its worlds; `transferWorld()` changes both
 * together, so they can't disagree. It moves no money: what a world costs is up to the caller (src/acquisition.js).
 */
const { INDEPENDENT_OWNER } = require('./corporation');

/**
 * The system every game starts in. Its worlds are neutral territory: no company, the player's or a rival's, ever owns
 * one (D-165).
 * @type {number}
 */
const NEUTRAL_SYSTEM_ID = 1;

/**
 * Give a world to a company, or make it independent. Its buildings, those under construction included, stay on it and
 * work for the new owner. Goods the old owner stored there go to the new one; goods at a world nobody owns are lost.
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
  for (const previous of game.getCorporations()) {
    if (previous === company) continue;
    previous.removeStellarObject(world.id);
    const stock = previous.clearStockAt(world.id);
    if (company) {
      Object.entries(stock).forEach(([goodName, units]) => company.addStock(world.id, goodName, units));
    }
    if (previous.getHomeWorldId() === world.id) {
      previous.setHomeWorldId(null);
    }
  }
  world.setOwner(company ? company.name : INDEPENDENT_OWNER);
  company?.addStellarObject(world.id);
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

module.exports = { NEUTRAL_SYSTEM_ID, transferWorld, isUnowned, isNeutral, isForSale };
