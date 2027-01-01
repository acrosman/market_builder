/**
 * The calendar: days and weeks worked out from the game's tick clock. Pure functions, no state.
 *
 * Days are 1-based: ticks 0 to ticksPerDay - 1 are Day 1, Week 1 (D-46). A day ends when the clock reaches a
 * multiple of `ticksPerDay`; that boundary runs the daily cycle for the day that just ended
 * (`src/time/dailyCycle.js`). The tick count is the only saved time state, so the calendar needs no saving.
 */

/**
 * Days in a week. Weekly events (the summary, interest) fall at the end of every seventh day.
 * @type {number}
 */
const DAYS_PER_WEEK = 7;

/**
 * Defaults for the `calendar` block of `game_internals.json`, used when a value is missing or invalid.
 * @type {Readonly<{ticksPerDay: number, advanceCapDays: number}>}
 */
const DEFAULT_CALENDAR_TUNING = Object.freeze({
  ticksPerDay: 10,
  advanceCapDays: 28
});

/**
 * True when a value is a whole number of at least 1.
 * @param {*} value - Value to check.
 * @returns {boolean} Whether it is a positive integer.
 * @example
 * isPositiveInteger(10); // true
 */
function isPositiveInteger(value) {
  return Number.isInteger(value) && value >= 1;
}

/**
 * Read the `calendar` block of the internals, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json` (`game.getInternals()`).
 * @returns {{ticksPerDay: number, advanceCapDays: number}} Calendar tuning.
 * @example
 * const { ticksPerDay } = getCalendarTuning(game.getInternals());
 */
function getCalendarTuning(internals = {}) {
  const block = internals?.calendar || {};
  return {
    ticksPerDay: isPositiveInteger(block.ticksPerDay) ? block.ticksPerDay : DEFAULT_CALENDAR_TUNING.ticksPerDay,
    advanceCapDays: isPositiveInteger(block.advanceCapDays)
      ? block.advanceCapDays
      : DEFAULT_CALENDAR_TUNING.advanceCapDays
  };
}

/**
 * The day a tick falls in, counting from Day 1.
 * @param {number} ticks - Cumulative game clock.
 * @param {number} ticksPerDay - Ticks in a day.
 * @returns {number} 1-based day.
 * @example
 * dayOfTick(0, 10); // 1
 * dayOfTick(10, 10); // 2
 */
function dayOfTick(ticks, ticksPerDay) {
  return Math.floor(ticks / ticksPerDay) + 1;
}

/**
 * The week a day falls in, counting from Week 1.
 * @param {number} day - 1-based day.
 * @returns {number} 1-based week.
 * @example
 * weekOfDay(7); // 1
 * weekOfDay(8); // 2
 */
function weekOfDay(day) {
  return Math.floor((day - 1) / DAYS_PER_WEEK) + 1;
}

/**
 * Day within its week, 1 to DAYS_PER_WEEK. The clock shows this beside the week (D-49).
 * @param {number} day - 1-based day.
 * @returns {number} 1-based day of the week.
 * @example
 * dayOfWeek(7); // 7
 * dayOfWeek(8); // 1
 */
function dayOfWeek(day) {
  return ((day - 1) % DAYS_PER_WEEK) + 1;
}

/**
 * True when a day is the last of its week.
 * @param {number} day - 1-based day.
 * @returns {boolean} Whether the week ends with this day.
 * @example
 * isLastDayOfWeek(14); // true
 */
function isLastDayOfWeek(day) {
  return day % DAYS_PER_WEEK === 0;
}

/**
 * True when reaching this tick ends a day. Tick 0 is the start of the game, not a boundary.
 * @param {number} ticks - Cumulative game clock after a tick.
 * @param {number} ticksPerDay - Ticks in a day.
 * @returns {boolean} Whether a day just ended.
 * @example
 * isDayBoundary(20, 10); // true: Day 2 just ended
 */
function isDayBoundary(ticks, ticksPerDay) {
  return ticks > 0 && ticks % ticksPerDay === 0;
}

/**
 * Ticks left until the current day ends. At the very start of a day that is a whole day.
 * @param {number} ticks - Cumulative game clock.
 * @param {number} ticksPerDay - Ticks in a day.
 * @returns {number} Ticks to the next day boundary, 1 to ticksPerDay.
 * @example
 * ticksUntilNextDay(34, 10); // 6
 */
function ticksUntilNextDay(ticks, ticksPerDay) {
  return ticksPerDay - (ticks % ticksPerDay);
}

/**
 * Everything the interface needs to show the clock. `day` is the day count since the game began, for game
 * logic; players see `dayOfWeek` and `tickOfDay`, both counted from 1 (D-49). The tick clock itself still
 * starts at 0.
 * @param {number} ticks - Cumulative game clock.
 * @param {number} ticksPerDay - Ticks in a day.
 * @returns {{ticks: number, day: number, dayOfWeek: number, week: number, tickOfDay: number,
 *   ticksPerDay: number}} Clock reading.
 * @example
 * describeClock(74, 10); // { ticks: 74, day: 8, dayOfWeek: 1, week: 2, tickOfDay: 5, ticksPerDay: 10 }
 */
function describeClock(ticks, ticksPerDay) {
  const day = dayOfTick(ticks, ticksPerDay);
  return {
    ticks,
    day,
    dayOfWeek: dayOfWeek(day),
    week: weekOfDay(day),
    tickOfDay: (ticks % ticksPerDay) + 1,
    ticksPerDay
  };
}

/**
 * Whole days since a game started.
 * @param {Object} game - The game.
 * @returns {number} 0 on the first day; 7 as the first week ends.
 * @example
 * daysPassed(game); // 12
 */
function daysPassed(game) {
  return Math.floor(game.getTicks() / getCalendarTuning(game.getInternals()).ticksPerDay);
}

module.exports = {
  DAYS_PER_WEEK,
  DEFAULT_CALENDAR_TUNING,
  getCalendarTuning,
  dayOfTick,
  weekOfDay,
  dayOfWeek,
  isLastDayOfWeek,
  isDayBoundary,
  ticksUntilNextDay,
  describeClock,
  daysPassed
};
