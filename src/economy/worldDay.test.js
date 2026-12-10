const { DEFAULT_DRIFT_TUNING, getDriftTuning, splitWhole, runWorldDay } = require('./worldDay');
const { REASONS } = require('./money');
const { pricingContext } = require('../pricing');
const { createTestGame } = require('../testFixtures');
const { loadInternals } = require('../internals');

/** The test universe's Farm World, owned by the player's company with one Farm (`createTestGame`). */
const HOME_WORLD_ID = 3;

/**
 * The context the `worlds` daily step gives a world.
 * @param {Object} game - Started game.
 * @param {Object} world - Stellar object.
 * @returns {Object} Day context.
 */
function dayContext(game, world) {
  return {
    money: game.getMoney(),
    galaxy: game.getGalaxy(),
    company: game.findCorporation(world.owner),
    goodsData: game.getMarket().getGoodsData(),
    buildingsData: game.getBuildingsData(),
    internals: game.getInternals()
  };
}

/**
 * Set a market's stock of a good to an exact level.
 * @param {Object} world - Stellar object with a market.
 * @param {string} goodName - Good id.
 * @param {number} units - Stock wanted.
 * @returns {void}
 */
function setStock(world, goodName, units) {
  world.adjustMarketStock(goodName, units - world.getMarketStock(goodName));
}

/**
 * Credits moved so far for a reason.
 * @param {Object} game - Game.
 * @param {string} reason - One of REASONS.
 * @returns {number} Credits.
 */
function movedFor(game, reason) {
  return game.getMoney().transferredByReason[reason] || 0;
}

describe('a world\'s day (M1.4)', () => {
  test('drift tuning: the shipped file matches the default, and bad values fall back', () => {
    expect(getDriftTuning(loadInternals())).toEqual(DEFAULT_DRIFT_TUNING);
    expect(getDriftTuning({ drift: { rate: 0 } })).toEqual(DEFAULT_DRIFT_TUNING);
    expect(getDriftTuning({ drift: { rate: 1.5 } })).toEqual(DEFAULT_DRIFT_TUNING);
    expect(getDriftTuning({ drift: { rate: 0.5 } })).toEqual({ rate: 0.5 });
  });

  test('splitWhole separates whole units from the fraction carried', () => {
    expect(splitWhole(60.4)).toEqual({ whole: 60, carry: expect.closeTo(0.4) });
    expect(splitWhole(0.9999999999)).toEqual({ whole: 1, carry: 0 });
    expect(splitWhole(0)).toEqual({ whole: 0, carry: 0 });
  });

  describe('production and upkeep', () => {
    test('the home Farm sells 60 wheat to the world and pays its upkeep; money balances', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      const company = game.getPlayer().corporation;
      const cashBefore = company.getBalance();

      const summary = runWorldDay(world, dayContext(game, world));

      expect(summary.production).toEqual([
        { buildingType: 'Farm', product: 'wheat', made: 60, sold: 60, revenue: expect.any(Number), upkeep: 35 }
      ]);
      expect(summary.revenue).toBeGreaterThan(0);
      expect(movedFor(game, REASONS.PRODUCTION_SALE)).toBe(summary.revenue);
      expect(movedFor(game, REASONS.UPKEEP)).toBe(35);
      expect(company.getBalance()).toBe(cashBefore + summary.revenue - summary.upkeep);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('a Farm set to cotton sells cotton', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      world.setBuildingProduct('Farm', 'cotton', game.getBuildingsData());

      const summary = runWorldDay(world, dayContext(game, world));

      expect(summary.production[0]).toEqual(expect.objectContaining({ product: 'cotton', made: 60, sold: 60 }));
    });

    test('fractions of a unit carry over to the next day', () => {
      const game = createTestGame({ production: { unitsPerRatePoint: 0.65, wagePerStaff: 0.05, energyUnitCost: 1 } });
      const world = game.findStellarObject(HOME_WORLD_ID);

      expect(runWorldDay(world, dayContext(game, world)).production[0].made).toBe(6);
      expect(world.getBuildingRecord('Farm').outputCarry).toBeCloseTo(0.5);
      expect(runWorldDay(world, dayContext(game, world)).production[0].made).toBe(7);
      expect(world.getBuildingRecord('Farm').outputCarry).toBeCloseTo(0);
    });

    test('upkeep goods build up and are bought a whole unit at a time', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      setStock(world, 'chemicals', 50);

      const first = runWorldDay(world, dayContext(game, world));
      expect(first.production[0].upkeep).toBe(35);
      expect(world.getBuildingRecord('Farm').upkeepCarry).toEqual({ chemicals: 0.5 });

      const chemicalsBefore = world.getMarketStock('chemicals');
      const second = runWorldDay(world, dayContext(game, world));
      expect(second.production[0].upkeep).toBeGreaterThan(35);
      expect(movedFor(game, REASONS.UPKEEP_GOODS)).toBe(second.production[0].upkeep - 35);
      expect(world.getBuildingRecord('Farm').upkeepCarry).toEqual({ chemicals: 0 });
      // One chemicals bought, then drift moved the stock again; the purchase came out of local stock.
      expect(chemicalsBefore).toBeGreaterThan(0);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('upkeep goods the market lacks are imported from the galaxy', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      world.setBuildingCarries('Farm', { upkeepCarry: { chemicals: 0.5 } });
      setStock(world, 'chemicals', 0);

      runWorldDay(world, dayContext(game, world));

      expect(movedFor(game, REASONS.UPKEEP_IMPORT)).toBeGreaterThan(0);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('a world with an empty wallet buys no output, and upkeep overdraws the company', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      const company = game.getPlayer().corporation;
      game.getMoney().transfer(world, game.getGalaxy(), world.getBalance(), REASONS.DRIFT);
      game.getMoney().transfer(company, game.getPlayer(), company.getBalance(), REASONS.OWNER_INVESTMENT);

      const summary = runWorldDay(world, dayContext(game, world));

      expect(summary.production[0]).toEqual(expect.objectContaining({ made: 60, sold: 0, revenue: 0 }));
      expect(company.getBalance()).toBe(-35);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('nothing runs on a world no company owns', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      world.setOwner('Independent');

      const summary = runWorldDay(world, dayContext(game, world));

      expect(summary.production).toEqual([]);
      expect(summary.revenue).toBe(0);
      expect(summary.upkeep).toBe(0);
      expect(Object.keys(summary.consumed).length).toBeGreaterThan(0);
    });
  });

  describe('consumption', () => {
    test('the population eats its basket from stock, and what is missing is reported', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      world.setOwner('Independent');
      setStock(world, 'wheat', 10);
      setStock(world, 'water', 1000);
      const walletBefore = world.getBalance();

      const summary = runWorldDay(world, dayContext(game, world));

      const wanted = Math.round(10 * (Math.log10(world.population.current) - 4));
      expect(summary.consumed.wheat).toBe(10);
      expect(summary.shortages.wheat).toBe(wanted - 10);
      expect(summary.consumed.water).toBeGreaterThan(0);
      expect(summary.shortages.water).toBeUndefined();
      // Eating moves no money; only drift changed the wallet.
      expect(world.getBalance()).toBe(walletBefore - summary.drift.bought + summary.drift.sold);
    });
  });

  describe('drift', () => {
    test('a short market buys part of the gap from the galaxy at base value', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      world.setOwner('Independent');
      const ctx = dayContext(game, world);
      setStock(world, 'water', 0);
      const ideal = pricingContext(world, 'water', ctx.goodsData, ctx.internals).idealStock;
      const eaten = Math.round(5 * (Math.log10(world.population.current) - 4));
      const galaxyBefore = game.getGalaxy().getBalance();

      runWorldDay(world, ctx);

      // Nothing to eat at 0 stock, so drift alone fills a quarter of the gap.
      expect(eaten).toBeGreaterThan(0);
      expect(world.getMarketStock('water')).toBe(Math.round(ideal * 0.25));
      expect(movedFor(game, REASONS.DRIFT)).toBeGreaterThan(0);
      expect(game.getGalaxy().getBalance()).toBeGreaterThan(galaxyBefore);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('a flooded market sells part of its surplus to the galaxy', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      world.setOwner('Independent');
      const ctx = dayContext(game, world);
      const ideal = pricingContext(world, 'cotton', ctx.goodsData, ctx.internals).idealStock;
      setStock(world, 'cotton', ideal + 400);
      const walletBefore = world.getBalance();

      const summary = runWorldDay(world, ctx);

      expect(world.getMarketStock('cotton')).toBe(ideal + 300);
      expect(summary.drift.sold).toBeGreaterThanOrEqual(100 * ctx.goodsData.cotton.value);
      expect(world.getBalance()).toBe(walletBefore - summary.drift.bought + summary.drift.sold);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('goods a market doesn\'t deal in stay at 0, and a wallet that can\'t pay buys nothing', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      world.setOwner('Independent');
      setStock(world, 'smallFighters', 0);
      setStock(world, 'water', 0);
      game.getMoney().transfer(world, game.getGalaxy(), world.getBalance(), REASONS.DRIFT);

      runWorldDay(world, dayContext(game, world));

      expect(world.getMarketStock('smallFighters')).toBe(0);
      expect(world.getMarketStock('water')).toBe(0);
    });
  });

  test('a world without a market neither eats nor drifts', () => {
    const game = createTestGame();
    const world = game.findStellarObject(HOME_WORLD_ID);
    world.setOwner('Independent');
    const marketState = world.marketState;
    world.marketState = null;

    const summary = runWorldDay(world, dayContext(game, world));

    expect(summary).toEqual(expect.objectContaining({ consumed: {}, shortages: {}, drift: { bought: 0, sold: 0 } }));
    world.marketState = marketState;
  });
});
