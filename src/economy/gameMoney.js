/**
 * A game's money state (with its galaxy prices since M2.5), and the game-wide money operations: the `Money` totals plus the bank and galaxy
 * reserves, grouping every holder for audits, and saving and restoring that state. Moved out of `game.js` to
 * keep it under the project's 1000-line threshold; the `Game` methods of the same names delegate here, and
 * each function takes the game as its first argument.
 */
const { Money } = require('./money');
const { Reserve } = require('./reserve');
const { PriceIndex } = require('./priceIndex');

/**
 * Fresh money state for a new game: nothing endowed yet, and empty bank and galaxy reserves.
 * `openBooks()` endows them once the game is set up.
 * @returns {{money: Money, bank: Reserve, galaxy: Reserve, priceIndex: PriceIndex}} The state a `Game` keeps.
 * @example
 * this.economy = createGameMoney();
 */
function createGameMoney() {
  return { money: new Money(), bank: new Reserve('bank'), galaxy: new Reserve('galaxy'),
    priceIndex: new PriceIndex() };
}

/**
 * Check a money state before a game adopts it.
 * @param {*} state - Candidate `{ money, bank, galaxy, priceIndex }`.
 * @returns {{money: Money, bank: Reserve, galaxy: Reserve, priceIndex: PriceIndex}} The same state.
 * @throws {TypeError} When any part is the wrong type.
 * @example
 * game.economy = assertGameMoney(state);
 */
function assertGameMoney(state) {
  if (!(state?.money instanceof Money) || !(state.bank instanceof Reserve) || !(state.galaxy instanceof Reserve) ||
    !(state.priceIndex instanceof PriceIndex)) {
    throw new TypeError('Money state needs a Money, two Reserves (bank, galaxy) and a PriceIndex');
  }
  return state;
}

/**
 * Every money holder in a game, grouped by kind, for `money.audit()` and reports of money by kind of holder.
 * @param {Object} game - The game.
 * @returns {{player: Object[], npcs: Object[], companies: Object[], worlds: Object[], bank: Object[],
 *   galaxy: Object[]}} Holders by kind.
 * @example
 * const holders = getMoneyHolders(game);
 */
function getMoneyHolders(game) {
  const player = game.getPlayer();
  return {
    player: player ? [player] : [],
    npcs: game.getNPCs(),
    companies: game.getCorporations(),
    worlds: [...game.getUniverse().stellarObjects],
    bank: [game.getBank()],
    galaxy: [game.getGalaxy()]
  };
}

/**
 * Check money conservation for a game. See `Money.audit()`.
 * @param {Object} game - The game.
 * @returns {Object} Audit result: `{ balanced, totalEndowed, totalBalances, difference, byGroup }`.
 * @example
 * expect(auditMoney(game).balanced).toBe(true);
 */
function auditMoney(game) {
  return game.getMoney().audit(getMoneyHolders(game));
}

/**
 * The money state as save data: the `Money` totals, both reserves and the price index. Holder balances are saved with the
 * holders themselves.
 * @param {Object} game - The game.
 * @returns {{money: Object, bank: Object, galaxy: Object, priceIndex: Object}} Plain data for the save file.
 * @example
 * const saveData = { ...otherFields, ...getMoneySaveData(game) };
 */
function getMoneySaveData(game) {
  return {
    money: game.getMoney().toJSON(),
    bank: game.getBank().toJSON(),
    galaxy: game.getGalaxy().toJSON(),
    priceIndex: game.getPriceIndex().toJSON()
  };
}

/**
 * Rebuild a money state from save data written by `getMoneySaveData()`.
 * @param {{money: Object, bank: Object, galaxy: Object, priceIndex: Object}} saveData - The save file's fields.
 * @returns {{money: Money, bank: Reserve, galaxy: Reserve, priceIndex: PriceIndex}} The restored state, for `game.restoreMoney()`.
 * @example
 * game.restoreMoney(restoreGameMoney(saveData));
 */
function restoreGameMoney(saveData) {
  return {
    money: Money.fromJSON(saveData.money),
    bank: Reserve.fromJSON(saveData.bank),
    galaxy: Reserve.fromJSON(saveData.galaxy),
    priceIndex: PriceIndex.fromJSON(saveData.priceIndex)
  };
}

module.exports = {
  createGameMoney,
  assertGameMoney,
  getMoneyHolders,
  auditMoney,
  getMoneySaveData,
  restoreGameMoney
};
