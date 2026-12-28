const { buyPrice, meanBuyPrice, extendRange, mean, createTracker, LATE_WINDOW_DAYS } = require('./metrics');
const { createScenario } = require('./scenario');

describe('harness metrics (M1.6)', () => {
  test('extendRange keeps the first, last, lowest and highest values, and skips missing ones', () => {
    let range = extendRange(null, null);
    expect(range).toBeNull();
    range = extendRange(range, 5);
    range = extendRange(range, 9);
    range = extendRange(range, undefined);
    range = extendRange(range, 3);
    expect(range).toEqual({ start: 5, end: 3, min: 3, max: 9 });
  });

  test('mean rounds to a tenth and is 0 for nothing', () => {
    expect(mean([1, 2, 2])).toBe(1.7);
    expect(mean([])).toBe(0);
  });

  test('prices come from quote(), and are null where a world has no market for the good', () => {
    const { game, homeWorld } = createScenario({ galaxy: 'small' });
    expect(buyPrice(homeWorld, 'wheat', game)).toBeGreaterThan(0);
    expect(buyPrice(homeWorld, 'no-such-good', game)).toBeNull();
    expect(buyPrice({ marketState: null }, 'wheat', game)).toBeNull();
    expect(meanBuyPrice('wheat', game)).toBeGreaterThan(0);
    expect(meanBuyPrice('no-such-good', game)).toBeNull();
  });

  test('a tracked run reports each building with its copy number, cost and payback', () => {
    const scenario = createScenario({ galaxy: 'small', builds: [{ type: 'Farm', product: 'cotton' }] });
    const tracker = createTracker(scenario);
    const days = 12;
    for (let day = 0; day < days; day++) {
      tracker.recordDay(scenario.game.advanceTicks(10, 'wait').days[0]);
    }
    const summary = tracker.summarize();

    expect(summary.days).toBe(days);
    const [first, second] = summary.buildings;
    expect(first).toEqual(expect.objectContaining({ type: 'Farm', copy: 1, products: ['wheat'], granted: true,
      daysRun: days }));
    expect(second).toEqual(expect.objectContaining({ type: 'Farm', copy: 2, products: ['cotton'], granted: false }));
    expect(second.daysRun).toBeGreaterThan(0);
    for (const row of summary.buildings) {
      expect(row.net).toBe(row.revenue - row.upkeep);
      expect(row.paybackDays).toBe(Math.round(row.cost / row.dailyNet));
    }
    expect(LATE_WINDOW_DAYS).toBeGreaterThan(0);
  });

  test('a building counts the days its market ended full at the stock cap (D-79)', () => {
    const scenario = createScenario({ galaxy: 'small' });
    const { game, homeWorld } = scenario;
    const { pricingContext } = require('../pricing');
    const ctx = pricingContext(homeWorld, 'wheat', game.getMarket().getGoodsData(), game.getInternals());
    // Fill the home market to the cap: the Farm can sell nothing, and drift never takes wheat away (D-78).
    homeWorld.adjustMarketStock('wheat', (3 * ctx.idealStock) - homeWorld.getMarketStock('wheat'));
    const tracker = createTracker(scenario);
    for (let day = 0; day < 3; day++) {
      tracker.recordDay(game.advanceTicks(10, 'wait').days[0]);
    }

    const [farm] = tracker.summarize().buildings;
    expect(farm).toEqual(expect.objectContaining({ fullDays: 3, revenue: 0, sellThrough: 0 }));
    expect(farm.paybackDays).toBeNull();
  });

  test('a tracked run reports income per owned world, prices, money by holder and the money supply', () => {
    const scenario = createScenario({ galaxy: 'small' });
    const walletAtStart = scenario.homeWorld.getBalance();
    const tracker = createTracker(scenario);
    for (let day = 0; day < 5; day++) {
      tracker.recordDay(scenario.game.advanceTicks(10, 'wait').days[0]);
    }
    const summary = tracker.summarize();

    const [home] = summary.worlds;
    expect(summary.worlds).toHaveLength(1);
    expect(home).toEqual(expect.objectContaining({ worldId: scenario.homeWorld.id, net: home.revenue - home.upkeep }));
    expect(home.walletRange.start).toBe(walletAtStart);
    expect(home.growth).toBe(summary.supply.growth);
    expect(Object.keys(summary.prices)).toEqual(expect.arrayContaining(['bread', 'clothing', 'wheat']));
    expect(summary.prices.wheat.home.start).toBeGreaterThan(0);
    expect(Object.keys(summary.money)).toEqual(['player', 'npcs', 'companies', 'worlds', 'bank', 'galaxy', 'escrow']);
    expect(summary.supply.endowedAtEnd - summary.supply.endowedAtStart).toBe(summary.supply.growth);
  });

  test('a building with no net never pays back, and a world first seen in a report is added', () => {
    const scenario = createScenario({ galaxy: 'small' });
    scenario.buildings = [];
    const tracker = createTracker(scenario);
    const terra = scenario.game.findStellarObject(1);
    tracker.recordDay({
      worlds: [{ worldId: terra.id, worldName: terra.name, owner: 'Someone', revenue: 0, upkeep: 30,
        production: [{ buildingId: 1, buildingType: 'Farm', product: null, capacity: 0, made: 0, revenue: 0,
          upkeep: 30 }] }]
    });
    const summary = tracker.summarize();
    expect(summary.buildings[0]).toEqual(expect.objectContaining({ cost: null, paybackDays: null, sellThrough: null,
      products: [] }));
    expect(summary.worlds.find((row) => row.worldId === terra.id)).toEqual(expect.objectContaining({ owner: 'Someone',
      net: -30 }));
  });
});
