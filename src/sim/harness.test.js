const { runSimulation, MAX_FAILURES_KEPT } = require('./harness');
const checks = require('./checks');

describe('balance harness (M1.6)', () => {
  test('a run on the small galaxy passes every check and conserves money', () => {
    const result = runSimulation({ days: 30, galaxy: 'small', builds: [{ type: 'Farm', product: 'cotton' }] });

    expect(result.ok).toBe(true);
    expect(result.failures).toEqual([]);
    expect(result.options).toEqual(expect.objectContaining({ days: 30, seed: 1, galaxy: 'small' }));
    expect(result.summary.days).toBe(30);
    expect(result.summary.buildings).toHaveLength(2);
    expect(result.summary.supply.growth).toBeGreaterThan(0);
  });

  test('a held good fills the home world\'s storage and the run still passes every check (M2.2)', () => {
    const result = runSimulation({ days: 10, galaxy: 'small', holds: [{ good: 'wheat' }] });
    expect(result.ok).toBe(true);
    expect(result.summary.stock).toEqual([
      expect.objectContaining({ used: 300, capacity: 300, goods: { wheat: 300 } })
    ]);
  });

  test('the same seed gives the same run on a generated galaxy, and another seed a different galaxy', () => {
    const first = runSimulation({ days: 3, seed: 7 });
    const again = runSimulation({ days: 3, seed: 7 });
    const other = runSimulation({ days: 3, seed: 8 });
    expect(again.summary).toEqual(first.summary);
    expect(other.summary.money.worlds.start).not.toBe(first.summary.money.worlds.start);
    expect(first.ok).toBe(true);
  });

  test('tuning overrides reach the game: no growth share, no new money', () => {
    const result = runSimulation({ days: 10, galaxy: 'small', overrides: { 'moneyGrowth.salesShare': 0 } });
    expect(result.summary.supply.growth).toBe(0);
    expect(result.summary.supply.endowedAtEnd).toBe(result.summary.supply.endowedAtStart);
  });

  test('failures are counted every day, and only the first ones are kept', () => {
    const spy = jest.spyOn(checks, 'checkDay').mockReturnValue(
      Array.from({ length: 20 }, () => ({ day: 1, check: 'stock', detail: 'broken' })));
    try {
      const result = runSimulation({ days: 5, galaxy: 'small' });
      expect(result.ok).toBe(false);
      expect(result.failureCount).toBe(100);
      expect(result.failures).toHaveLength(MAX_FAILURES_KEPT);
    } finally {
      spy.mockRestore();
    }
  });

  test('a bad day count is refused', () => {
    expect(() => runSimulation({ days: 0 })).toThrow('Days must be');
    expect(() => runSimulation({ days: 1.5 })).toThrow('Days must be');
  });
});
