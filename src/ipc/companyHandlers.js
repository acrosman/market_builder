/**
 * IPC handlers for the company window: the player's companies and their profile, the dashboard (M1.10), the worlds a
 * company runs (M1.8), investing in it, its credit line with the bank (M1.9) and the cash its factories keep back
 * (M2.3, D-110). Dividends and shares are here too, though the window hides them until the stock market (D-149).
 * Every movement of money goes through `src/economy/companyFinance.js` or `src/bank.js`, and the game's `Money`.
 */
const { getCompanyWorlds } = require('../companyWorlds');
const { renameInNews } = require('../news');
const { transferToCompany } = require('../economy/companyFinance');
const { borrow, repay, describeCredit } = require('../bank');
const { describeSolvency } = require('../solvency');
const { getCompanyDashboard } = require('../companyDashboard');
const { createBuildingPricer } = require('../companyValue');
const { companyCashReserve } = require('../economy/factoryTuning');

/**
 * English fallbacks for each finance result, used only when a message key is missing.
 * @type {Readonly<Object<string, string>>}
 */
const FALLBACKS = Object.freeze({
  invalid_amount: 'Enter a whole number of credits greater than 0.',
  insufficient_credits: 'You only have {available} cr.',
  insufficient_cash: '{companyName} only has {available} cr.',
  bank_reserves_short: 'The bank can lend at most {available} cr right now.',
  credit_limit: 'The bank will lend {companyName} at most {available} cr more.',
  no_debt: '{companyName} owes the bank nothing.',
  invested: 'You put {amount} cr into {companyName}.',
  loan_taken: '{companyName} borrowed {amount} cr from the bank.',
  loan_repaid: '{companyName} repaid {amount} cr to the bank.',
  invalid_reserve: 'Enter a whole number of credits, 0 or more.',
  reserve_set: '{companyName}\'s factories will keep {amount} cr back when buying inputs.'
});

/**
 * Localized reason a company name was refused. Also used when a game starts (src/windowManager.js).
 * @param {{name: string, reason: string}} nameCheck - Result of `Corporation.checkName()`.
 * @param {Function} getMessageText - `(key, vars, fallback) => string`.
 * @returns {string} Message for the player.
 * @example
 * describeNameRefusal({ name: 'Independent', reason: 'reserved' }, getMessageText);
 */
function describeNameRefusal({ name, reason }, getMessageText) {
  // Used only when the message is missing; the message system fills no tokens into a fallback
  const fallbacks = {
    empty: 'A company needs a name',
    reserved: `A company can't be called ${name}`,
    taken: `Another company is already called ${name}`
  };
  return getMessageText(`errors.company_name_${reason}`, { companyName: name }, fallbacks[reason]);
}

/**
 * Register the company handlers.
 * @param {Object} dependencies - What the handlers need from `windowManager.js`.
 * @param {Object} dependencies.ipcMain - Electron ipcMain instance.
 * @param {Function} dependencies.getCurrentGame - Returns the active game, or null.
 * @param {Function} dependencies.getMessageText - `(key, vars, fallback) => string`.
 * @returns {void}
 * @example
 * registerCompanyHandlers({ ipcMain, getCurrentGame, getMessageText });
 */
function registerCompanyHandlers({ ipcMain, getCurrentGame, getMessageText }) {
  /**
   * The companies the player controls.
   * @returns {Object[]} Corporations, none without a game.
   * @example
   * const [company] = getPlayerCompanies();
   */
  function getPlayerCompanies() {
    const game = getCurrentGame();
    return game?.getPlayer()?.getOwnedCorporations(game.getCorporations()) || [];
  }

  /**
   * Find one of the player's companies by name.
   * @param {string} companyName - Company name.
   * @returns {Object|null} The company, or null.
   * @example
   * const company = findPlayerCompany('Acme Corp');
   */
  function findPlayerCompany(companyName) {
    return getPlayerCompanies().find(company => company.name === companyName) || null;
  }

  /**
   * What the company window shows of a company.
   * @param {Object} company - Corporation.
   * @returns {Object} `Corporation.getCompanyManagementState()`, with `credit` (`describeCredit()`, M1.9),
   *   `solvency` (`describeSolvency()`, M3.2) and
   *   `factoryCashReserve`, the tuning default until the player sets one (D-110).
   * @example
   * describeCompany(company).credit.available;
   */
  function describeCompany(company) {
    const game = getCurrentGame();
    return {
      // Company stock counts at its world's market price (M2.2), buildings at build cost (M1.9)
      ...company.getCompanyManagementState(game.getUniverse(), {}, game.getStockPricer(), createBuildingPricer(game)),
      credit: describeCredit(game, company),
      solvency: describeSolvency(game, company),
      factoryCashReserve: companyCashReserve(company, game.getInternals())
    };
  }

  /**
   * Turn a finance result into the reply the company window shows.
   * @param {Object} corporation - Company acted on.
   * @param {{success: boolean, reason?: string, vars?: Object}} result - From companyFinance.
   * @param {string} successKey - Result key used on success.
   * @param {Object} [extra={}] - `vars`: more values for the message.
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
      message: getMessageText(`company_management.results.${key}`, vars, FALLBACKS[key] || ''),
      company: describeCompany(corporation)
    };
  }

  // IPC: Every company the player controls.
  ipcMain.handle('get-player-companies', () => getPlayerCompanies().map(describeCompany));

  // IPC: One of the player's companies by name, or null.
  ipcMain.handle('get-company-management-state', (event, payload = {}) => {
    const company = findPlayerCompany(payload.companyName);
    return company && describeCompany(company);
  });

  // IPC: The company dashboard: cash, the week so far, what each world and building earns, and what needs attention.
  ipcMain.handle('get-company-dashboard', (event, payload = {}) => {
    const company = findPlayerCompany(payload.companyName);
    return company
      ? { success: true, ...getCompanyDashboard(getCurrentGame(), company) }
      : { success: false };
  });

  // IPC: Change a company's name or description. Its worlds and its news take a new name with it.
  ipcMain.handle('update-company-profile', (event, payload = {}) => {
    const company = findPlayerCompany(payload.currentName);
    if (!company) {
      return { success: false };
    }

    const game = getCurrentGame();
    const previousName = company.name;
    // A blank name leaves the name as it is; anything else must pass the company name rules.
    if (typeof payload.name === 'string' && payload.name.trim().length > 0) {
      const otherNames = game.getCorporations().filter(other => other !== company).map(other => other.name);
      const nameCheck = company.rename(payload.name, otherNames);
      if (!nameCheck.valid) {
        return { success: false, reason: nameCheck.reason, message: describeNameRefusal(nameCheck, getMessageText) };
      }
      game.getUniverse().stellarObjects.filter(({ owner }) => owner === previousName)
        .forEach(world => world.setOwner(company.name));
      renameInNews(game, previousName, company.name);
    }
    if (typeof payload.description === 'string') {
      company.setDescription(payload.description);
    }
    return { success: true, company: describeCompany(company) };
  });

  // IPC: Set a company's dividend rate. The window hides this until the stock market (D-149).
  ipcMain.handle('update-company-dividend-rate', (event, payload = {}) => {
    const company = findPlayerCompany(payload.companyName);
    if (!company) {
      return { success: false };
    }
    const success = company.setDividendRate(Number(payload.dividendRate));
    return { success, company: describeCompany(company) };
  });

  // IPC: Issue more shares in a company. The window hides this until the stock market (D-149).
  ipcMain.handle('issue-company-shares', (event, payload = {}) => {
    const company = findPlayerCompany(payload.companyName);
    if (!company) {
      return { success: false };
    }
    const success = company.issueShares(Number(payload.shares));
    return { success, company: describeCompany(company) };
  });

  // IPC: The worlds a player's company runs, for the company window's Worlds tab (D-138). View only.
  ipcMain.handle('get-company-worlds', (event, payload = {}) => {
    const corporation = findPlayerCompany(payload.companyName);
    return { worlds: corporation ? getCompanyWorlds(getCurrentGame(), corporation) : [] };
  });

  // IPC: Move some of the player's own credits into a company they control.
  ipcMain.handle('transfer-to-company', (event, payload = {}) => {
    const game = getCurrentGame();
    const corporation = findPlayerCompany(payload.companyName);
    if (!game || !corporation) {
      return { success: false };
    }
    const amount = Number(payload.amount);
    const result = transferToCompany(game.getMoney(), game.getPlayer(), corporation, amount);
    return reply(corporation, result, 'invested', { vars: { amount } });
  });

  // IPC: Borrow on the company's credit line, out of the bank's reserves (M1.9). From anywhere (D-143).
  ipcMain.handle('borrow-from-bank', (event, payload = {}) => {
    const game = getCurrentGame();
    const corporation = findPlayerCompany(payload.companyName);
    if (!game || !corporation) {
      return { success: false };
    }
    return reply(corporation, borrow(game, corporation, Number(payload.amount)), 'loan_taken');
  });

  // IPC: Pay back part of what the company owes, never more than all of it. With `payOff: true` it pays whatever is
  // owed, read here rather than from the renderer so a stale figure can't underpay.
  ipcMain.handle('repay-bank', (event, payload = {}) => {
    const game = getCurrentGame();
    const corporation = findPlayerCompany(payload.companyName);
    if (!game || !corporation) {
      return { success: false };
    }
    const amount = payload.payOff === true ? corporation.getOutstandingDebt() : Number(payload.amount);
    return reply(corporation, repay(game, corporation, amount), 'loan_repaid');
  });

  // IPC: Set the cash the company's factories keep back from buying inputs (D-110). No money moves.
  ipcMain.handle('set-company-cash-reserve', (event, payload = {}) => {
    const game = getCurrentGame();
    const corporation = findPlayerCompany(payload.companyName);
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

module.exports = { registerCompanyHandlers, describeNameRefusal };
