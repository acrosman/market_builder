const { DEFAULT_DRIFT_TUNING, getDriftTuning, splitWhole, runWorldDay } = require('./worldDay');
const { REASONS } = require('./money');
const { pricingContext, quote } = require('../pricing');
const { createTestGame } = require('../testFixtures');
const { loadInternals } = require('../internals');
const { grantBuilding } = require('../construction');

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
 * The day context with only one good, so drift trades that good alone and its credits can be checked exactly.
 * @param {Object} game - Started game.
 * @param {Object} world - Stellar object.
 * @param {string} goodName - Good id.
 * @returns {Object} Day context.
 */
function singleGoodContext(game, world, goodName) {
  const ctx = dayContext(game, world);
  return { ...ctx, goodsData: { [goodName]: ctx.goodsData[goodName] } };
}

/**
 * One unit's quoted price at a given stock level, leaving the stock as it was.
 * @param {Object} world - Stellar object with a market.
 * @param {string} goodName - Good id.
 * @param {number} stock - Stock to price at.
 * @param {'buy'|'sell'} side - Trader's side.
 * @param {Object} ctx - Day context.
 * @returns {number} Whole credits.
 */
function unitQuoteAt(world, goodName, stock, side, ctx) {
  const before = world.getMarketStock(goodName);
  setStock(world, goodName, stock);
  const { unitPrice } = quote(world, goodName, 1, side, ctx.goodsData, ctx.internals);
  setStock(world, goodName, before);
  return unitPrice;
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
        { buildingId: 1, buildingType: 'Farm', product: 'wheat', capacity: 60, made: 60, stocked: 0,
          revenue: expect.any(Number), upkeep: 35, full: false }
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
      world.buildings.setProduct(1, 'cotton');

      const summary = runWorldDay(world, dayContext(game, world));

      expect(summary.production[0]).toEqual(expect.objectContaining({ product: 'cotton', capacity: 60, made: 60 }));
    });

    test('two Farms on one world each grow their own crop and keep their own carries (D-60)', () => {
      const game = createTestGame({ production: { unitsPerRatePoint: 0.65, wagePerStaff: 0.05, energyUnitCost: 1 } });
      const world = game.findStellarObject(HOME_WORLD_ID);
      grantBuilding(world, 'Farm', game.getBuildingsData());
      world.buildings.setProduct(2, 'cotton');
      world.buildings.setCarries(2, { outputCarry: 0.25 });

      const summary = runWorldDay(world, dayContext(game, world));

      expect(summary.production.map(({ buildingId, product, made, upkeep }) => ({ buildingId, product, made, upkeep })))
        .toEqual([
          { buildingId: 1, product: 'wheat', made: 6, upkeep: expect.any(Number) },
          { buildingId: 2, product: 'cotton', made: 6, upkeep: expect.any(Number) }
        ]);
      expect(summary.production.every(result => result.revenue > 0 && result.upkeep >= 35)).toBe(true);
      expect(world.buildings.get(1).outputCarry).toBeCloseTo(0.5);
      expect(world.buildings.get(2).outputCarry).toBeCloseTo(0.75);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('fractions of a unit carry over to the next day', () => {
      const game = createTestGame({ production: { unitsPerRatePoint: 0.65, wagePerStaff: 0.05, energyUnitCost: 1 } });
      const world = game.findStellarObject(HOME_WORLD_ID);

      expect(runWorldDay(world, dayContext(game, world)).production[0].made).toBe(6);
      expect(world.buildings.get(1).outputCarry).toBeCloseTo(0.5);
      expect(runWorldDay(world, dayContext(game, world)).production[0].made).toBe(7);
      expect(world.buildings.get(1).outputCarry).toBeCloseTo(0);
    });

    test('a day that makes less than one whole unit still uses its upkeep goods in full (D-55)', () => {
      const game = createTestGame({ production: { unitsPerRatePoint: 0.05, wagePerStaff: 0.05, energyUnitCost: 1 } });
      const world = game.findStellarObject(HOME_WORLD_ID);

      const summary = runWorldDay(world, dayContext(game, world));

      expect(summary.production[0]).toEqual(expect.objectContaining({ capacity: 0, made: 0 }));
      expect(world.buildings.get(1).outputCarry).toBeCloseTo(0.5);
      expect(world.buildings.get(1).upkeepCarry).toEqual({ chemicals: 0.5 });
    });

    test('a building makes only what the wallet buys, and uses upkeep goods for that share (D-55)', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      game.getMoney().transfer(world, game.getGalaxy(), world.getBalance() - 30, REASONS.DRIFT);

      const summary = runWorldDay(world, dayContext(game, world));
      const farm = summary.production[0];

      expect(farm.capacity).toBe(60);
      expect(farm.made).toBeGreaterThan(0);
      expect(farm.made).toBeLessThan(60);
      expect(farm.revenue).toBeLessThanOrEqual(30);
      expect(world.buildings.get(1).upkeepCarry.chemicals).toBeCloseTo(0.5 * (farm.made / 60));
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('an owned world without a market produces into company stock, up to storage (M2.2)', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      const company = game.findCorporation(world.owner);
      const marketState = world.marketState;
      world.marketState = null;

      const summary = runWorldDay(world, dayContext(game, world));

      expect(summary.production[0]).toEqual(expect.objectContaining({ capacity: 60, made: 60, stocked: 60, revenue: 0 }));
      expect(company.getStock(world.id, 'wheat')).toBe(60);
      expect(summary.consumed).toEqual({});
      expect(game.auditMoney().balanced).toBe(true);
      world.marketState = marketState;
    });

    test('a world without a market and no room left makes nothing', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      const company = game.findCorporation(world.owner);
      company.addStock(world.id, 'cotton', 300);
      const marketState = world.marketState;
      world.marketState = null;

      const summary = runWorldDay(world, dayContext(game, world));

      expect(summary.production[0]).toEqual(expect.objectContaining({ capacity: 60, made: 0, stocked: 0 }));
      expect(company.getStock(world.id, 'wheat')).toBe(0);
      world.marketState = marketState;
    });

    test('upkeep goods build up and are bought a whole unit at a time', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      setStock(world, 'chemicals', 50);

      const first = runWorldDay(world, dayContext(game, world));
      expect(first.production[0].upkeep).toBe(35);
      expect(world.buildings.get(1).upkeepCarry).toEqual({ chemicals: 0.5 });

      const chemicalsBefore = world.getMarketStock('chemicals');
      const second = runWorldDay(world, dayContext(game, world));
      expect(second.production[0].upkeep).toBeGreaterThan(35);
      expect(movedFor(game, REASONS.UPKEEP_GOODS)).toBe(second.production[0].upkeep - 35);
      expect(world.buildings.get(1).upkeepCarry).toEqual({ chemicals: 0 });
      // One chemicals bought, then drift moved the stock again; the purchase came out of local stock.
      expect(chemicalsBefore).toBeGreaterThan(0);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('upkeep goods the market lacks are imported from the galaxy', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      world.buildings.setCarries(1, { upkeepCarry: { chemicals: 0.5 } });
      setStock(world, 'chemicals', 0);

      runWorldDay(world, dayContext(game, world));

      expect(movedFor(game, REASONS.UPKEEP_IMPORT)).toBeGreaterThan(0);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('a world with an empty wallet buys no output, so none is made, and upkeep overdraws the company', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      const company = game.getPlayer().corporation;
      game.getMoney().transfer(world, game.getGalaxy(), world.getBalance(), REASONS.DRIFT);
      game.getMoney().transfer(company, game.getPlayer(), company.getBalance(), REASONS.OWNER_INVESTMENT);

      const summary = runWorldDay(world, dayContext(game, world));

      expect(summary.production[0]).toEqual(expect.objectContaining({ capacity: 60, made: 0, revenue: 0 }));
      expect(world.buildings.get(1).upkeepCarry).toEqual({ chemicals: 0 });
      expect(company.getBalance()).toBe(-35);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('a building on a full market makes only what fits under the stock cap (D-79)', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      const ctx = dayContext(game, world);
      const ideal = pricingContext(world, 'wheat', ctx.goodsData, ctx.internals).idealStock;
      setStock(world, 'wheat', (3 * ideal) - 25);

      const summary = runWorldDay(world, ctx);

      expect(summary.production[0]).toEqual(expect.objectContaining({ capacity: 60, made: 25, full: true }));
      expect(world.getMarketStock('wheat')).toBe(3 * ideal);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('a building on a market at its cap makes nothing and still pays wages and energy (D-79)', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      const company = game.getPlayer().corporation;
      const ctx = dayContext(game, world);
      const ideal = pricingContext(world, 'wheat', ctx.goodsData, ctx.internals).idealStock;
      setStock(world, 'wheat', 3 * ideal);
      const cashBefore = company.getBalance();

      const summary = runWorldDay(world, ctx);

      expect(summary.production[0]).toEqual(expect.objectContaining({ capacity: 60, made: 0, revenue: 0, upkeep: 35,
        full: true }));
      expect(company.getBalance()).toBe(cashBefore - 35);
      // Nothing takes the surplus away (D-78), so the market stays full.
      expect(world.getMarketStock('wheat')).toBe(3 * ideal);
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

  describe('company stock (M2.2)', () => {
    test('a held good goes into stock and nothing is sold; money balances (D-95)', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      const company = game.findCorporation(world.owner);
      company.setHeld(world.id, 'wheat', true);
      const cashBefore = company.getBalance();

      const summary = runWorldDay(world, dayContext(game, world));

      expect(summary.production[0]).toEqual(expect.objectContaining({ made: 60, stocked: 60, revenue: 0, upkeep: 35 }));
      expect(company.getStock(world.id, 'wheat')).toBe(60);
      expect(summary.stockSold).toEqual({});
      expect(company.getBalance()).toBe(cashBefore - 35);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('a held good past storage sells the rest to the market (D-97: a Farm stores 300)', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      const company = game.findCorporation(world.owner);
      company.setHeld(world.id, 'wheat', true);
      company.addStock(world.id, 'wheat', 280);

      const summary = runWorldDay(world, dayContext(game, world));

      expect(summary.production[0]).toEqual(expect.objectContaining({ made: 60, stocked: 20 }));
      expect(summary.production[0].revenue).toBeGreaterThan(0);
      expect(company.getStock(world.id, 'wheat')).toBe(300);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('a Warehouse adds 2000 units of storage (D-97)', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      const company = game.findCorporation(world.owner);
      grantBuilding(world, 'Warehouse', game.getBuildingsData());
      company.setHeld(world.id, 'wheat', true);
      company.addStock(world.id, 'wheat', 2280);

      const summary = runWorldDay(world, dayContext(game, world));

      expect(summary.production.find(entry => entry.buildingType === 'Farm').stocked).toBe(20);
      expect(company.getStock(world.id, 'wheat')).toBe(2300);
    });

    test('upkeep goods come from own stock first, with no money for them (D-61)', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      const company = game.findCorporation(world.owner);
      company.addStock(world.id, 'chemicals', 5);
      company.setHeld(world.id, 'chemicals', true);
      world.buildings.setCarries(1, { upkeepCarry: { chemicals: 0.5 } });
      const marketChemicals = world.getMarketStock('chemicals');

      const summary = runWorldDay(world, dayContext(game, world));

      expect(company.getStock(world.id, 'chemicals')).toBe(4);
      expect(summary.production[0].upkeep).toBe(35);
      expect(world.getMarketStock('chemicals')).toBeGreaterThanOrEqual(marketChemicals);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('stock of a good not held sells to the market at the end of the day', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      const company = game.findCorporation(world.owner);
      setStock(world, 'cotton', 0);
      company.addStock(world.id, 'cotton', 40);
      const cashBefore = company.getBalance();

      const summary = runWorldDay(world, dayContext(game, world));

      expect(summary.stockSold).toEqual({ cotton: 40 });
      expect(company.getStock(world.id, 'cotton')).toBe(0);
      expect(company.getBalance()).toBe(cashBefore + summary.revenue - summary.upkeep);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('stock a full market won\'t buy stays for tomorrow (D-79)', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      const company = game.findCorporation(world.owner);
      const ctx = dayContext(game, world);
      const ideal = pricingContext(world, 'cotton', ctx.goodsData, ctx.internals).idealStock;
      setStock(world, 'cotton', 3 * ideal);
      company.addStock(world.id, 'cotton', 10);

      const summary = runWorldDay(world, ctx);

      expect(summary.stockSold).toEqual({});
      expect(company.getStock(world.id, 'cotton')).toBe(10);
    });

    test('held stock over capacity sells down to capacity; goods not held go first', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      const company = game.findCorporation(world.owner);
      setStock(world, 'cotton', 0);
      setStock(world, 'wood', 0);
      company.setHeld(world.id, 'wood', true);
      company.setHeld(world.id, 'wheat', true);
      company.addStock(world.id, 'wood', 320);
      company.addStock(world.id, 'cotton', 10);

      const summary = runWorldDay(world, dayContext(game, world));

      expect(summary.production[0].stocked).toBe(0);
      expect(summary.stockSold).toEqual({ cotton: 10, wood: 20 });
      expect(company.getStockTotal(world.id)).toBe(300);
      expect(game.auditMoney().balanced).toBe(true);
    });
  });

  describe('consumption', () => {
    test('the population consumes its basket from stock, and what is missing is reported (D-77)', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      world.setOwner('Independent');
      setStock(world, 'bread', 5);
      setStock(world, 'clothing', 1000);
      const walletBefore = world.getBalance();

      const summary = runWorldDay(world, dayContext(game, world));

      const wanted = Math.round(2 * (Math.log10(world.population.current) - 4));
      expect(summary.consumed.bread).toBe(5);
      expect(summary.shortages.bread).toBe(wanted - 5);
      expect(summary.consumed.clothing).toBeGreaterThan(0);
      expect(summary.shortages.clothing).toBeUndefined();
      // Raw goods are not consumed (D-59).
      expect(summary.consumed.wheat).toBeUndefined();
      // Consumption moves no money; only drift changed the wallet.
      expect(world.getBalance()).toBe(walletBefore - summary.drift.bought);
    });
  });

  describe('drift', () => {
    test('a short market buys part of the gap from the galaxy at its own sell prices (D-56)', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      world.setOwner('Independent');
      const ctx = singleGoodContext(game, world, 'water');
      setStock(world, 'water', 0);
      const ideal = pricingContext(world, 'water', ctx.goodsData, ctx.internals).idealStock;
      const filled = Math.round(ideal * 0.25);
      const galaxyBefore = game.getGalaxy().getBalance();
      const walletBefore = world.getBalance();

      const summary = runWorldDay(world, ctx);

      // Water isn't consumed (D-59), so drift alone fills a quarter of the gap.
      expect(world.getMarketStock('water')).toBe(filled);
      expect(summary.drift).toEqual({ bought: expect.any(Number) });
      expect(game.getGalaxy().getBalance()).toBe(galaxyBefore + summary.drift.bought);
      expect(world.getBalance()).toBe(walletBefore - summary.drift.bought);
      // Priced along the market's sell curve, from empty up to the stock reached.
      expect(summary.drift.bought).toBeLessThanOrEqual(filled * unitQuoteAt(world, 'water', 0, 'sell', ctx));
      expect(summary.drift.bought).toBeGreaterThanOrEqual(filled * unitQuoteAt(world, 'water', filled, 'sell', ctx));
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('a thin wallet pays less for what drift brings in', () => {
      const runShortWater = (walletShare) => {
        const game = createTestGame();
        const world = game.findStellarObject(HOME_WORLD_ID);
        world.setOwner('Independent');
        const removed = world.getBalance() - Math.round(world.getBalance() * walletShare);
        if (removed > 0) {
          game.getMoney().transfer(world, game.getGalaxy(), removed, REASONS.DRIFT);
        }
        setStock(world, 'water', 0);
        return runWorldDay(world, singleGoodContext(game, world, 'water')).drift.bought;
      };

      expect(runShortWater(0.25)).toBeLessThan(runShortWater(1));
    });

    test('a flooded market keeps its surplus: drift never takes goods away (D-78)', () => {
      const game = createTestGame();
      const world = game.findStellarObject(HOME_WORLD_ID);
      world.setOwner('Independent');
      const ctx = singleGoodContext(game, world, 'cotton');
      const ideal = pricingContext(world, 'cotton', ctx.goodsData, ctx.internals).idealStock;
      setStock(world, 'cotton', ideal + 400);
      const walletBefore = world.getBalance();
      const galaxyBefore = game.getGalaxy().getBalance();

      const summary = runWorldDay(world, ctx);

      expect(world.getMarketStock('cotton')).toBe(ideal + 400);
      expect(summary.drift).toEqual({ bought: 0 });
      expect(world.getBalance()).toBe(walletBefore);
      expect(game.getGalaxy().getBalance()).toBe(galaxyBefore);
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

  test('a world without a market neither consumes nor drifts', () => {
    const game = createTestGame();
    const world = game.findStellarObject(HOME_WORLD_ID);
    world.setOwner('Independent');
    const marketState = world.marketState;
    world.marketState = null;

    const summary = runWorldDay(world, dayContext(game, world));

    expect(summary).toEqual(expect.objectContaining({ consumed: {}, shortages: {}, drift: { bought: 0 } }));
    world.marketState = marketState;
  });
});
