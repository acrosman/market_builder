const { runSimulation } = require('./harness');
const { createScenario } = require('./scenario');
const { createBuyer, createRepayer } = require('./purchase');
const { REASONS } = require('../economy/money');
const { formatReport } = require('./report');
const { parseCommandLine } = require('./cli');

describe('buying a world during a run (M3.1)', () => {
  test('the company buys on the first day it can pay for the world and its builds, by the game\'s rules', () => {
    const result = runSimulation({
      days: 5, galaxy: 'default', buy: 'Earth-like', overrides: { 'start.companyCash': 60000 },
      builds: [{ type: 'Mine', product: 'silica', world: 'Earth-like' }]
    });
    expect(result.failures).toEqual([]);
    const { purchase, worlds, buildings } = result.summary;
    expect(purchase).toMatchObject({ day: 1, worldName: expect.any(String) });
    expect(purchase.price).toBeGreaterThan(40000);
    expect(worlds.map(({ worldName }) => worldName)).toContain(purchase.worldName);
    expect(buildings.find(({ type }) => type === 'Mine').cost).toBe(purchase.buildCost);
    expect(formatReport(result)).toContain(`World bought (M3.1): ${purchase.worldName} on day 1`);
  });

  test('borrows what it lacks, against the world too', () => {
    const scenario = createScenario({ galaxy: 'default', buy: 'Earth-like', overrides: { 'start.companyCash': 25000 } });
    const buyer = createBuyer(scenario, 'Earth-like');
    buyer.beforeDay(1);
    expect(buyer.getPurchase().borrowed).toBe(scenario.company.getOutstandingDebt());
    expect(buyer.getPurchase().borrowed).toBeGreaterThan(20000);
    expect(scenario.game.auditMoney().balanced).toBe(true);
  });

  test('repays from cash beyond twice the Factories\' reserve, only when told to (M3.4)', () => {
    const run = { days: 1, galaxy: 'small', borrow: 5000 };
    expect(runSimulation(run).summary.credit[0].debt).toBe(5000);
    const repaid = runSimulation({ ...run, repay: true });
    expect(repaid.ok).toBe(true);
    expect(repaid.summary.credit).toEqual([]); // only companies that owe are listed
    expect(formatReport(repaid)).toContain('repays from spare cash');
    expect(parseCommandLine(['--repay']).options.repay).toBe(true);
    expect(() => parseCommandLine(['--chains', '--repay'])).toThrow('--repay');

    const { game, company } = createScenario({ galaxy: 'small', borrow: 5000 });
    game.getMoney().transfer(company, game.getGalaxy(), company.getBalance() - 2300, REASONS.UPKEEP);
    createRepayer({ game, company }, true).beforeDay();
    expect([company.getBalance(), company.getOutstandingDebt()]).toEqual([2000, 4700]);
  });

  test('bought with a loan before the company earns anything, it costs the company both worlds (M3.4)', () => {
    const { ok, summary } = runSimulation({ days: 70, buy: 'Farm World', repay: true });
    expect(ok).toBe(true);
    expect(summary.purchase.day).toBe(1);
    expect(summary.solvency.filter(({ type }) => type === 'world_seized')).toHaveLength(2);
  }, 60000);

  test('buys nothing it can\'t afford, and says so', () => {
    const result = runSimulation({ days: 3, galaxy: 'default', buy: 'Earth-like', overrides: { 'start.companyCash': 0 },
      builds: [{ type: 'Factory', product: 'bread', world: 'Earth-like' }] });
    expect(result.ok).toBe(true);
    expect(result.summary.purchase).toBeNull();
    expect(formatReport(result)).toContain('none, the company could never pay for it');
  });

  test('passes over the neutral starting system (D-165)', () => {
    expect(() => runSimulation({ days: 1, galaxy: 'small', buy: 'Earth-like' })).toThrow('No Earth-like for sale');
    expect(() => createScenario({ galaxy: 'small', worlds: ['Earth-like'] })).toThrow('No unowned Earth-like');
  });

  test('refuses a class that is missing or also granted, and reads --buy', () => {
    expect(() => runSimulation({ days: 1, galaxy: 'small', buy: 'Metal World' })).toThrow('No Metal World for sale');
    expect(() => createScenario({ galaxy: 'default', worlds: ['Earth-like'], buy: 'Earth-like' })).toThrow('both granted and bought');
    expect(parseCommandLine(['--buy', 'Farm World']).options.buy).toBe('Farm World');
    expect(() => parseCommandLine(['--chains', '--buy', 'Farm World'])).toThrow('--buy');
  });
});
