const { execFile } = require('child_process');
const path = require('path');
const { promisify } = require('util');
const harness = require('./harness');
const { main } = require('./cli');
const { CREDIT_CASES, runCredit, selectCreditCases } = require('./credit');
const { formatReport } = require('./report');
const { createScenario, addOtherBorrower, giveDebt } = require('./scenario');
const { describeSolvency } = require('../solvency');
const { describeCredit, describeLending } = require('../bank');

const SIMULATE = path.join(__dirname, '..', '..', 'scripts', 'simulate.js');

describe('the credit cases (M3.4)', () => {
  // Through the command line, in two processes: the long games take a quarter of the time outside Jest.
  test('every one holds with the shipped tuning', async () => {
    const long = ['second-world', 'too-early'];
    const rest = CREDIT_CASES.map(({ name }) => name).filter(name => !long.includes(name));
    const results = await Promise.all([long, rest].map(async (names) => {
      const args = [SIMULATE, '--json', ...names.flatMap(name => ['--credit-case', name])];
      const { stdout } = await promisify(execFile)(process.execPath, args, { maxBuffer: 1 << 28 }).catch(error => error);
      return JSON.parse(stdout);
    }));
    const failed = results.flatMap(({ cases }) => cases.filter(({ ok }) => !ok)
      .map(({ name, checksOk, claims }) => ({ name, checksOk, notHeld: claims.filter(({ held }) => !held).map(({ says }) => says) })));
    expect(failed).toEqual([]);
    expect(results.flatMap(({ cases }) => cases)).toHaveLength(CREDIT_CASES.length);
  }, 60000);

  test('a case fails when the tuning breaks what it claims, and the command says so', () => {
    const out = [];
    const code = main(['--credit-case', 'missed-above-75', '--set', 'solvency.seizureDebtShare=0.99', '--set', 'solvency.warningDebtShare=0.99'],
      { out: text => out.push(text), err: text => out.push(text) });
    expect(code).toBe(1);
    expect(out.join('')).toContain('Credit cases: 0 of 1 hold');
    expect(out.join('')).toContain('NO   the first brings a warning only');
  });

  test('a named case is shown week by week, with what the player reads', () => {
    const out = [];
    expect(main(['--credit-case', 'missed-at-68'], { out: text => out.push(text), err: text => out.push(text) })).toBe(0);
    expect(out.join('')).toMatch(/week 1: Bank warning: Harness Holdings owes [\d,]+ cr, more than 65% of/);
    expect(out.join('')).toContain('overdraft_covered, bank_warning');
  });

  test('all cases together are listed without their weeks, and a run that fails the harness\'s checks fails its case', () => {
    const spy = jest.spyOn(harness, 'runSimulation').mockReturnValue({ ok: false, summary: { creditWeeks: [
      { week: 1, events: [], rating: 'AAA', weeklyRate: 0.01, debt: 0, cash: 5, worlds: 1, messages: [] }] } });
    const out = [];
    try {
      expect(main(['--credit'], { out: text => out.push(text), err: text => out.push(text) })).toBe(1);
      expect(spy).toHaveBeenCalledTimes(CREDIT_CASES.length);
    } finally {
      spy.mockRestore();
    }
    expect(out.join('')).toContain('the harness\'s own checks pass');
    expect(out.join('')).toContain('Add --credit-case name');
    expect(out.join('')).not.toContain('What the player reads');
  });

  test('cases are picked by name, and an unknown one is refused', () => {
    expect(selectCreditCases()).toHaveLength(CREDIT_CASES.length);
    expect(selectCreditCases(['idle-limit']).map(({ name }) => name)).toEqual(['idle-limit']);
    expect(() => runCredit({}, ['nope'])).toThrow('Unknown credit case nope; choose from small-loan');
  });
});

describe('starting in debt (M3.4)', () => {
  test('a debt share is measured as the bank measures it, and moves no money the audit misses', () => {
    const { game, company } = createScenario({ galaxy: 'small', debtShare: 0.7 });
    expect(describeSolvency(game, company).share).toBeCloseTo(0.7, 3);
    expect(game.auditMoney().balanced).toBe(true);
    const owed = company.getOutstandingDebt();
    expect(giveDebt(game, company, 0.5)).toBe(owed); // it owes more than that already
    expect(() => giveDebt(game, company, 50)).toThrow('The bank can\'t lend');
    expect(() => giveDebt(game, company, -1)).toThrow('more than 0');
  });

  test('others can owe part of the bank\'s money, at a low rate, and keep paying', () => {
    const { game, company } = createScenario({ galaxy: 'small', othersOwe: 0.4, borrow: 'limit' });
    const { funds, lent } = describeLending(game);
    expect((lent - company.getOutstandingDebt()) / funds).toBeCloseTo(0.4, 3);
    expect(describeCredit(game, company).available).toBe(0);
    game.advanceTicks(70, 'wait');
    expect(game.findCorporation('Other Borrower').getBankWarnings()).toBe(0);
    expect(game.auditMoney().balanced).toBe(true);
    expect(() => addOtherBorrower(game, 1)).toThrow('between 0 and 1');
  });

  test('--weekly adds the weeks to the ordinary report', () => {
    const run = { days: 7, galaxy: 'small', borrow: 2000, debtShare: 0.3, othersOwe: 0.2 };
    expect(formatReport(harness.runSimulation(run))).not.toContain('week by week');
    const report = formatReport(harness.runSimulation({ ...run, weekly: true }));
    expect(report).toContain('The company and the bank, week by week (M3.4)');
    expect(report).toContain('debt share 0.3 | others owe 0.2');
  });
});
