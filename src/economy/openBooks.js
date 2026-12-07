/**
 * Open a new game's books: every credit the game starts with is endowed here, or by the starting package for
 * company cash, so `money.audit()` balances from the first tick.
 */
const { REASONS } = require('./money');
const { getMoneyTuning, healthyWallet } = require('./wallets');

/**
 * Endow a new game's opening balances:
 * - the player's and NPCs' starting credits (set by their constructors) are counted as endowed
 * - each world's wallet gets its healthy size (D-39)
 * - the bank and the galaxy get their reserves from the `money` tuning block
 *
 * Company cash is endowed by `applyStartingPackage()`. Call once, after the player and NPCs exist.
 * @param {Object} game - The game being set up.
 * @returns {void}
 * @example
 * openBooks(game);
 */
function openBooks(game) {
  const money = game.getMoney();
  const internals = game.getInternals();
  const { bankReserves, galaxyReserves } = getMoneyTuning(internals);

  money.recordOpeningBalance(game.getPlayer());
  game.getNPCs().forEach(npc => money.recordOpeningBalance(npc));

  game.getUniverse().stellarObjects.forEach(world => {
    const wallet = healthyWallet(world, internals);
    if (wallet > 0) {
      money.endow(world, wallet, REASONS.OPENING_BALANCE);
    }
  });

  if (bankReserves > 0) money.endow(game.getBank(), bankReserves, REASONS.OPENING_BALANCE);
  if (galaxyReserves > 0) money.endow(game.getGalaxy(), galaxyReserves, REASONS.OPENING_BALANCE);
}

module.exports = { openBooks };
