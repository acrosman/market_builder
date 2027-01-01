/**
 * The balance harness: run a game for N days with no interface and report what happened (roadmap M1.6).
 *
 * A run builds a scenario (`scenario.js`), then advances the real clock one day at a time
 * (`game.advanceTicks`), so production, growth, recirculation and construction run exactly as in play.
 * After every day it runs the checks (`checks.js`) and records the metrics (`metrics.js`). Everything runs
 * with a seeded `Math.random` (`random.js`), so the same options give the same run.
 *
 * `scripts/simulate.js` is the command line for it (`npm run simulate`).
 */

const { createScenario } = require('./scenario');
const { createBuyer, createRepayer } = require('./purchase');
const { createMothballer } = require('./mothballs');
const { createTracker } = require('./metrics');
// Called through the module object so tests can stand in for the checks with jest.spyOn.
const checks = require('./checks');
const { createSeededRandom, withRandom } = require('./random');
const { getCalendarTuning } = require('../time/calendar');

/** Used when a run names no length or seed. */
const DEFAULT_RUN = Object.freeze({ days: 180, seed: 1 });

/** Failures kept in full; past this the run only counts them, so a broken run stays readable. */
const MAX_FAILURES_KEPT = 50;

/**
 * Run a scenario for a number of days.
 * @param {Object} [options={}] - The run.
 * @param {number} [options.days=180] - Days to run, a whole number of 1 or more.
 * @param {number} [options.seed=1] - Seed for every random draw.
 * @param {string|Object} [options.galaxy='default'] - `default`, `small`, or counts (see `createScenario()`).
 * @param {Object<string, *>} [options.overrides={}] - Tuning by dotted path.
 * @param {string[]} [options.worlds=[]] - Classes of extra worlds handed to the company (D-81).
 * @param {{good: string, world?: string}[]} [options.holds=[]] - Goods the company holds (M2.2, D-95), on the
 *   home world or on the extra world of the class named in `world`.
 * @param {{type: string, day: number, world?: string}[]} [options.mothballs=[]] - Building types to mothball, and when (M3.3).
 * @param {number|string} [options.borrow=0] - Credits the company borrows before day 1, before the builds are paid (M1.9); `limit` for all
 *   it may.
 * @param {number} [options.debtShare=0] - Debt to start with, as a fraction of everything the company owns (M3.4).
 * @param {number} [options.othersOwe=0] - Fraction of the bank's money another company has borrowed (M3.4).
 * @param {number} [options.rivals=0] - Rival companies playing alongside (M4.1).
 * @param {string|null} [options.buy=null] - Class of a world to buy once the company can pay for it and its builds (M3.1).
 * @param {boolean} [options.repay=false] - Whether the company pays its loan down from spare cash every day (M3.4).
 * @param {boolean} [options.weekly=false] - Whether the text report shows each week's standing with the bank (M3.4).
 * @param {{type: string, product?: string, world?: string}[]} [options.builds=[]] - Buildings to queue, on the
 *   home world or on an extra world named by class.
 * @returns {{options: Object, ok: boolean, failureCount: number, failures: Object[], summary: Object}} The
 *   options used, whether every check passed, the failures (the first 50), and the metrics summary.
 * @throws {Error} For a bad day count, or a scenario that can't be built.
 * @example
 * const result = runSimulation({ days: 90, galaxy: 'small', builds: [{ type: 'Farm', product: 'cotton' }] });
 * if (!result.ok) console.error(result.failures);
 */
function runSimulation(options = {}) {
  const run = {
    days: options.days ?? DEFAULT_RUN.days,
    seed: options.seed ?? DEFAULT_RUN.seed,
    galaxy: options.galaxy ?? 'default',
    overrides: options.overrides ?? {},
    worlds: options.worlds ?? [],
    builds: options.builds ?? [],
    holds: options.holds ?? [],
    mothballs: options.mothballs ?? [],
    borrow: options.borrow ?? 0,
    debtShare: options.debtShare ?? 0,
    othersOwe: options.othersOwe ?? 0,
    rivals: options.rivals ?? 0,
    buy: options.buy ?? null,
    repay: options.repay ?? false,
    weekly: options.weekly ?? false
  };
  if (!Number.isSafeInteger(run.days) || run.days < 1) {
    throw new Error(`Days must be a whole number of 1 or more, got ${run.days}`);
  }

  return withRandom(createSeededRandom(run.seed), () => {
    const scenario = createScenario(run);
    const { game } = scenario;
    const tracker = createTracker(scenario);
    const buyer = createBuyer(scenario, run.buy);
    const repayer = createRepayer(scenario, run.repay);
    const mothballer = createMothballer(scenario, run.mothballs);
    const { ticksPerDay } = getCalendarTuning(game.getInternals());
    const failures = [];
    let failureCount = 0;

    for (let day = 1; day <= run.days; day++) {
      buyer.beforeDay(day); // before the day's cash is counted, so the P&L check covers only the day itself
      repayer.beforeDay();
      mothballer.beforeDay(day);
      const cashBefore = checks.snapshotCash(game);
      const { days } = game.advanceTicks(ticksPerDay, 'wait');
      for (const report of days) {
        const found = checks.checkDay(game, report, cashBefore);
        failureCount += found.length;
        failures.push(...found.slice(0, Math.max(0, MAX_FAILURES_KEPT - failures.length)));
        tracker.recordDay(report);
      }
    }

    return { options: run, ok: failureCount === 0, failureCount, failures,
      summary: { ...tracker.summarize(), purchase: buyer.getPurchase() } };
  });
}

module.exports = {
  DEFAULT_RUN,
  MAX_FAILURES_KEPT,
  runSimulation
};
