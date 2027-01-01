const { DAILY_STEPS, runDailyCycle } = require('./dailyCycle');
const { createTestGame } = require('../testFixtures');

describe('daily cycle', () => {
  test('the steps run in the roadmap order', () => {
    expect(DAILY_STEPS.map((step) => step.name))
      .toEqual(['worlds', 'growth', 'recirculation', 'prices', 'values', 'holdings', 'interest', 'solvency', 'rivals', 'leaderboard', 'summaries']);
  });

  test('runs every step once, in order, with the game, the day and the report', () => {
    const game = createTestGame();
    const calls = [];
    const steps = ['a', 'b', 'c'].map((name) => ({
      name,
      run: (context) => {
        calls.push([name, context.game, context.day]);
        context.report.events.push({ type: name });
      }
    }));

    const report = runDailyCycle(game, 3, steps);

    expect(calls).toEqual([['a', game, 3], ['b', game, 3], ['c', game, 3]]);
    expect(report.events).toEqual([{ type: 'a' }, { type: 'b' }, { type: 'c' }]);
  });

  test('reports the day, its week and whether the week ended', () => {
    const game = createTestGame();
    expect(runDailyCycle(game, 6)).toEqual(expect.objectContaining({ day: 6, week: 1, weekEnded: false, events: [] }));
    expect(runDailyCycle(game, 7)).toEqual(expect.objectContaining({ day: 7, week: 1, weekEnded: true, events: [] }));
    expect(runDailyCycle(game, 8)).toEqual(expect.objectContaining({ day: 8, week: 2, weekEnded: false, events: [] }));
  });

  test('a step that throws stops the cycle and reaches the caller', () => {
    const game = createTestGame();
    const later = jest.fn();
    const steps = [
      { name: 'fails', run: () => { throw new Error('interest failed'); } },
      { name: 'later', run: later }
    ];

    expect(() => runDailyCycle(game, 1, steps)).toThrow('interest failed');
    expect(later).not.toHaveBeenCalled();
  });

  test('the shipped steps leave the money balanced', () => {
    const game = createTestGame();
    runDailyCycle(game, 1);
    expect(game.auditMoney().balanced).toBe(true);
  });
});
