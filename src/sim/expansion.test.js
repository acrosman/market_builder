// Borrowing to buy a second world is a real choice (M3.4, D-176 to D-180): it pays, but takes months to beat staying home.
// purchase.test.js has the ruinous case, a world bought before the company earns anything. The runs go through the harness's
// command line, two at a time: outside Jest they take a quarter of the time.
const { execFile } = require('child_process');
const path = require('path');
const { promisify } = require('util');

const SIMULATE = path.join(__dirname, '..', '..', 'scripts', 'simulate.js');
const HOME = ['Farm:yeast', 'Well:water', 'Factory:flour', 'Factory:bread', 'Retail Center'];
const SECOND = ['Farm:wheat', ...HOME].map(part => `${part}@Farm World`);

/**
 * Run a company that borrows 15,000 to build at home and repays from spare cash.
 * @param {number} days - Days to run.
 * @param {string[]} [extra=[]] - More harness arguments.
 * @returns {Promise<{ok: boolean, cashLessDebt: number, summary: Object}>} Whether every check passed, the company's cash less
 *   its debt at the end, and the run's summary.
 * @example
 * (await run(90)).cashLessDebt;
 */
async function run(days, extra = []) {
  const builds = HOME.flatMap(part => ['--build', part]);
  const { stdout } = await promisify(execFile)(process.execPath,
    [SIMULATE, '--json', '--days', String(days), '--borrow', '15000', '--repay', ...builds, ...extra], { maxBuffer: 1 << 28 });
  const { ok, summary } = JSON.parse(stdout);
  const debt = summary.credit.reduce((sum, row) => sum + row.debt, 0);
  return { ok, cashLessDebt: summary.money.companies.end - debt, summary };
}

describe('borrowing to expand (M3.4)', () => {
  // It pulls ahead on about day 160.
  test.each([[90, 'behind'], [180, 'ahead']])('on day %i, a second world bought on credit has left the company %s', async (days, place) => {
    const buying = ['--buy', 'Farm World', ...SECOND.flatMap(part => ['--build', part])];
    const [stays, expands] = await Promise.all([run(days), run(days, buying)]);
    expect([stays.ok, expands.ok]).toEqual([true, true]);
    expect(expands.summary.purchase.borrowed).toBeGreaterThan(0);
    expect([...stays.summary.solvency, ...expands.summary.solvency].filter(({ type }) => type !== 'overdraft_covered')).toEqual([]);
    expect(expands.cashLessDebt > stays.cashLessDebt ? 'ahead' : 'behind').toBe(place);
  }, 60000);
});
