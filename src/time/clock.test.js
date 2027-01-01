const dailyCycle = require('./dailyCycle');
const { STOP_REASONS, STOP_CONDITIONS, NOTICE_TYPES } = require('./clock');
const { SOLVENCY_EVENTS } = require('../solvency');
const { getSaveData, loadGame } = require('../persistence');
const { getGameMessages } = require('../gameMessages');
const { createTestGame, TEST_DATA_DIRECTORY } = require('../testFixtures');

/**
 * Queue a building on the company's Farm World (object 3) that finishes after the given ticks.
 * @param {Game} game - Game from `createTestGame()`.
 * @param {number} ticks - Ticks until it finishes.
 * @returns {Object} The world.
 * @example
 * queueConstruction(game, 15);
 */
function queueConstruction(game, ticks) {
  const world = game.findStellarObject(3);
  world.buildings.enqueue('Warehouse', { label: 'Warehouse', ticks });
  return world;
}

describe('clock', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('advanceTicks', () => {
    test('runs the daily cycle once at each day boundary, for the day that ended', () => {
      const game = createTestGame();
      const run = jest.spyOn(dailyCycle, 'runDailyCycle');

      game.advanceTicks(9, 'test');
      expect(run).not.toHaveBeenCalled();

      game.advanceTicks(1, 'test');
      expect(run).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenLastCalledWith(game, 1);

      game.advanceTicks(25, 'test');
      expect(run.mock.calls.map((call) => call[1])).toEqual([1, 2, 3]);
    });

    test('returns the day reports and emits each one as a day event after its cycle', () => {
      const game = createTestGame();
      const order = [];
      jest.spyOn(dailyCycle, 'runDailyCycle').mockImplementation((_game, day) => {
        order.push(`cycle ${day}`);
        return { day, week: 1, weekEnded: false, events: [] };
      });
      game.getEventBus().on('day', (report) => order.push(`day event ${report.day}`));
      game.getEventBus().on('tick', ({ ticks }) => {
        if (ticks % 10 === 0) order.push(`tick ${ticks}`);
      });

      const result = game.advanceTicks(20, 'jump');

      expect(order).toEqual(['tick 10', 'cycle 1', 'day event 1', 'tick 20', 'cycle 2', 'day event 2']);
      expect(result.days.map((report) => report.day)).toEqual([1, 2]);
      expect(result).toEqual(expect.objectContaining({ ticks: 20, delta: 1, action: 'jump' }));
    });

    test('follows ticksPerDay from the internals', () => {
      const game = createTestGame({ calendar: { ticksPerDay: 4, advanceCapDays: 28 } });
      const result = game.advanceTicks(9, 'test');
      expect(result.days.map((report) => report.day)).toEqual([1, 2]);
      expect(game.getClock()).toEqual({ ticks: 9, day: 3, dayOfWeek: 3, week: 1, tickOfDay: 2, ticksPerDay: 4 });
    });

    test('returns construction finishing as a notice', () => {
      const game = createTestGame();
      queueConstruction(game, 3);

      const result = game.advanceTicks(5, 'test');

      expect(result.notices).toEqual([{
        type: NOTICE_TYPES.CONSTRUCTION_COMPLETE,
        objectId: 3,
        objectName: 'Harvest',
        systemId: 3,
        owner: 'Test Corp',
        buildingType: 'Warehouse',
        buildingLabel: 'Warehouse'
      }]);
    });

    test('says nothing about construction finishing on another company\'s world (M4.1)', () => {
      const game = createTestGame();
      queueConstruction(game, 3);
      game.findStellarObject(3).setOwner('Rival Co');

      expect(game.advanceTicks(5, 'test').notices).toEqual([]);
    });

    test('refuses a call from a tick listener while the clock is advancing', () => {
      const game = createTestGame();
      const errors = [];
      game.getEventBus().on('tick', () => {
        try {
          game.advanceTicks(1, 'nested');
        } catch (error) {
          errors.push(error.message);
        }
      });

      game.advanceTicks(2, 'test');

      expect(game.getTicks()).toBe(2);
      expect(errors).toEqual([
        'advanceTicks refused: the clock is already advancing',
        'advanceTicks refused: the clock is already advancing'
      ]);
    });

    test('refuses a call from a daily step, and the clock can advance again afterwards', () => {
      const game = createTestGame();
      jest.spyOn(dailyCycle, 'runDailyCycle').mockImplementationOnce(() => game.advanceTicks(1, 'nested'));

      expect(() => game.advanceTicks(10, 'test')).toThrow('already advancing');
      expect(game.getTicks()).toBe(10);

      game.advanceTicks(1, 'test');
      expect(game.getTicks()).toBe(11);
    });

    test('advancing zero ticks reports the current clock and nothing else', () => {
      const game = createTestGame();
      game.advanceTicks(4, 'test');
      expect(game.advanceTicks(0, 'test')).toEqual({ ticks: 4, delta: 0, action: 'test', notices: [], days: [] });
    });
  });

  describe('actions return the time they spent', () => {
    test('a jump that crosses a day boundary returns that day\'s report', () => {
      const game = createTestGame();
      game.advanceTicks(8, 'test');

      // System 1 to System 2 costs 3 ticks: 8 -> 11 crosses the end of Day 1.
      const result = game.jumpToSystem(2);

      expect(result.success).toBe(true);
      expect(result.days).toEqual([expect.objectContaining({ day: 1, week: 1, weekEnded: false, events: [] })]);
      expect(result.notices).toEqual([]);
    });

    test('docking returns construction that finished during it', () => {
      const game = createTestGame();
      queueConstruction(game, 1);
      game.jumpToSystem(2);

      const result = game.dockAtStation(2);

      expect(result.success).toBe(true);
      expect(result.notices.map((notice) => notice.buildingType)).toEqual([]);
      // It finished during the jump (3 ticks), which returned it instead.
      expect(game.findStellarObject(3).buildings.countBuilt('Warehouse')).toBe(1);
    });

    test('land and take off return notices and day reports', () => {
      const game = createTestGame();
      game.advanceTicks(9, 'test');
      queueConstruction(game, 1);

      const landed = game.landOnPlanet(1);
      expect(landed.success).toBe(true);
      expect(landed.days.map((report) => report.day)).toEqual([1]);
      expect(landed.notices.map((notice) => notice.buildingType)).toEqual(['Warehouse']);

      const tookOff = game.takeOff();
      expect(tookOff.success).toBe(true);
      expect(tookOff).toEqual(expect.objectContaining({ notices: [], days: [] }));
    });
  });

  describe('jumping requires being in space (#71)', () => {
    test('a docked ship cannot jump', () => {
      const game = createTestGame();
      game.jumpToSystem(2);
      game.dockAtStation(2);
      const ticks = game.getTicks();

      const result = game.jumpToSystem(1);

      expect(result).toEqual({ success: false, reason: 'Take off before jumping' });
      expect(game.getPlayer().location).toBe(2);
      expect(game.getTicks()).toBe(ticks);
    });

    test('a landed ship cannot jump, and can once it takes off', () => {
      const game = createTestGame();
      game.landOnPlanet(1);

      expect(game.validateJump(2)).toEqual({ valid: false, reason: 'Take off before jumping' });

      game.takeOff();
      expect(game.validateJump(2)).toEqual({ valid: true });
    });
  });

  describe('advanceTime', () => {
    test('+1 day runs to the next day boundary and runs the daily cycle once', () => {
      const game = createTestGame();
      game.advanceTicks(4, 'test');

      const result = game.advanceTime({ mode: 'days', days: 1 });

      expect(result).toEqual(expect.objectContaining({
        success: true,
        mode: 'days',
        stopReason: 'days_elapsed',
        daysAdvanced: 1,
        clock: { ticks: 10, day: 2, dayOfWeek: 2, week: 1, tickOfDay: 1, ticksPerDay: 10 }
      }));
      expect(result.days.map((report) => report.day)).toEqual([1]);
    });

    test('+1 week passes seven days', () => {
      const game = createTestGame();
      const result = game.advanceTime({ mode: 'days', days: 7 });
      expect(result.daysAdvanced).toBe(7);
      expect(result.clock).toEqual(expect.objectContaining({ day: 8, week: 2 }));
    });

    test('ticks passed while waiting are tagged as waiting', () => {
      const game = createTestGame();
      const actions = new Set();
      game.getEventBus().on('tick', ({ action }) => actions.add(action));
      game.advanceTime({ mode: 'days', days: 1 });
      expect([...actions]).toEqual(['wait']);
    });

    test('until something happens stops when construction finishes', () => {
      const game = createTestGame();
      queueConstruction(game, 15);

      const result = game.advanceTime({ mode: 'until' });

      expect(result.stopReason).toBe('construction_complete');
      expect(result.daysAdvanced).toBe(2);
      expect(result.notices.map((notice) => notice.buildingLabel)).toEqual(['Warehouse']);
      expect(game.getTicks()).toBe(20);
    });

    test('until something happens stops at the end of the week', () => {
      const game = createTestGame();
      game.advanceTicks(23, 'test');

      const result = game.advanceTime({ mode: 'until' });

      expect(result.stopReason).toBe('week_end');
      expect(result.days.map((report) => report.day)).toEqual([3, 4, 5, 6, 7]);
      expect(result.clock).toEqual(expect.objectContaining({ day: 8, dayOfWeek: 1, week: 2, tickOfDay: 1 }));
    });

    test('until something happens stops at the cap when nothing happens', () => {
      const game = createTestGame({ calendar: { ticksPerDay: 10, advanceCapDays: 3 } });

      const result = game.advanceTime({ mode: 'until' });

      expect(result.stopReason).toBe('cap');
      expect(result.daysAdvanced).toBe(3);
      expect(game.getClock().day).toBe(4);
    });

    test.each([
      [{ mode: 'days', days: 0 }, 'Choose between 1 and 28 days.'],
      [{ mode: 'days', days: 29 }, 'Choose between 1 and 28 days.'],
      [{ mode: 'days', days: 1.5 }, 'Choose between 1 and 28 days.'],
      [{ mode: 'days', days: '7' }, 'Choose between 1 and 28 days.'],
      [{ mode: 'forever' }, 'That is not a way to pass time.'],
      [undefined, 'That is not a way to pass time.']
    ])('refuses %p without passing time', (request, reason) => {
      const game = createTestGame();
      expect(game.advanceTime(request)).toEqual({ success: false, reason });
      expect(game.getTicks()).toBe(0);
    });

    test('keeps the money balanced', () => {
      const game = createTestGame();
      game.advanceTime({ mode: 'days', days: 28 });
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('every stop reason and notice type has a message', () => {
      const messages = getGameMessages(TEST_DATA_DIRECTORY, 'time');
      STOP_REASONS.forEach((reason) => expect(typeof messages.stop_reasons[reason]).toBe('string'));
      Object.values(NOTICE_TYPES).forEach((type) => expect(typeof messages.notices[type]).toBe('string'));
      [...Object.values(SOLVENCY_EVENTS), 'world_seized_surplus']
        .forEach((type) => expect(typeof messages.solvency[type]).toBe('string'));
      expect(STOP_CONDITIONS.map((condition) => condition.reason)).toEqual([
        'company_dissolved', 'world_seized', 'bank_warning',
        'construction_complete', 'low_cash', 'cash_reserve', 'market_full', 'neglected', 'week_end']);
    });
  });

  describe('saving', () => {
    test('a save keeps the clock', () => {
      const game = createTestGame();
      game.advanceTicks(74, 'test');

      const loaded = loadGame(JSON.parse(JSON.stringify(getSaveData(game))));

      expect(loaded.getClock()).toEqual({ ticks: 74, day: 8, dayOfWeek: 1, week: 2, tickOfDay: 5, ticksPerDay: 10 });
    });

    test('the player state carries the clock', () => {
      const game = createTestGame();
      game.advanceTicks(12, 'test');
      expect(game.getPlayerState().clock).toEqual({ ticks: 12, day: 2, dayOfWeek: 2, week: 1, tickOfDay: 3, ticksPerDay: 10 });
    });
  });
});
