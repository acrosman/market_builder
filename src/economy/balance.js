/**
 * The balance protocol every money holder implements (player, NPCs, companies, worlds, bank, galaxy).
 *
 * A holder exposes `getBalance()` for anyone to read, and a method keyed by `SET_BALANCE` that only
 * `src/economy/money.js` calls. Keying the setter by a symbol keeps balance changes out of reach of ordinary
 * code: there is no `addCredits()` to call by accident, and a test fails if any other module uses the symbol.
 * See `src/CLAUDE.md` ("Money").
 */

/**
 * Key of the method that sets a holder's balance. Only money.js may call it.
 * @type {symbol}
 */
const SET_BALANCE = Symbol('setBalance');

/**
 * Whether a value implements the balance protocol.
 * @param {*} holder - Candidate holder.
 * @returns {boolean} True when it has `getBalance()` and a `SET_BALANCE` method.
 * @example
 * isMoneyHolder(game.getPlayer()); // true
 */
function isMoneyHolder(holder) {
  return Boolean(holder) &&
    typeof holder.getBalance === 'function' &&
    typeof holder[SET_BALANCE] === 'function';
}

module.exports = { SET_BALANCE, isMoneyHolder };
