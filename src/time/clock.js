/**
 * The game clock: the only code that advances time, and the advance-time controls built on it.
 *
 * `advanceTicks(game, n, action)` is behind `Game.advanceTicks`. For each tick it:
 * 1. emits `'tick'` `{ ticks, delta, action, notify }`. Subscribers advance by `delta`; `notify(notice)`
 *    reports something the player should hear about, such as construction finishing
 * 2. on a day boundary, calls `runDailyCycle(game, day)` explicitly, then emits `'day'` with the day's
 *    report for observers only
 *
 * Notices and day reports from every tick are buffered and returned, so the action that spent the time
 * (jump, dock, land, take off, wait) returns them with its result. A call made while the clock is already
 * advancing (from a tick listener or a daily step) is refused with an error.
 */
const {
  getCalendarTuning,
  dayOfTick,
  isDayBoundary,
  ticksUntilNextDay,
  describeClock
} = require('./calendar');
// Called through the module object so tests can observe the cycle with jest.spyOn.
const dailyCycle = require('./dailyCycle');
const { ALERT_TYPES } = require('../economy/companyReports');
const { SOLVENCY_EVENTS } = require('../solvency');
const { NOTICE_TYPES } = require('./notices');

/**
 * Games whose clock is advancing right now; the re-entrancy guard.
 * @type {WeakSet<Game>}
 */
const advancing = new WeakSet();

/**
 * Advance-time modes the interface may ask for.
 * @type {Readonly<{DAYS: string, UNTIL: string}>}
 */
const ADVANCE_MODES = Object.freeze({
  DAYS: 'days',
  UNTIL: 'until'
});

/**
 * A stop condition for a warning the day raised for the first time (src/economy/companyReports.js, D-144).
 * @param {string} type - One of ALERT_TYPES, also the stop reason.
 * @returns {{reason: string, test: Function}} The condition.
 * @example
 * stopOnAlert('low_cash');
 */
function stopOnAlert(type) {
  return {
    reason: type,
    test: (step) => step.days.some((report) => (report.alerts || []).some((alert) => alert.type === type))
  };
}

/**
 * A stop condition for something the bank did about one of the player's companies (src/solvency.js, M3.2).
 * @param {string} type - One of SOLVENCY_EVENTS, also the stop reason.
 * @returns {{reason: string, test: Function}} The condition.
 * @example
 * stopOnSolvency('world_seized');
 */
function stopOnSolvency(type) {
  return {
    reason: type,
    test: (step) => step.days.some((report) => (report.solvency || []).some((event) => event.isPlayer && event.type === type))
  };
}

/**
 * What stops "until something happens", checked in order after each day, the gravest first. Later milestones add
 * theirs: a rival acquisition (M4.2). Each `test` receives that day's `{ notices, days }`.
 * @type {ReadonlyArray<{reason: string, test: Function}>}
 */
const STOP_CONDITIONS = Object.freeze([
  stopOnSolvency(SOLVENCY_EVENTS.DISSOLVED),
  stopOnSolvency(SOLVENCY_EVENTS.WORLD_SEIZED),
  stopOnSolvency(SOLVENCY_EVENTS.WARNING),
  {
    reason: 'construction_complete',
    test: (step) => step.notices.some((notice) => notice.type === NOTICE_TYPES.CONSTRUCTION_COMPLETE)
  },
  stopOnAlert(ALERT_TYPES.LOW_CASH),
  stopOnAlert(ALERT_TYPES.CASH_RESERVE),
  stopOnAlert(ALERT_TYPES.MARKET_FULL),
  stopOnAlert(ALERT_TYPES.NEGLECTED),
  {
    reason: 'week_end',
    test: (step) => step.days.some((report) => report.weekEnded)
  }
]);

/**
 * Every reason an advance can stop, each with a `time.stop_reasons.*` message.
 * @type {ReadonlyArray<string>}
 */
const STOP_REASONS = Object.freeze(['days_elapsed', 'cap', ...STOP_CONDITIONS.map((condition) => condition.reason)]);

/**
 * Advance game time one tick at a time, running the daily cycle at each day boundary.
 *
 * `ticks` in each event is the **cumulative** clock; `delta` is the ticks elapsed in that event (always 1).
 * Time-based subscribers must use `delta`.
 * @param {Game} game - Active game.
 * @param {number} [numTicks=1] - Ticks to advance.
 * @param {string} [action='unknown'] - What spent the time (`jump`, `dock`, `land`, `takeoff`, `wait`).
 * @returns {{ticks: number, delta: number, action: string, notices: Object[], days: Object[]}} The last tick's
 *   data, plus every notice and day report produced along the way.
 * @throws {Error} When called while this game's clock is already advancing.
 * @example
 * const { ticks, notices, days } = advanceTicks(game, 12, 'jump');
 */
function advanceTicks(game, numTicks = 1, action = 'unknown') {
  if (advancing.has(game)) {
    throw new Error('advanceTicks refused: the clock is already advancing');
  }

  const { ticksPerDay } = getCalendarTuning(game.getInternals());
  const eventBus = game.getEventBus();
  const notices = [];
  const days = [];
  const ownNames = new Set((game.getPlayer()?.getOwnedCorporations?.(game.getCorporations()) || []).map(c => c.name));
  const notify = (notice) => {
    // What finishes on another company's world is its business, not a notice for the player (M4.1).
    if (notice.owner === undefined || ownNames.has(notice.owner)) {
      notices.push(notice);
    }
  };
  let lastTickData = { ticks: game.getTicks(), delta: 0, action };

  advancing.add(game);
  try {
    for (let i = 0; i < numTicks; i++) {
      game.setTicks(game.getTicks() + 1);
      lastTickData = { ticks: game.getTicks(), delta: 1, action };

      eventBus.emit('tick', { ...lastTickData, notify });

      if (isDayBoundary(lastTickData.ticks, ticksPerDay)) {
        const endedDay = dayOfTick(lastTickData.ticks, ticksPerDay) - 1;
        const report = dailyCycle.runDailyCycle(game, endedDay);
        days.push(report);
        eventBus.emit('day', report);
      }
    }
  } finally {
    advancing.delete(game);
  }

  return { ...lastTickData, notices, days };
}

/**
 * The part of a tick result an action returns to the renderer.
 * @param {{notices: Object[], days: Object[]}} tickResult - From `advanceTicks()`.
 * @returns {{notices: Object[], days: Object[]}} Notices and day reports.
 * @example
 * return { success: true, ...timeReport(game.advanceTicks(1, 'dock')) };
 */
function timeReport(tickResult) {
  return {
    notices: tickResult?.notices || [],
    days: tickResult?.days || []
  };
}

/**
 * The game's clock reading for the interface.
 * @param {Game} game - Active game.
 * @returns {{ticks: number, day: number, dayOfWeek: number, week: number, tickOfDay: number,
 *   ticksPerDay: number}} Clock reading.
 * @example
 * const { day, week } = getClock(game);
 */
function getClock(game) {
  return describeClock(game.getTicks(), getCalendarTuning(game.getInternals()).ticksPerDay);
}

/**
 * Check an advance request from the renderer.
 * @param {Game} game - Active game.
 * @param {Object} request - `{ mode: 'days', days }` or `{ mode: 'until' }`.
 * @param {number} cap - Most days one advance may cover.
 * @returns {{valid: boolean, mode?: string, days?: number, reason?: string}} The checked request.
 * @example
 * validateAdvanceRequest(game, { mode: 'days', days: 7 }, 28); // { valid: true, mode: 'days', days: 7 }
 */
function validateAdvanceRequest(game, request, cap) {
  const mode = request?.mode;
  if (mode === ADVANCE_MODES.UNTIL) {
    return { valid: true, mode, days: cap };
  }
  if (mode === ADVANCE_MODES.DAYS) {
    const days = request.days;
    if (Number.isInteger(days) && days >= 1 && days <= cap) {
      return { valid: true, mode, days };
    }
    return {
      valid: false,
      reason: game.getMessage('time.reasons.invalid_days', { cap }, 'Choose between 1 and {cap} days.')
    };
  }
  return {
    valid: false,
    reason: game.getMessage('time.reasons.invalid_mode', {}, 'That is not a way to pass time.')
  };
}

/**
 * Pass time a day at a time: a number of days, or until something happens. Each day runs to the next day
 * boundary, so every day passed runs the daily cycle exactly once; the first may be a partial day. Never
 * covers more than the `advanceCapDays` tuning.
 * @param {Game} game - Active game.
 * @param {Object} request - `{ mode: 'days', days }` or `{ mode: 'until' }`.
 * @returns {Object} `{ success: false, reason }`, or `{ success: true, mode, stopReason, daysAdvanced,
 *   notices, days, clock }`, where `stopReason` is one of `STOP_REASONS`.
 * @example
 * const result = advanceTime(game, { mode: 'until' });
 * // { success: true, stopReason: 'week_end', daysAdvanced: 5, ... }
 */
function advanceTime(game, request) {
  const { ticksPerDay, advanceCapDays } = getCalendarTuning(game.getInternals());
  const checked = validateAdvanceRequest(game, request, advanceCapDays);
  if (!checked.valid) {
    return { success: false, reason: checked.reason };
  }

  const notices = [];
  const days = [];
  let stopReason = checked.mode === ADVANCE_MODES.DAYS ? 'days_elapsed' : 'cap';

  for (let i = 0; i < checked.days; i++) {
    const step = timeReport(advanceTicks(game, ticksUntilNextDay(game.getTicks(), ticksPerDay), 'wait'));
    notices.push(...step.notices);
    days.push(...step.days);

    if (checked.mode === ADVANCE_MODES.UNTIL) {
      const met = STOP_CONDITIONS.find((condition) => condition.test(step));
      if (met) {
        stopReason = met.reason;
        break;
      }
    }
  }

  return {
    success: true,
    mode: checked.mode,
    stopReason,
    daysAdvanced: days.length,
    notices,
    days,
    clock: getClock(game)
  };
}

module.exports = {
  NOTICE_TYPES,
  ADVANCE_MODES,
  STOP_CONDITIONS,
  STOP_REASONS,
  advanceTicks,
  timeReport,
  getClock,
  validateAdvanceRequest,
  advanceTime
};
