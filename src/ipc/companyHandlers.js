/**
 * IPC handlers for company money: the player investing in a company, company loans from the bank
 * (borrowing, repaying, paying off, and setting a loan's repayment rate), and the cash its factories keep back
 * from buying inputs (M2.3, D-110).
 * Every movement goes through `src/economy/companyFinance.js` and the game's `Money`.
 *
 * The rest of the company handlers (profile, dividends, shares) still live in `src/windowManager.js`; M1.10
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
  loan_repaid: '{companyName} repaid {amount} cr to the bank.',
  invalid_rate: 'Enter a repayment rate of 0% or more.',
  rate_set: 'Loan #{loanId} will repay {rate}% at a time.',
  invalid_reserve: 'Enter a whole number of credits, 0 or more.',
  reserve_set: '{companyName}\'s factories will keep {amount} cr back when buying inputs.'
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

  // IPC: Make a payment against an existing company loan, to the bank. With `payOff: true` it pays whatever
  // remains, read here rather than from the renderer so a stale figure can't over- or underpay.
  ipcMain.handle('make-company-loan-payment', (event, payload = {}) => {
    const game = getCurrentGame();
    const corporation = findPlayerControlledCorporation(payload.companyName);
    if (!game || !corporation) {
      return { success: false };
    }
    const loanId = Number(payload.loanId);
    const amount = payload.payOff === true
      ? Number(corporation.findLoan(loanId)?.remainingBalance)
      : Number(payload.amount);
    const result = repayCompanyLoan(game.getMoney(), game.getBank(), corporation, loanId, amount);
    return reply(corporation, result, 'loan_repaid', { vars: { amount } });
  });

  // IPC: Set a loan's recurring repayment rate. No money moves now; repayments are scheduled by later steps.
  ipcMain.handle('set-company-loan-repayment-rate', (event, payload = {}) => {
    const game = getCurrentGame();
    const corporation = findPlayerControlledCorporation(payload.companyName);
    if (!game || !corporation) {
      return { success: false };
    }
    const loanId = Number(payload.loanId);
    const rate = Number(payload.repaymentRate);
    let result;
    if (!corporation.findLoan(loanId)) {
      result = { success: false, reason: 'unknown_loan' };
    } else if (payload.repaymentRate === '' || !corporation.setLoanRepaymentRate(loanId, rate)) {
      result = { success: false, reason: 'invalid_rate' };
    } else {
      result = { success: true };
    }
    return reply(corporation, result, 'rate_set', { vars: { loanId, rate } });
  });

  // IPC: Set the cash the company's factories keep back from buying inputs (D-110). No money moves.
  ipcMain.handle('set-company-cash-reserve', (event, payload = {}) => {
    const game = getCurrentGame();
    const corporation = findPlayerControlledCorporation(payload.companyName);
    if (!game || !corporation) {
      return { success: false };
    }
    const amount = Number(payload.amount);
    let result;
    if (payload.amount === '' || payload.amount === null || !Number.isInteger(amount) || amount < 0) {
      result = { success: false, reason: 'invalid_reserve' };
    } else {
      corporation.setFactoryCashReserve(amount);
      result = { success: true };
    }
    return reply(corporation, result, 'reserve_set', { vars: { amount } });
  });
}

module.exports = { registerCompanyHandlers };
