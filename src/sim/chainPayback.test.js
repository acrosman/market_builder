// Long runs, one to a file so Jest can run them side by side. The rest of the matrix's tests are in chains.test.js.
const { runChains } = require('./chains');

describe('chain payback over 180 days (M2.7)', () => {
  test('M2 exit check: over 180 days a chain on one world pays back in 60 days, and selling raw never does', () => {
    // The small galaxy: income depends on the home world, and a full galaxy takes far longer under Jest.
    const { ok, rows: [raw, bread] } = runChains({ days: 180, galaxy: 'small' }, ['wheat', 'bread']);
    expect(ok).toBe(true); // money conserved, balances and stock valid, every day of every run
    expect(raw.paybackDays).toBeNull();
    expect(bread.dailyGain).toBeGreaterThan(raw.dailyGain + 100);
    expect(bread.paybackDays).toBeLessThanOrEqual(60);
  });
});
