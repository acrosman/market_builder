/**
 * Solvency (M3.2, D-166 to D-170): what the bank does about a company that owes too much. Checked for every company at
 * the end of each week, after interest:
 *
 * 1. Cash below zero becomes debt on the credit line (`coverOverdraft()`, src/bank.js), so an overdraft isn't free.
 *    A company whose cash is below zero then has missed a payment: it couldn't cover its interest and bills.
 * 2. While its debt is more than `warningDebtShare` of everything it owns, cash included, the bank warns it every week.
 * 3. A company already warned that misses a payment with its debt above `seizureDebtShare` loses worlds, cheapest first, until
 *    the debt is back within that share (D-182). One that keeps paying keeps its worlds, however deep its debt. A world takes
 *    its worth (times `seizureShare`) off the debt; what is left over is paid to the company. Cash is never taken.
 * 4. A company with no worlds that still owes is dissolved and its debt written off. The player keeps their ship, their
 *    own credits and the goods in the hold.
 *
 * The share counts cash; the credit limit and the interest rate don't (D-141, D-170). The player's own credits are never
 * touched. Tuning is the `solvency` block of `data/game_internals.json`.
 */
const { askingPrice } = require('./acquisition');
const { coverOverdraft } = require('./bank');
const { createBuildingPricer } = require('./companyValue');
const { REASONS } = require('./economy/money');
const { transferWorld } = require('./ownership');

/** Used when `game_internals.json` has no usable `solvency` block. Keep in step with that file. */
const DEFAULT_SOLVENCY_TUNING = Object.freeze({ warningDebtShare: 0.65, seizureDebtShare: 0.75, seizureShare: 1 });

/**
 * What the solvency step reports. Each has a `time.solvency.*` message.
 * @type {Readonly<Object<string, string>>}
 */
const SOLVENCY_EVENTS = Object.freeze({
  OVERDRAFT_COVERED: 'overdraft_covered',
  WARNING: 'bank_warning',
  WORLD_SEIZED: 'world_seized',
  HOME_MOVED: 'home_moved',
  DISSOLVED: 'company_dissolved'
});

/**
 * Read the solvency tuning block, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{warningDebtShare: number, seizureDebtShare: number, seizureShare: number}} Solvency tuning.
 * @example
 * getSolvencyTuning(game.getInternals()).warningDebtShare; // 0.65
 */
function getSolvencyTuning(internals = {}) {
  const { warningDebtShare, seizureDebtShare, seizureShare } = internals?.solvency || {};
  const isShare = value => Number.isFinite(value) && value > 0 && value <= 1;
  // At 1 a company would have to owe more than it owns.
  const debtShare = (value, fallback) => (isShare(value) && value < 1 ? value : fallback);
  const warning = debtShare(warningDebtShare, DEFAULT_SOLVENCY_TUNING.warningDebtShare);
  return {
    warningDebtShare: warning,
    // Never below the warning share, or worlds would go with no warning
    seizureDebtShare: Math.max(warning, debtShare(seizureDebtShare, DEFAULT_SOLVENCY_TUNING.seizureDebtShare)),
    seizureShare: isShare(seizureShare) ? seizureShare : DEFAULT_SOLVENCY_TUNING.seizureShare
  };
}

/**
 * How a company stands with the bank. Cash below zero counts as owed, since the week's end makes it debt.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation.
 * @returns {{debt: number, value: number, share: number|null, warningShare: number, seizureShare: number, inTrouble: boolean,
 *   atRisk: boolean, warnings: number}} `value` is everything it owns, `share` is debt ÷ value, null when it owes and owns
 *   nothing. `inTrouble` is a debt over `warningShare`, which the bank warns about; `atRisk` is one over `seizureShare`, at
 *   which a missed payment costs worlds. `warnings` counts the week's ends in a row it was warned at.
 * @example
 * describeSolvency(game, company); // { debt: 38000, value: 50000, share: 0.76, inTrouble: true, atRisk: true, warnings: 1, ... }
 */
function describeSolvency(game, company) {
  const { warningDebtShare, seizureDebtShare } = getSolvencyTuning(game.getInternals());
  const overdraft = Math.max(0, -company.getBalance());
  const debt = company.getOutstandingDebt() + overdraft;
  const value = overdraft + company.calculateAssetValue(game.getUniverse(), {}, game.getStockPricer(),
    createBuildingPricer(game));
  let share = 0;
  if (debt > 0) share = value > 0 ? debt / value : null;
  return {
    debt,
    value,
    share,
    warningShare: warningDebtShare,
    seizureShare: seizureDebtShare,
    inTrouble: debt > value * warningDebtShare,
    atRisk: debt > value * seizureDebtShare,
    warnings: company.getBankWarnings()
  };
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
 * @returns {Object[]} What happened, oldest first: `{ type, companyName, cashChange, ... }`, `cashChange` being what it
 *   did to the company's cash.
 * @example
 * settleCompany(game, company); // [{ type: 'bank_warning', companyName: 'Acme', debt: 38000, value: 50000, ... }]
 */
function settleCompany(game, company) {
  const events = [];
  const add = (type, cashChange, vars) => events.push({ type, companyName: company.name, cashChange, ...vars });

  const missedPayment = company.getBalance() < 0;
  company.setMissedPayment(missedPayment);
  const covered = coverOverdraft(game, company);
  if (covered > 0) {
    add(SOLVENCY_EVENTS.OVERDRAFT_COVERED, covered, { amount: covered, debt: company.getOutstandingDebt() });
  }

  const standing = describeSolvency(game, company);
  if (!standing.inTrouble) {
    company.setBankWarnings(0);
    return events;
  }
  if (!(missedPayment && standing.atRisk && standing.warnings > 0)) {
    company.setBankWarnings(standing.warnings + 1);
    add(SOLVENCY_EVENTS.WARNING, 0, {
      debt: standing.debt,
      value: Math.round(standing.value),
      warningShare: Math.round(standing.warningShare * 100),
      seizureShare: Math.round(standing.seizureShare * 100)
    });
    return events;
  }

  const worlds = company.stellarObjects.map(id => game.findStellarObject(id)).filter(Boolean)
    .map(world => ({ world, worth: worldWorth(game, company, world) }))
    .sort((a, b) => a.worth - b.worth || a.world.id - b.world.id);
  const oldHomeId = company.getHomeWorldId();
  for (const { world, worth } of worlds) {
    if (!describeSolvency(game, company).atRisk) break;
    const seized = seizeWorld(game, company, world, worth);
    add(SOLVENCY_EVENTS.WORLD_SEIZED, seized.surplus, seized);
  }
  // Once, after the last seizure: a stand-in home can be seized in its turn.
  const newHomeId = company.getHomeWorldId();
  if (newHomeId !== null && newHomeId !== oldHomeId) {
    add(SOLVENCY_EVENTS.HOME_MOVED, 0, { newHome: game.findStellarObject(newHomeId).name });
  }
  // Still over the warning share: the warning stands, so the next missed payment can cost another world.
  company.setBankWarnings(describeSolvency(game, company).inTrouble ? standing.warnings : 0);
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
    report.solvency.push(...settleCompany(game, company)
      .map(event => ({ ...event, isPlayer: playerCompanies.has(company) })));
  }
}

module.exports = {
  DEFAULT_SOLVENCY_TUNING,
  SOLVENCY_EVENTS,
  getSolvencyTuning,
  describeSolvency,
  worldWorth,
  runSolvencyStep
};
