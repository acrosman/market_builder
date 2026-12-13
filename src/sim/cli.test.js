const { parseWhole, parseGalaxy, parseOverride, parseBuild, parseHold, parseCommandLine, main, USAGE } = require('./cli');
const harness = require('./harness');

/**
 * Collect what main() prints.
 * @returns {{io: Object, out: string[], err: string[]}} Writers and what they got.
 */
function capture() {
  const out = [];
  const err = [];
  return { io: { out: (text) => out.push(text), err: (text) => err.push(text) }, out, err };
}

describe('harness command line (M1.6)', () => {
  test('option readers', () => {
    expect(parseWhole('90', 'days')).toBe(90);
    expect(parseWhole(undefined, 'days')).toBeUndefined();
    expect(() => parseWhole('ten', 'days')).toThrow('--days needs a whole number');
    expect(parseGalaxy('small')).toBe('small');
    expect(parseGalaxy(undefined)).toBeUndefined();
    expect(parseGalaxy('10,20,25')).toEqual({ systemCount: 10, connectionCount: 20, stellarObjectCount: 25 });
    expect(() => parseGalaxy('10,20')).toThrow('--galaxy needs');
    expect(parseOverride('moneyGrowth.salesShare=0.1')).toEqual(['moneyGrowth.salesShare', 0.1]);
    expect(parseOverride('demand.basket={"wheat":5}')).toEqual(['demand.basket', { wheat: 5 }]);
    expect(parseOverride('a.b=text')).toEqual(['a.b', 'text']);
    expect(() => parseOverride('=1')).toThrow('--set needs');
    expect(parseBuild('Farm:cotton')).toEqual({ type: 'Farm', product: 'cotton' });
    expect(parseBuild('Mine')).toEqual({ type: 'Mine' });
    expect(parseBuild('Mine@Metal World')).toEqual({ type: 'Mine', world: 'Metal World' });
    expect(parseBuild('Farm:cotton@Earth-like')).toEqual({ type: 'Farm', product: 'cotton', world: 'Earth-like' });
    expect(parseHold('wheat')).toEqual({ good: 'wheat' });
    expect(parseHold('metalOre@Metal World')).toEqual({ good: 'metalOre', world: 'Metal World' });
  });

  test('parseCommandLine builds harness options, leaving defaults to the harness', () => {
    expect(parseCommandLine(['--days', '30', '--seed', '4', '--galaxy', 'small', '--build', 'Farm:cotton',
      '--build', 'Farm', '--world', 'Earth-like', '--build', 'Mine@Earth-like', '--set', 'drift.rate=0.1',
      '--json'])).toEqual({
      help: false,
      json: true,
      options: { days: 30, seed: 4, galaxy: 'small', worlds: ['Earth-like'],
        builds: [{ type: 'Farm', product: 'cotton' }, { type: 'Farm' }, { type: 'Mine', world: 'Earth-like' }],
        holds: [], overrides: { 'drift.rate': 0.1 } }
    });
    expect(parseCommandLine([])).toEqual({ help: false, json: false, options: { worlds: [], builds: [], holds: [], overrides: {} } });
    expect(parseCommandLine(['--hold', 'wheat', '--hold', 'cotton@Earth-like']).options.holds)
      .toEqual([{ good: 'wheat' }, { good: 'cotton', world: 'Earth-like' }]);
    expect(() => parseCommandLine(['--nope'])).toThrow();
  });

  test('main prints the report and exits 0 when the checks pass, or JSON with --json', () => {
    const text = capture();
    expect(main(['--days', '3', '--galaxy', 'small'], text.io)).toBe(0);
    expect(text.out.join('')).toContain('Checks: all passed for 3 days');

    const json = capture();
    expect(main(['--days', '2', '--galaxy', 'small', '--json'], json.io)).toBe(0);
    expect(JSON.parse(json.out.join('')).ok).toBe(true);
  });

  test('main exits 1 when a check fails', () => {
    const spy = jest.spyOn(harness, 'runSimulation').mockReturnValue({
      options: { days: 1, seed: 1, galaxy: 'small', overrides: {}, builds: [] },
      ok: false,
      failureCount: 1,
      failures: [{ day: 1, check: 'pnl', detail: 'off' }],
      summary: { days: 1, buildings: [], worlds: [], prices: {}, money: {},
        supply: { endowedAtStart: 0, endowedAtEnd: 0, growth: 0, capped: 0, recirculationPaid: 0,
          recirculationCollected: 0 } }
    });
    try {
      const io = capture();
      expect(main([], io.io)).toBe(1);
      expect(io.out.join('')).toContain('day 1 pnl: off');
    } finally {
      spy.mockRestore();
    }
  });

  test('main shows usage for --help, and exits 2 for bad options or a scenario that cannot be built', () => {
    const help = capture();
    expect(main(['--help'], help.io)).toBe(0);
    expect(help.out.join('')).toBe(USAGE);

    const bad = capture();
    expect(main(['--days', 'x'], bad.io)).toBe(2);
    expect(bad.err.join('')).toContain('--days needs a whole number');

    const unbuildable = capture();
    expect(main(['--days', '1', '--galaxy', 'small', '--build', 'Farm:ironOre'], unbuildable.io)).toBe(2);
    expect(unbuildable.err.join('')).toContain("Can't build Farm");
  });
});
