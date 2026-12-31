const harness = require('./harness');
const { formatChains } = require('./report');
const { CHAINS, CHAIN_CASH, chainBuilds, selectChains, compareChain, runChains } = require('./chains');
const { loadContent } = require('../contentCache');

/**
 * A run's result with only what the matrix reads.
 * @param {Object} [options={}] - What differs.
 * @param {number} [options.dailyNet=0] - The company's net a day, over the run and late.
 * @param {number} [options.cost] - Cost of a building the run added, or none.
 * @param {boolean} [options.ok=true] - Whether its checks passed.
 * @returns {Object} A `runSimulation()` result stand-in.
 */
function runResult({ dailyNet = 0, cost, ok = true } = {}) {
  const buildings = [{ granted: true, cost: 1195, lateDailyNet: dailyNet }];
  if (cost) buildings.push({ granted: false, cost, lateDailyNet: null });
  return { ok, summary: { buildings, worlds: [{ dailyNet }], money: { worlds: { start: 1000, end: 950 } } } };
}

describe('chain matrix (M2.7)', () => {
  test('every entry names buildings and products that exist, once each', () => {
    const buildings = loadContent('buildings');
    const recipes = loadContent('recipes');
    expect(new Set(CHAINS.map(({ name }) => name)).size).toBe(CHAINS.length);
    for (const { type, product } of CHAINS.flatMap(({ parts, world }) => chainBuilds(parts, world))) {
      expect(buildings[type]).toBeDefined();
      if (type === 'Factory') {
        expect(recipes[product]).toBeDefined();
      } else if (product) {
        expect(buildings[type].products).toContain(product);
      }
    }
  });

  test('chains are picked by name, in matrix order', () => {
    expect(selectChains().length).toBe(CHAINS.length);
    expect(selectChains(['clothing', 'bread']).map(({ name }) => name)).toEqual(['bread', 'clothing']);
    expect(() => selectChains(['bread', 'soup'])).toThrow('Unknown chain soup');
  });

  test('a row reads the gain over the same game with nothing built', () => {
    const chain = { name: 'x', kind: 'whole', world: null };
    expect(compareChain(chain, runResult({ dailyNet: 71.7, cost: 5000 }), runResult({ dailyNet: -28.3 }))).toEqual({
      name: 'x', kind: 'whole', world: null, ok: true, cost: 5000, dailyGain: 100, lateDailyGain: 100,
      paybackDays: 50, worldsChange: -0.05
    });
    const losing = compareChain(chain, runResult({ dailyNet: -40, cost: 5000, ok: false }), runResult());
    expect(losing).toEqual(expect.objectContaining({ ok: false, paybackDays: null, dailyGain: -40 }));
  });

  test('runs one baseline per world class, with enough cash unless overridden, and reports it', () => {
    const spy = jest.spyOn(harness, 'runSimulation')
      .mockImplementation(({ builds }) => runResult(builds ? { dailyNet: 50, cost: 2000, ok: false } : {}));
    try {
      const result = runChains({ days: 5, overrides: { 'drift.rate': 0.1 } }, ['bread', 'clothing', 'earth-bread']);
      expect(spy).toHaveBeenCalledTimes(5);
      expect(spy.mock.calls[0][0]).toEqual({ days: 5, seed: 1, galaxy: 'default', worlds: [],
        overrides: { 'start.companyCash': CHAIN_CASH, 'drift.rate': 0.1 } });
      expect(result.rows.map(({ paybackDays }) => paybackDays)).toEqual([40, 40, 40]);
      expect(result.ok).toBe(false);
      const text = formatChains(result);
      expect(text).toContain('Checks: FAILED');
      expect(text).toMatch(/bread +whole +home +2,000 +50 +50 +40d +-5\.0% +FAILED/);
      runChains({ overrides: { 'start.companyCash': 1 } }, ['bread']);
      expect(spy.mock.lastCall[0].overrides).toEqual({ 'start.companyCash': 1 });
    } finally {
      spy.mockRestore();
    }
  });
});
