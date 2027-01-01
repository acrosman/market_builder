/**
 * The daily cycle: everything that happens once a day, in a fixed order, kept visible in one place.
 *
 * `src/time/clock.js` calls `runDailyCycle(game, day)` **explicitly** when the clock crosses a day boundary,
 * then emits `'day'` for observers only. The cycle does not run through the EventBus because
 * `EventBus.emit` catches and logs every exception (a failed interest step would let solvency run on
 * half-updated state) and runs function listeners before subscriber objects whatever order they registered
 * in. Here a step that throws stops the cycle and the error reaches the caller.
 *
 * Steps receive a context `{ game, day, report }` and may add entries to `report.events`. Steps that move
 * money do it through `src/economy/money.js`, so `game.auditMoney()` stays balanced.
 */
const { getCalendarTuning, weekOfDay, dayOfWeek, isLastDayOfWeek } = require('./calendar');
const { runWorldsStep, runMoneyGrowthStep, runRecirculationStep, runInterestStep } = require('../economy/dailyEconomy');
const { runPriceIndexStep } = require('../economy/priceIndex');
const { runHoldingsStep } = require('../holdings');
const { runSolvencyStep } = require('../solvency');
const { runSummariesStep } = require('../economy/companyReports');
const { runRivalsStep } = require('../rivals/step');

/**
 * The daily steps, in the order they run. Empty steps are placeholders for the milestones named in the
 * roadmap; they hold the order now so later steps slot in without reordering anything.
 * @type {ReadonlyArray<{name: string, run: Function}>}
 */
const DAILY_STEPS = Object.freeze([
  // Each world's runDay(ctx): production, sale of output, upkeep, consumption, drift (M1.4).
  { name: 'worlds', run: runWorldsStep },
  // New money where production sold today (M1.6, D-54).
  { name: 'growth', run: runMoneyGrowthStep },
  // The galaxy's gap to its target, to or from world wallets (M1.4, D-53).
  { name: 'recirculation', run: runRecirculationStep },
  // Galaxy prices move with what companies made and used today (M2.5, D-152).
  { name: 'prices', run: runPriceIndexStep },
  // Each week, what every world is worth at the new prices (M3.1, D-162), before anything reads a credit limit.
  { name: 'values', run: ({ game, report }) => { if (report.weekEnded) game.updateWorldValues(); } },
  // Each week, neglected worlds lose value and companies pay for worlds beyond their home world (M4.1c, src/holdings.js).
  { name: 'holdings', run: runHoldingsStep },
  // Weekly interest on company credit lines (M1.9, src/bank.js).
  { name: 'interest', run: runInterestStep },
  // Each week, overdrafts become debt, and companies that owe too much are warned, then lose worlds (M3.2, src/solvency.js).
  { name: 'solvency', run: runSolvencyStep },
  // Rival companies fly and act (M4.1, src/rivals/).
  { name: 'rivals', run: runRivalsStep },
  // M4.2: leaderboard of net worth by company.
  { name: 'leaderboard', run: () => {} },
  // Each company's ledger, the player's warnings, and the week's summary (M1.10, D-144, D-145).
  { name: 'summaries', run: runSummariesStep }
]);

/**
 * Run one day's cycle for the day that just ended.
 * @param {Game} game - Active game.
 * @param {number} day - 1-based day that just ended.
 * @param {ReadonlyArray<{name: string, run: Function}>} [steps=DAILY_STEPS] - Steps to run, in order.
 * @returns {{day: number, dayOfWeek: number, week: number, weekEnded: boolean, events: Object[]}} The day's
 *   report, plus whatever the steps add (`worlds`, `player`, `growth`, `recirculation`, `interest`; `rivals`: `src/rivals/step.js`; see
 *   `src/economy/dailyEconomy.js`; `holdings`: `src/holdings.js`; `solvency`: `src/solvency.js`; `alerts`, `weekly`: `src/economy/companyReports.js`).
 * @example
 * const report = runDailyCycle(game, 3);
 * // { day: 3, dayOfWeek: 3, week: 1, weekEnded: false, events: [], worlds: [...], player: {...}, ... }
 */
function runDailyCycle(game, day, steps = DAILY_STEPS) {
  const report = {
    day,
    dayOfWeek: dayOfWeek(day),
    week: weekOfDay(day),
    weekEnded: isLastDayOfWeek(day),
    events: []
  };
  const context = { game, day, report, tuning: getCalendarTuning(game.getInternals()) };

  for (const step of steps) {
    step.run(context);
  }

  return report;
}

module.exports = {
  DAILY_STEPS,
  runDailyCycle
};
