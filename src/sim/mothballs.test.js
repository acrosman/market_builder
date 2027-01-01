const { runSimulation } = require('./harness');
const { formatReport } = require('./report');
const { parseCommandLine } = require('./cli');

describe('mothballing during a run (M3.3)', () => {
  test('the building stops costing from that day, and every check passes', () => {
    const run = (mothballs) => runSimulation({ days: 6, galaxy: 'small', holds: [{ good: 'wheat' }], mothballs });
    const kept = run([]);
    const off = run([{ type: 'Farm', day: 4 }]);
    expect(off.failures).toEqual([]);
    const upkeep = ({ summary }) => summary.buildings[0].upkeep;
    expect(upkeep(off)).toBeGreaterThan(0);
    expect(upkeep(off)).toBeLessThan(upkeep(kept));
    expect(formatReport(off)).toContain('mothballed Farm:4');
  });

  test('reads the option, and throws when there is nothing to mothball', () => {
    expect(parseCommandLine(['--mothball', 'Farm', '--mothball', 'Mine:30@Metal World']).options.mothballs)
      .toEqual([{ type: 'Farm', day: 1 }, { type: 'Mine', day: 30, world: 'Metal World' }]);
    expect(() => parseCommandLine(['--mothball', 'Farm:soon'])).toThrow('--mothball needs a whole number');
    expect(() => parseCommandLine(['--chains', '--mothball', 'Farm'])).toThrow('--chains sets its own');
    expect(() => runSimulation({ days: 1, galaxy: 'small', mothballs: [{ type: 'Mine', day: 1, world: 'Metal World' }] }))
      .toThrow('No finished Mine to mothball on a Metal World on day 1');
  });
});
