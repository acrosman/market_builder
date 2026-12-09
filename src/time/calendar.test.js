const {
  DEFAULT_CALENDAR_TUNING,
  getCalendarTuning,
  dayOfTick,
  weekOfDay,
  isLastDayOfWeek,
  isDayBoundary,
  ticksUntilNextDay,
  describeClock
} = require('./calendar');
const { loadInternals } = require('../internals');

describe('calendar', () => {
  describe('getCalendarTuning', () => {
    test('the shipped file matches the defaults', () => {
      expect(getCalendarTuning(loadInternals())).toEqual(DEFAULT_CALENDAR_TUNING);
    });

    test('uses defaults when the block is missing', () => {
      expect(getCalendarTuning({})).toEqual(DEFAULT_CALENDAR_TUNING);
      expect(getCalendarTuning(undefined)).toEqual(DEFAULT_CALENDAR_TUNING);
    });

    test.each([0, -3, 2.5, '10', null])('ignores an invalid value (%p) key by key', (bad) => {
      expect(getCalendarTuning({ calendar: { ticksPerDay: bad, advanceCapDays: 14 } }))
        .toEqual({ ticksPerDay: DEFAULT_CALENDAR_TUNING.ticksPerDay, advanceCapDays: 14 });
      expect(getCalendarTuning({ calendar: { ticksPerDay: 12, advanceCapDays: bad } }))
        .toEqual({ ticksPerDay: 12, advanceCapDays: DEFAULT_CALENDAR_TUNING.advanceCapDays });
    });
  });

  describe('days and weeks follow ticks exactly', () => {
    test.each([
      [0, 1], [9, 1], [10, 2], [19, 2], [69, 7], [70, 8], [279, 28], [280, 29]
    ])('tick %i is day %i', (ticks, day) => {
      expect(dayOfTick(ticks, 10)).toBe(day);
    });

    test.each([
      [1, 1], [7, 1], [8, 2], [14, 2], [15, 3], [28, 4]
    ])('day %i is in week %i', (day, week) => {
      expect(weekOfDay(day)).toBe(week);
    });

    test('a week ends on every seventh day', () => {
      expect([6, 7, 8, 13, 14, 21].map(isLastDayOfWeek)).toEqual([false, true, false, false, true, true]);
    });
  });

  describe('isDayBoundary', () => {
    test('is true at each multiple of ticksPerDay after the start', () => {
      expect(isDayBoundary(0, 10)).toBe(false);
      expect(isDayBoundary(9, 10)).toBe(false);
      expect(isDayBoundary(10, 10)).toBe(true);
      expect(isDayBoundary(15, 10)).toBe(false);
      expect(isDayBoundary(30, 10)).toBe(true);
    });
  });

  describe('ticksUntilNextDay', () => {
    test('counts to the next boundary, a whole day at the start of one', () => {
      expect(ticksUntilNextDay(0, 10)).toBe(10);
      expect(ticksUntilNextDay(34, 10)).toBe(6);
      expect(ticksUntilNextDay(39, 10)).toBe(1);
      expect(ticksUntilNextDay(40, 10)).toBe(10);
    });
  });

  describe('describeClock', () => {
    test('reports day, week and tick of day', () => {
      expect(describeClock(0, 10)).toEqual({ ticks: 0, day: 1, week: 1, tickOfDay: 0, ticksPerDay: 10 });
      expect(describeClock(74, 10)).toEqual({ ticks: 74, day: 8, week: 2, tickOfDay: 4, ticksPerDay: 10 });
    });
  });
});
