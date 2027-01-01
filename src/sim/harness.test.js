const { runSimulation, MAX_FAILURES_KEPT } = require('./harness');
const checks = require('./checks');
const { formatReport } = require('./report');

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

  test('a company that borrows pays interest, and the run still passes every check (M1.9)', () => {
    const result = runSimulation({ days: 21, galaxy: 'small', borrow: 10000 });
    expect(result.failures).toEqual([]);
    const [credit] = result.summary.credit;
    expect(credit.debt).toBe(10000);
    expect(credit.interest).toBeGreaterThan(0);
    expect(() => runSimulation({ days: 1, galaxy: 'small', borrow: 10000000 })).toThrow(/Can't borrow 10000000: credit_limit \(\d+ available\)/);
  });

  test('a losing company is warned, loses its world and is dissolved, and the run plays on and still passes every check (M3.2)', () => {
    const result = runSimulation({ days: 91, galaxy: 'small', borrow: 30000,
      // A world that takes only half its worth off the debt leaves a debt behind, so the company is dissolved.
      overrides: { 'production.energyUnitCost': 80, 'solvency.seizureShare': 0.5 } });
    expect(result.failures).toEqual([]);
    const types = result.summary.solvency.map(({ type }) => type);
    expect(types).toContain('overdraft_covered');
    expect(types).toContain('bank_warning');
    expect(types.slice(-2)).toEqual(['world_seized', 'company_dissolved']);
    expect(result.summary.solvency.at(-1).day).toBeLessThan(91);
    expect(formatReport(result)).toContain('The bank and companies that owe too much (M3.2)');
  });

  test('rivals play alongside, every check passes, and the report lists them (M4.1)', () => {
    const result = runSimulation({ days: 21, rivals: 2, galaxy: { systemCount: 8, connectionCount: 12, stellarObjectCount: 16 } });
    expect(result.failures).toEqual([]);
    expect(result.summary.rivals).toHaveLength(3);
    const [own, ...rivals] = result.summary.rivals;
    expect(own.company).toBe('Harness Holdings');
    rivals.forEach(({ buildings, explored }) => {
      expect(buildings).toBeGreaterThan(1);
      expect(explored).toBeGreaterThan(1);
    });
    expect(formatReport(result)).toContain('Companies with rivals, at the end (M4.1)');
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
