/**
 * Who owns a world (M3.1). A world names its owner and a company lists its worlds; `transferWorld()` changes both
 * together, so they can't disagree. It moves no money: what a world costs is up to the caller (src/acquisition.js).
 */
const { INDEPENDENT_OWNER } = require('./corporation');

/**
 * Give a world to a company, or make it independent. Its buildings, those under construction included, stay on it and
 * work for the new owner. Goods the old owner stored there go to the new one; goods at a world nobody owns are lost.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @param {Object|null} company - The new owner, or null for nobody.
 * @returns {void}
 * @example
 * transferWorld(game, world, company);
 */
function transferWorld(game, world, company) {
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
 * @returns {boolean} True when nobody does, so it is for sale (D-159).
 * @example
 * isUnowned(world); // true
 */
function isUnowned(world) {
  return world.owner === INDEPENDENT_OWNER;
}

module.exports = { transferWorld, isUnowned };
