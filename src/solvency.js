/**
 * Solvency (M3.2, D-166 to D-170): what the bank does about a company that owes too much. Checked for every company at
 * the end of each week, after interest:
 *
 * 1. Cash below zero becomes debt on the credit line (`coverOverdraft()`, src/bank.js), so an overdraft isn't free.
 * 2. A company is in trouble when its debt is more than `maxDebtShare` of everything it owns, cash included. The bank
 *    warns it for `warningWeeks` weeks. Getting back within the share clears the warnings.
 * 3. After that the bank takes company cash, then seizes worlds, cheapest first, until the debt is within the share. A
 *    world takes its worth (times `seizureShare`) off the debt; what is left over is paid to the company.
 * 4. A company with no worlds that still owes is dissolved and its debt written off. The player keeps their ship, their
 *    own credits and the goods in the hold.
 *
 * The share counts cash; the credit limit and the interest rate don't (D-141, D-170). The player's own credits are never
 * touched. Tuning is the `solvency` block of `data/game_internals.json`.
 */
const { askingPrice } = require('./acquisition');
const { coverOverdraft, repay } = require('./bank');
const { createBuildingPricer } = require('./companyValue');
const { REASONS } = require('./economy/money');
const { transferWorld } = require('./ownership');

/** Used when `game_internals.json` has no usable `solvency` block. Keep in step with that file. */
const DEFAULT_SOLVENCY_TUNING = Object.freeze({ maxDebtShare: 0.75, warningWeeks: 2, seizureShare: 1 });

/**
 * What the solvency step reports. Each has a `time.solvency.*` message.
 * @type {Readonly<Object<string, string>>}
 */
const SOLVENCY_EVENTS = Object.freeze({
  OVERDRAFT_COVERED: 'overdraft_covered',
  WARNING: 'bank_warning',
  CASH_TAKEN: 'cash_taken',
  WORLD_SEIZED: 'world_seized',
  DISSOLVED: 'company_dissolved'
});

/**
 * Read the solvency tuning block, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{maxDebtShare: number, warningWeeks: number, seizureShare: number}} Solvency tuning.
 * @example
 * getSolvencyTuning(game.getInternals()).warningWeeks; // 2
 */
function getSolvencyTuning(internals = {}) {
  const { maxDebtShare, warningWeeks, seizureShare } = internals?.solvency || {};
  const isShare = value => Number.isFinite(value) && value > 0 && value <= 1;
  return {
    // At 1 there would be no amount of cash that brings a debt back within the share.
    maxDebtShare: isShare(maxDebtShare) && maxDebtShare < 1 ? maxDebtShare : DEFAULT_SOLVENCY_TUNING.maxDebtShare,
    warningWeeks: Number.isInteger(warningWeeks) && warningWeeks >= 0 ? warningWeeks : DEFAULT_SOLVENCY_TUNING.warningWeeks,
    seizureShare: isShare(seizureShare) ? seizureShare : DEFAULT_SOLVENCY_TUNING.seizureShare
  };
}

/**
 * How a company stands with the bank. Cash below zero counts as owed, since the week's end makes it debt.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation.
 * @returns {{debt: number, value: number, share: number|null, maxShare: number, inTrouble: boolean, warnings: number,
 *   warningWeeks: number, weeksLeft: number}} `value` is everything it owns, `share` is debt ÷ value, null when it owes and owns nothing,
 *   and `weeksLeft` is how many more week's ends the bank would wait before it acts.
 * @example
 * describeSolvency(game, company); // { debt: 38000, value: 50000, share: 0.76, inTrouble: true, warnings: 1, weeksLeft: 2, ... }
 */
function describeSolvency(game, company) {
  const { maxDebtShare, warningWeeks } = getSolvencyTuning(game.getInternals());
  const overdraft = Math.max(0, -company.getBalance());
  const debt = company.getOutstandingDebt() + overdraft;
  const value = overdraft + company.calculateAssetValue(game.getUniverse(), {}, game.getStockPricer(),
    createBuildingPricer(game));
  const warnings = company.getBankWarnings();
  let share = 0;
  if (debt > 0) share = value > 0 ? debt / value : null;
  return {
    debt,
    value,
    share,
    maxShare: maxDebtShare,
    inTrouble: debt > value * maxDebtShare,
    warnings,
    warningWeeks,
    weeksLeft: Math.max(0, warningWeeks - warnings) + 1
  };
}

/**
 * Take company cash for the debt: only as much as brings it back within the share, or all there is.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation in trouble.
 * @returns {number} Credits taken, 0 when it has none.
 * @example
 * takeCash(game, company); // 4000
 */
function takeCash(game, company) {
  const { debt, value, maxShare } = describeSolvency(game, company);
  // Cash paid leaves both sides: debt - x = maxShare * (value - x)
  const needed = Math.ceil((debt - maxShare * value) / (1 - maxShare));
  const amount = Math.min(needed, Math.max(0, company.getBalance()), company.getOutstandingDebt());
  if (amount <= 0) return 0;
  return repay(game, company, amount).vars.amount;
}

/**
 * What the bank counts a company's world as: its price and the goods the company keeps there.
 * @param {Object} game - The game.
 * @param {Object} company - The owner.
 * @param {Object} world - Stellar object.
 * @returns {number} Whole credits.
 * @example
 * worldWorth(game, company, world); // 51200
 */
function worldWorth(game, company, world) {
  const priceStock = game.getStockPricer();
  const stock = Object.entries(company.getStockAt(world.id))
    .reduce((sum, [goodName, units]) => sum + units * priceStock(world.id, goodName), 0);
  return Math.round(askingPrice(game, world) + stock);
}

/**
 * Take a world from a company for the bank, which gives it up: it becomes unowned and for sale. No credits move but
 * what is left over once the debt is gone, which the bank pays the company (as far as its reserves go).
 * @param {Object} game - The game.
 * @param {Object} company - The owner.
 * @param {Object} world - Stellar object.
 * @param {number} worth - From `worldWorth()`.
 * @returns {{worldId: number, worldName: string, credited: number, surplus: number, debt: number}} What came off the debt,
 *   what was paid back and what is still owed.
 * @example
 * seizeWorld(game, company, world, 48000); // { worldName: 'Vivant', credited: 40000, surplus: 8000, debt: 0, ... }
 */
function seizeWorld(game, company, world, worth) {
  const allowed = Math.floor(worth * getSolvencyTuning(game.getInternals()).seizureShare);
  const credited = Math.min(allowed, company.getOutstandingDebt());
  const surplus = Math.min(allowed - credited, game.getBank().getBalance());
  transferWorld(game, world, null);
  if (credited > 0) company.reduceDebt(credited);
  if (surplus > 0) game.getMoney().transfer(game.getBank(), company, surplus, REASONS.SEIZURE_SURPLUS);
  return { worldId: world.id, worldName: world.name, credited, surplus, debt: company.getOutstandingDebt() };
}

/**
 * Close a company that has nothing left. Its debt goes with it, any last credits go to the bank, and company goods in its
 * owner's hold become the owner's.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation with no worlds.
 * @returns {number} The debt written off.
 * @example
 * dissolveCompany(game, company); // 3100
 */
function dissolveCompany(game, company) {
  const writtenOff = company.getOutstandingDebt();
  if (company.getBalance() > 0) {
    game.getMoney().transfer(company, game.getBank(), company.getBalance(), REASONS.LOAN_REPAYMENT);
  }
  game.setCorporations(game.getCorporations().filter(other => other !== company));
  const player = game.getPlayer();
  if (player?.corporation === company) {
    player.corporation = null;
    for (const [goodName, units] of Object.entries({ ...player.companyCargo })) {
      player.removeCompanyCargo(goodName, units);
      player.addCargo(goodName, units);
    }
  }
  return writtenOff;
}

/**
 * The week's end for one company; see the top of this file.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation.
 * @param {number} week - The week that ended.
 * @returns {Object[]} What happened, oldest first: `{ type, companyName, cashChange, ... }`, `cashChange` being what it
 *   did to the company's cash.
 * @example
 * settleCompany(game, company, 3); // [{ type: 'bank_warning', companyName: 'Acme', share: 81, deadline: 5, ... }]
 */
function settleCompany(game, company, week) {
  const events = [];
  const add = (type, cashChange, vars) => events.push({ type, companyName: company.name, cashChange, ...vars });

  const covered = coverOverdraft(game, company);
  if (covered > 0) {
    add(SOLVENCY_EVENTS.OVERDRAFT_COVERED, covered, { amount: covered, debt: company.getOutstandingDebt() });
  }

  const standing = describeSolvency(game, company);
  if (!standing.inTrouble) {
    company.setBankWarnings(0);
    return events;
  }
  const { warningWeeks } = getSolvencyTuning(game.getInternals());
  if (standing.warnings < warningWeeks) {
    company.setBankWarnings(standing.warnings + 1);
    add(SOLVENCY_EVENTS.WARNING, 0, {
      debt: standing.debt,
      value: Math.round(standing.value),
      maxShare: Math.round(standing.maxShare * 100),
      deadline: week + warningWeeks - standing.warnings
    });
    return events;
  }

  const taken = takeCash(game, company);
  if (taken > 0) {
    add(SOLVENCY_EVENTS.CASH_TAKEN, -taken, { amount: taken, debt: company.getOutstandingDebt() });
  }
  const worlds = company.stellarObjects.map(id => game.findStellarObject(id)).filter(Boolean)
    .map(world => ({ world, worth: worldWorth(game, company, world) }))
    .sort((a, b) => a.worth - b.worth || a.world.id - b.world.id);
  for (const { world, worth } of worlds) {
    if (!describeSolvency(game, company).inTrouble) break;
    const seized = seizeWorld(game, company, world, worth);
    add(SOLVENCY_EVENTS.WORLD_SEIZED, seized.surplus, seized);
  }
  company.setBankWarnings(0);
  // An overdraft the bank had no reserves to cover keeps the company open, or its negative cash would vanish.
  if (company.stellarObjects.length === 0 && company.getOutstandingDebt() > 0 && company.getBalance() >= 0) {
    const lastCash = company.getBalance();
    add(SOLVENCY_EVENTS.DISSOLVED, -lastCash, { writtenOff: dissolveCompany(game, company) });
  }
  return events;
}

/**
 * The daily cycle's solvency step: on the last day of a week, settle every company with the bank.
 * @param {Object} context - Daily cycle context.
 * @param {Object} context.game - The game.
 * @param {Object} context.report - The day's report, added to: `solvency`, the events of `settleCompany()` with `isPlayer`
 *   marking those of the player's companies.
 * @returns {void}
 * @example
 * runSolvencyStep({ game, day: 7, report, tuning });
 */
function runSolvencyStep({ game, report }) {
  report.solvency = [];
  if (!report.weekEnded) return;
  const playerCompanies = new Set(game.getPlayer()?.getOwnedCorporations?.(game.getCorporations()) || []);
  for (const company of game.getCorporations()) {
    report.solvency.push(...settleCompany(game, company, report.week)
      .map(event => ({ ...event, isPlayer: playerCompanies.has(company) })));
  }
}

module.exports = {
  DEFAULT_SOLVENCY_TUNING,
  SOLVENCY_EVENTS,
  getSolvencyTuning,
  describeSolvency,
  runSolvencyStep
};
