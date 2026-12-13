const { formatNumber, formatRange, table, describeOptions, formatReport } = require('./report');
const { runSimulation } = require('./harness');

describe('harness report (M1.6)', () => {
  test('numbers get separators and a tenth at most; missing ones show a dash', () => {
    expect(formatNumber(1234567)).toBe('1,234,567');
    expect(formatNumber(101.94)).toBe('101.9');
    expect(formatNumber(null)).toBe('-');
    expect(formatNumber(Number.NaN)).toBe('-');
    expect(formatRange({ start: 5, end: 3, min: 3, max: 5 })).toBe('5 → 3 (3..5)');
    expect(formatRange(null)).toBe('-');
  });

  test('tables pad every column to its widest cell', () => {
    expect(table(['a', 'bb'], [['xyz', 1], ['q', null]])).toEqual(['a    bb', 'xyz  1', 'q    -']);
  });

  test('options read as one line', () => {
    expect(describeOptions({ days: 90, seed: 2, galaxy: 'small', overrides: { 'drift.rate': 0.1 },
      worlds: ['Earth-like'], builds: [{ type: 'Farm', product: 'cotton' }, { type: 'Mine', world: 'Earth-like' }],
      holds: [{ good: 'wheat' }, { good: 'metalOre', world: 'Earth-like' }] }))
      .toBe('days 90 | seed 2 | galaxy small | extra worlds Earth-like | builds Farm:cotton, Mine@Earth-like | '
        + 'holds wheat, metalOre@Earth-like | overrides drift.rate=0.1');
    expect(describeOptions({ days: 1, seed: 1, galaxy: { systemCount: 3 }, overrides: {}, builds: [] }))
      .toBe('days 1 | seed 1 | galaxy {"systemCount":3} | extra worlds none | builds none | holds none | overrides none');
  });

  test('a passing run reports every section', () => {
    const text = formatReport(runSimulation({ days: 5, galaxy: 'small' }));
    expect(text).toContain('Checks: all passed for 5 days');
    for (const section of ['Buildings', 'Worlds owned by companies', 'Prices', 'Money by kind of holder',
      'Company stock at the end',
      'Money supply']) {
      expect(text).toContain(section);
    }
    expect(text).toMatch(/Farm\s+1\s+wheat\s+[\d,]+\*/);
    expect(text.endsWith('\n')).toBe(true);
  });

  test('a failing run lists its failures, and a building that never pays back says so', () => {
    const result = runSimulation({ days: 2, galaxy: 'small' });
    result.ok = false;
    result.failureCount = 1;
    result.failures = [{ day: 2, check: 'stock', detail: 'Harvest wheat stock is -1' }];
    result.summary.buildings[0] = { ...result.summary.buildings[0], paybackDays: null, cost: null, products: [] };
    const text = formatReport(result);
    expect(text).toContain('Checks: 1 FAILED');
    expect(text).toContain('day 2 stock: Harvest wheat stock is -1');
    expect(text).toContain('never');
  });
});
