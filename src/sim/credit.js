/**
 * The credit cases (M3.4): one short game for each thing the bank can do, with what should come of it. `npm run simulate --
 * --credit` runs them all and says which hold; `--credit-case name` shows one week by week, with the messages a player would read,
 * so a change to lending can be checked without starting the app.
 *
 * The cases check behavior, not exact figures, so they survive small changes to `credit` and `solvency` tuning. One that fails after
 * a tuning change is a question to answer, not always a bug. Any other situation can be played with the harness's own options:
 * `--borrow`, `--debt-share`, `--others-owe`, `--buy`, `--build` and `--repay` with `--weekly`.
 */

// Called through the module object so tests can stand in for runs with jest.spyOn.
const harness = require('./harness');
const { chainBuilds } = require('./chains');

const BREAD_AND_RETAIL = ['Farm:yeast', 'Well:water', 'Factory:flour', 'Factory:bread', 'Retail Center'];

/** What the bank did, by week: `did(run, 'bank_warning')` is the weeks it warned at. */
const did = (run, type) => run.weeks.filter(({ events }) => events.includes(type)).map(({ week }) => week);
const untouched = run => run.weeks.every(({ events }) => events.length === 0);
const last = run => run.weeks.at(-1);

/**
 * The cases. `options` go to `runSimulation()`; each of `expects` is a claim in words and the test for it, given
 * `{ weeks, summary }` with `weeks` from the summary's `creditWeeks`.
 */
const CREDIT_CASES = Object.freeze([
  {
    name: 'small-loan', about: 'a loan of 3,000, nothing built', options: { days: 28, borrow: 3000 },
    expects: [
      ['costs about 1% a week, rated AAA', run => run.weeks.every(({ rating, weeklyRate }) => rating === 'AAA' && weeklyRate < 0.0105)],
      ['the bank leaves it alone', untouched]
    ]
  },
  {
    name: 'busy-bank', about: 'the same loan, with 40% of the bank lent to others', options: { days: 28, borrow: 3000, othersOwe: 0.4 },
    expects: [
      ['costs more than 1.3% a week, though still rated AAA', run => run.weeks.every(({ rating, weeklyRate }) => rating === 'AAA' && weeklyRate > 0.013)],
      ['the bank leaves it alone', untouched]
    ]
  },
  {
    name: 'build-home', about: '15,000 to build a bread chain and a Retail Center at home, repaid from income',
    options: { days: 63, borrow: 15000, repay: true, builds: chainBuilds(BREAD_AND_RETAIL, null) },
    expects: [
      ['the loan is paid off', run => last(run).debt === 0],
      ['the bank leaves it alone', untouched]
    ]
  },
  {
    name: 'second-world', about: 'the same, then a second Farm World on credit, repaid from income',
    options: { days: 182, borrow: 15000, repay: true, buy: 'Farm World',
      builds: [...chainBuilds(BREAD_AND_RETAIL, null), ...chainBuilds(['Farm:wheat', ...BREAD_AND_RETAIL], 'Farm World')] },
    expects: [
      ['the world is bought with a loan', run => run.summary.purchase?.borrowed > 0],
      ['the debt is falling by the end', run => last(run).debt < Math.max(...run.weeks.map(({ debt }) => debt)) / 2],
      ['the bank leaves it alone', untouched]
    ]
  },
  {
    name: 'too-early', about: 'a second Farm World bought on day 1, before the company earns anything',
    options: { days: 98, repay: true, buy: 'Farm World' },
    expects: [
      ['it is warned before it loses a world', run => did(run, 'bank_warning')[0] < did(run, 'world_seized')[0]],
      ['it loses both worlds', run => last(run).worlds === 0],
      // Its home world, neglected by then, may no longer cover the last of the debt (M4.1c, D-205).
      ['what its worlds don\'t cover of the debt is under 5,000', run => last(run).debt < 5000]
    ]
  },
  {
    name: 'idle-limit', about: 'everything the bank will lend, nothing built', options: { days: 196, borrow: 'limit' },
    expects: [
      ['the loan costs over 5% a week', run => run.weeks[0].weeklyRate > 0.05],
      // From then on its neglected home world loses value, so the debt weighs more while it still has cash (M4.1c, D-205).
      ['it pays, unwarned, through the first 8 weeks', run => did(run, 'overdraft_covered')[0] > 8 && did(run, 'bank_warning')[0] > 8],
      ['it is warned, then loses its world', run => did(run, 'bank_warning')[0] < did(run, 'world_seized')[0]],
      ['what the world was worth beyond the debt is paid back', run => last(run).debt === 0 && last(run).cash > 0]
    ]
  },
  {
    name: 'missed-at-68', about: 'a payment missed while owing 68% of everything it owns',
    options: { days: 7, debtShare: 0.68, overrides: { 'start.companyCash': 0 } },
    expects: [
      ['it is warned and keeps its world', run => did(run, 'overdraft_covered').length === 1 &&
        did(run, 'bank_warning').length === 1 && last(run).worlds === 1]
    ]
  },
  {
    name: 'deep-but-paying', about: 'owing 76% of everything it owns, with cash to pay', options: { days: 14, debtShare: 0.76,
      overrides: { 'start.companyCash': 80000 } },
    expects: [
      ['it is warned every week', run => did(run, 'bank_warning').length === run.weeks.length],
      ['it keeps its world, and the bank takes no cash', run => last(run).worlds === 1 && did(run, 'world_seized').length === 0]
    ]
  },
  {
    name: 'missed-above-75', about: 'payments missed while owing 80% of everything it owns',
    options: { days: 14, debtShare: 0.8, overrides: { 'start.companyCash': 0 } },
    expects: [
      ['the first brings a warning only', run => run.weeks[0].events.includes('bank_warning') && run.weeks[0].worlds === 1],
      ['the second costs it the world', run => did(run, 'world_seized').includes(2)]
    ]
  },
  {
    name: 'owes-too-much', about: 'owing 120% of everything it owns, with no cash',
    options: { days: 14, debtShare: 1.2, overrides: { 'start.companyCash': 0 } },
    expects: [
      ['it is warned, then loses its world and is dissolved', run => did(run, 'bank_warning').includes(1) &&
        did(run, 'company_dissolved').includes(2)]
    ]
  }
]);

/**
 * Pick cases by name.
 * @param {string[]} [names=[]] - Names from `CREDIT_CASES`; empty for all of them.
 * @returns {Object[]} The cases, in order.
 * @throws {Error} For an unknown name.
 * @example
 * selectCreditCases(['small-loan']).length; // 1
 */
function selectCreditCases(names = []) {
  const unknown = names.filter(name => !CREDIT_CASES.some(each => each.name === name));
  if (unknown.length > 0) {
    throw new Error(`Unknown credit case ${unknown.join(', ')}; choose from ${CREDIT_CASES.map(({ name }) => name).join(', ')}`);
  }
  return names.length === 0 ? [...CREDIT_CASES] : CREDIT_CASES.filter(({ name }) => names.includes(name));
}

/**
 * Run the cases, or some of them.
 * @param {Object} [options={}] - `seed`, `galaxy` and `overrides` for every case; a case's own overrides win. Each sets its own days.
 * @param {string[]} [names=[]] - Cases to run; empty for all.
 * @returns {{options: Object, ok: boolean, detailed: boolean, cases: Object[]}} The shared options; whether every claim held and
 *   every run passed the harness's checks; whether cases were named, which shows their weeks; and each case's
 *   `{ name, about, ok, checksOk, claims: [{ says, held }], weeks }`.
 * @throws {Error} For an unknown case, or a scenario that can't be built.
 * @example
 * runCredit({ seed: 2 }, ['idle-limit']).cases[0].weeks.at(-1).cash;
 */
function runCredit(options = {}, names = []) {
  const shared = {
    seed: options.seed ?? harness.DEFAULT_RUN.seed,
    galaxy: options.galaxy ?? 'default',
    overrides: options.overrides ?? {}
  };
  const cases = selectCreditCases(names).map(({ name, about, options: own, expects }) => {
    const { ok: checksOk, summary } = harness.runSimulation({ ...shared, ...own, overrides: { ...shared.overrides, ...own.overrides } });
    const weeks = summary.creditWeeks;
    const claims = expects.map(([says, holds]) => ({ says, held: Boolean(holds({ weeks, summary })) }));
    return { name, about, ok: checksOk && claims.every(({ held }) => held), checksOk, claims, weeks };
  });
  return { options: shared, ok: cases.every(({ ok }) => ok), detailed: names.length > 0, cases };
}

module.exports = {
  CREDIT_CASES,
  selectCreditCases,
  runCredit
};
