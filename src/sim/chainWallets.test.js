// Long runs, one to a file so Jest can run them side by side. The rest of the matrix's tests are in chains.test.js.
const harness = require('./harness');
const { CHAIN_CASH, chainBuilds, selectChains } = require('./chains');

describe('world wallets over 180 days (M2.7)', () => {
  test('M2 exit check: with a chain running, a full galaxy\'s wallets end within 10% of the start (D-130)', () => {
    const { parts, world } = selectChains(['bread'])[0];
    const { ok, summary } = harness.runSimulation({ days: 180, overrides: { 'start.companyCash': CHAIN_CASH },
      builds: chainBuilds(parts, world) });
    expect(ok).toBe(true);
    const { start, end } = summary.money.worlds;
    expect(Math.abs(end - start) / start).toBeLessThanOrEqual(0.1);
  }, 60000);
});
