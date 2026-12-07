/**
 * IPC handlers for company money: the player investing in a company, and company loans from the bank.
 * Every movement goes through `src/economy/companyFinance.js` and the game's `Money`.
 *
 * The rest of the company handlers (profile, dividends, shares) still live in `src/windowManager.js`; M1.8
 * moves them here (#50).
 */
const { transferToCompany, takeCompanyLoan, repayCompanyLoan } = require('../economy/companyFinance');

/**
 * English fallbacks for each finance result, used only when a message key is missing.
 * @type {Readonly<Object<string, string>>}
 */
const FALLBACKS = Object.freeze({
  invalid_amount: 'Enter a whole number of credits greater than 0.',
  insufficient_credits: 'You only have {available} cr.',
  insufficient_cash: '{companyName} only has {available} cr.',
  bank_reserves_short: 'The bank can lend at most {available} cr right now.',
  unknown_loan: 'That loan was not found.',
  invested: 'You put {amount} cr into {companyName}.',
  loan_taken: '{companyName} borrowed {amount} cr from the bank.',
  loan_repaid: '{companyName} repaid {amount} cr to the bank.'
});

/**
 * Register the company money handlers.
 * @param {Object} dependencies - What the handlers need from `windowManager.js`.
 * @param {Object} dependencies.ipcMain - Electron ipcMain instance.
 * @param {Function} dependencies.getCurrentGame - Returns the active game, or null.
 * @param {Function} dependencies.findPlayerControlledCorporation - `(name) => Corporation|null`.
 * @param {Function} dependencies.getCompanyManagementState - `(corporation) => Object|null`.
 * @param {Function} dependencies.getMessageText - `(key, vars, fallback) => string`.
 * @returns {void}
 * @example
 * registerCompanyHandlers({ ipcMain, getCurrentGame, findPlayerControlledCorporation, getCompanyManagementState, getMessageText });
 */
function registerCompanyHandlers({
  ipcMain,
  getCurrentGame,
  findPlayerControlledCorporation,
  getCompanyManagementState,
  getMessageText
}) {
  /**
   * Turn a finance result into the reply the company window shows.
   * @param {Object} corporation - Company acted on.
   * @param {{success: boolean, reason?: string, vars?: Object}} result - From companyFinance.
   * @param {string} successKey - Result key used on success.
   * @param {Object} [extra={}] - More reply fields (such as the loan).
   * @returns {Object} `{ success, reason?, message, company, ... }`.
   * @example
   * reply(company, result, 'invested', {});
   */
  function reply(corporation, result, successKey, extra = {}) {
    const key = result.success ? successKey : result.reason;
    const vars = { companyName: corporation.name, ...(result.vars || {}), ...(extra.vars || {}) };
    return {
      success: result.success,
      ...(result.success ? {} : { reason: result.reason }),
      ...(extra.loan ? { loan: extra.loan } : {}),
      message: getMessageText(`company_management.results.${key}`, vars, FALLBACKS[key] || ''),
      company: getCompanyManagementState(corporation)
    };
  }

  // IPC: Move some of the player's own credits into a company they control.
  ipcMain.handle('transfer-to-company', (event, payload = {}) => {
    const game = getCurrentGame();
    const corporation = findPlayerControlledCorporation(payload.companyName);
    if (!game || !corporation) {
      return { success: false };
    }
    const amount = Number(payload.amount);
    const result = transferToCompany(game.getMoney(), game.getPlayer(), corporation, amount);
    return reply(corporation, result, 'invested', { vars: { amount } });
  });

  // IPC: Take a new company loan, out of the bank's reserves.
  ipcMain.handle('take-company-loan', (event, payload = {}) => {
    const game = getCurrentGame();
    const corporation = findPlayerControlledCorporation(payload.companyName);
    if (!game || !corporation) {
      return { success: false };
    }
    const amount = Number(payload.amount);
    const result = takeCompanyLoan(game.getMoney(), game.getBank(), corporation, amount);
    return reply(corporation, result, 'loan_taken', { loan: result.loan, vars: { amount } });
  });

  // IPC: Make a payment against an existing company loan, to the bank.
  ipcMain.handle('make-company-loan-payment', (event, payload = {}) => {
    const game = getCurrentGame();
    const corporation = findPlayerControlledCorporation(payload.companyName);
    if (!game || !corporation) {
      return { success: false };
    }
    const loanId = Number(payload.loanId);
    const amount = Number(payload.amount);
    const result = repayCompanyLoan(game.getMoney(), game.getBank(), corporation, loanId, amount);
    return reply(corporation, result, 'loan_repaid', { vars: { amount } });
  });
}

module.exports = { registerCompanyHandlers };
