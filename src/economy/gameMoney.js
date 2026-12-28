/**
 * A game's money state, and the game-wide money operations: the `Money` totals plus the bank, galaxy
 * and escrow reserves, grouping every holder for audits, and saving and restoring that state. Moved out of `game.js` to
 * keep it under the project's 1000-line threshold; the `Game` methods of the same names delegate here, and
 * each function takes the game as its first argument.
 */
const { Money } = require('./money');
const { Reserve } = require('./reserve');

/**
 * Fresh money state for a new game: nothing endowed yet, and empty reserves. `openBooks()` endows the bank and
 * galaxy once the game is set up; escrow holds what remote orders on their way will pay (M1.8).
 * @returns {{money: Money, bank: Reserve, galaxy: Reserve, escrow: Reserve}} The state a `Game` keeps.
 * @example
 * this.economy = createGameMoney();
 */
function createGameMoney() {
  return {
    money: new Money(),
    bank: new Reserve('bank'),
    galaxy: new Reserve('galaxy'),
    escrow: new Reserve('escrow')
  };
}

/**
 * Check a money state before a game adopts it.
 * @param {*} state - Candidate `{ money, bank, galaxy, escrow }`.
 * @returns {{money: Money, bank: Reserve, galaxy: Reserve, escrow: Reserve}} The same state.
 * @throws {TypeError} When any part is the wrong type.
 * @example
 * game.economy = assertGameMoney(state);
 */
function assertGameMoney(state) {
  const reserves = [state?.bank, state?.galaxy, state?.escrow];
  if (!(state?.money instanceof Money) || !reserves.every(reserve => reserve instanceof Reserve)) {
    throw new TypeError('Money state needs a Money and three Reserves (bank, galaxy, escrow)');
  }
  return state;
}

/**
 * Every money holder in a game, grouped by kind, for `money.audit()` and reports of money by kind of holder.
 * @param {Object} game - The game.
 * @returns {{player: Object[], npcs: Object[], companies: Object[], worlds: Object[], bank: Object[],
 *   galaxy: Object[], escrow: Object[]}} Holders by kind.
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
    galaxy: [game.getGalaxy()],
    escrow: [game.getEscrow()]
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
 * The money state as save data: the `Money` totals and the reserves. Holder balances are saved with the
 * holders themselves.
 * @param {Object} game - The game.
 * @returns {{money: Object, bank: Object, galaxy: Object, escrow: Object}} Plain data for the save file.
 * @example
 * const saveData = { ...otherFields, ...getMoneySaveData(game) };
 */
function getMoneySaveData(game) {
  return {
    money: game.getMoney().toJSON(),
    bank: game.getBank().toJSON(),
    galaxy: game.getGalaxy().toJSON(),
    escrow: game.getEscrow().toJSON()
  };
}

/**
 * Rebuild a money state from save data written by `getMoneySaveData()`.
 * @param {{money: Object, bank: Object, galaxy: Object, escrow: (Object|undefined)}} saveData - The save file's
 *   fields. Saves from before M1.8 have no escrow, and nothing in it.
 * @returns {{money: Money, bank: Reserve, galaxy: Reserve, escrow: Reserve}} The restored state, for `game.restoreMoney()`.
 * @example
 * game.restoreMoney(restoreGameMoney(saveData));
 */
function restoreGameMoney(saveData) {
  return {
    money: Money.fromJSON(saveData.money),
    bank: Reserve.fromJSON(saveData.bank),
    galaxy: Reserve.fromJSON(saveData.galaxy),
    escrow: Reserve.fromJSON(saveData.escrow || { name: 'escrow', balance: 0 })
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
