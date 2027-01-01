/**
 * Construction rules (src/construction.js, D-73): support, the type and world limits (D-65, D-71), the build
 * menu's options (D-72), starting buildings, and building and paying for one. Moved here from
 * stellarObject.test.js in M1.5; the player's actions at a world are in construction.test.js.
 */
const { StellarObject } = require('./stellarObject');
const { loadContent } = require('./contentCache');
const { loadGoods } = require('./goods');
const { quotePurchase, pricingContext, unitPrice } = require('./pricing');
const { Money } = require('./economy/money');
const { Reserve } = require('./economy/reserve');
const { Corporation } = require('./corporation');
const { Trader } = require('./trader');
const { createConstructionPayment } = require('./economy/companyFinance');
const { giveCredits } = require('./testFixtures');
const {
  supportsBuilding,
  buildRefusal,
  constructBuilding,
  grantBuilding,
  getBuildOptions,
  setBuildingProduct
} = require('./construction');

const goodsData = loadGoods('data/default/en-us');
const realBuildings = loadContent('buildings', 'data/default/en-us');
const pricing = { goodsData, internals: {} };

describe('construction rules', () => {
  let typeDetails;
  let buildingsData;

  beforeEach(() => {
    typeDetails = {
      market: true,
      buildings: true,
      shipyard: true,
      shields: true,
      cannons: true,
      fighters: true,
      resistance: false,
      classes: {
        'Earth-like': {
          description: 'Test planet description',
          populationLimit: 8000000000,
          initialPopulationPercent: [30, 40],
          reproductionRate: 5,
          buildingCredits: 0,
          productivityModifiers: { metal: 5, food: 7, chemicals: 6, energy: 8 }
        }
      }
    };

    buildingsData = {
      'Shield Generator': { buildCost: { ticks: 10, credits: 1000 }, isShieldGenerator: true, shieldsMaxCharge: 1000 },
      Cannon: { buildCost: { ticks: 8, credits: 800 }, isCannon: true, cannonBurstOutput: [50, 100] },
      Mine: { label: 'Mine', buildCost: { ticks: 10, credits: 500, goods: { refinedMetal: 10 } }, mining: 5 },
      Bank: { buildable: false, buildCost: { ticks: 15, credits: 5000 }, bankLoans: 6 },
      Warehouse: { buildCost: { ticks: 5, credits: 500 }, storage: 10000, maxPerWorld: 3 }
    };
  });

  /**
   * An Earth-like planet (building limit 32) built from the test type details.
   * @param {string} [name='Test Planet'] - Its name.
   * @returns {StellarObject} World.
   */
  function createWorld(name = 'Test Planet') {
    return new StellarObject(1, 'Planet', 'Earth-like', 5, typeDetails, name);
  }

  /**
   * A planet that makes metal well and holds refined metal, ready to build a Mine.
   * @param {Object} [options={}] - Overrides.
   * @param {number} [options.stock=200] - Refined metal in the market.
   * @param {number} [options.metal=8] - Metal productivity rating.
   * @returns {StellarObject} World.
   */
  function createBuildSite({ stock = 200, metal = 8 } = {}) {
    const obj = createWorld();
    obj.productivityModifiers = { metal, food: 0, chemicals: 0, energy: 0 };
    obj.marketState = { inventory: { refinedMetal: stock } };
    return obj;
  }

  /**
   * What the Mine's goods cost at a world right now, priced the way construction prices them.
   * @param {StellarObject} obj - World.
   * @returns {number} Credits.
   */
  function mineGoodsCost(obj) {
    return quotePurchase(obj, { refinedMetal: 10 }, goodsData).total;
  }

  /**
   * A payment from a company with this much cash (and optionally a player to top it up), through one Money.
   * @param {number} companyCash - Company's cash.
   * @param {Object} [options={}] - Options.
   * @param {number} [options.playerCredits=0] - Player's credits.
   * @param {Function} [options.getMessage] - Message resolver.
   * @returns {{money: Money, company: Corporation, player: Trader, galaxy: Reserve, payment: Object}} Parts.
   */
  function createFundedPayment(companyCash, { playerCredits = 0, getMessage } = {}) {
    const money = new Money();
    const company = new Corporation('Builder Co', '', true);
    const player = new Trader('captain', 5, 'Shuttle', 0);
    const galaxy = new Reserve('galaxy');
    if (companyCash > 0) giveCredits(company, companyCash, money);
    if (playerCredits > 0) giveCredits(player, playerCredits, money);
    const payment = createConstructionPayment({ money, company, player, galaxy, getMessage });
    return { money, company, player, galaxy, payment };
  }

  describe('supportsBuilding and buildRefusal', () => {
    test('a world supports buildable types it has the capability for', () => {
      const world = createWorld();
      expect(supportsBuilding(world, buildingsData.Mine)).toBe(true);
      expect(supportsBuilding(world, buildingsData.Bank)).toBe(false);
      expect(supportsBuilding(world, undefined)).toBe(false);

      typeDetails.shields = false;
      typeDetails.cannons = false;
      const bare = createWorld();
      expect(supportsBuilding(bare, buildingsData['Shield Generator'])).toBe(false);
      expect(supportsBuilding(bare, buildingsData.Cannon)).toBe(false);

      typeDetails.buildings = false;
      expect(supportsBuilding(createWorld(), buildingsData.Mine)).toBe(false);
    });

    test('a type without maxPerWorld allows one, built or queued (D-71)', () => {
      const world = createWorld();
      expect(buildRefusal(world, 'Mine', buildingsData)).toBeNull();

      world.buildings.enqueue('Mine', { ticks: 4 });
      expect(buildRefusal(world, 'Mine', buildingsData)).toEqual({
        key: 'construction.reasons.type_limit_reached',
        vars: { buildingType: 'Mine', max: 1 },
        fallback: expect.any(String)
      });
    });

    test('maxPerWorld allows copies up to the limit, counting finished and queued ones (D-60)', () => {
      const world = createWorld();
      world.buildings.add('Warehouse');
      world.buildings.enqueue('Warehouse', { ticks: 5 });
      expect(buildRefusal(world, 'Warehouse', buildingsData)).toBeNull();

      world.buildings.enqueue('Warehouse', { ticks: 5 });
      expect(buildRefusal(world, 'Warehouse', buildingsData).vars).toEqual({ buildingType: 'Warehouse', max: 3 });
    });

    test('the world limit counts every building, built and queued (D-65)', () => {
      const world = createWorld();
      expect(world.buildingLimit).toBe(32);
      world.buildingLimit = 2;
      world.buildings.add('Warehouse');
      world.buildings.enqueue('Cannon', { ticks: 8 });

      expect(buildRefusal(world, 'Mine', buildingsData)).toEqual({
        key: 'construction.reasons.building_limit_reached',
        vars: { used: 2, limit: 2 },
        fallback: expect.any(String)
      });
    });

    test('unknown and unsupported types are refused first', () => {
      const world = createWorld();
      expect(buildRefusal(world, 'Bogus', buildingsData).key).toBe('construction.reasons.unknown_building_type');
      expect(buildRefusal(world, 'Bank', buildingsData).key).toBe('construction.reasons.unsupported_building');
    });
  });

  describe('getBuildOptions', () => {
    test('includes supported buildings even when local credits are low, and hides the rest', () => {
      typeDetails.shields = false;
      const world = createWorld();
      world.marketState = { inventory: {} };

      const types = getBuildOptions(world, buildingsData).map(option => option.type);

      expect(types).toEqual(expect.arrayContaining(['Mine', 'Cannon', 'Warehouse']));
      expect(types).not.toContain('Shield Generator');
      expect(types).not.toContain('Bank');
    });

    test('lists each building of a type, numbered, with its product and the time left to build (D-72)', () => {
      const world = createWorld();
      const farm = world.buildings.add('Farm', { product: 'cotton' });
      world.buildings.add('Mine', { product: 'metalOre' });
      const queued = world.buildings.enqueue('Farm', { ticks: 7, product: 'yeast' });

      const option = getBuildOptions(world, realBuildings, goodsData).find(entry => entry.type === 'Farm');

      expect(option).toEqual(expect.objectContaining({ count: 2, maxPerWorld: 4, canBuild: true, refusal: null }));
      expect(option.instances).toEqual([
        { id: farm.id, number: 1, product: 'cotton', built: true, mothballed: false, ticksRemaining: 0 },
        { id: queued.id, number: 2, product: 'yeast', built: false, mothballed: false, ticksRemaining: 7 }
      ]);
      expect(option.products.map(product => product.label)).toEqual(['Wheat', 'Yeast', 'Cotton', 'Wood']);
    });

    test('says why a type can\'t be built, through the message resolver', () => {
      const world = createWorld();
      world.buildings.add('Mine');
      const getMessage = jest.fn((key) => `localized:${key}`);

      const mine = getBuildOptions(world, buildingsData, goodsData, {}, getMessage).find(entry => entry.type === 'Mine');

      expect(mine).toEqual(expect.objectContaining({
        count: 1,
        maxPerWorld: 1,
        canBuild: false,
        refusal: 'localized:construction.reasons.type_limit_reached'
      }));
    });

    test('labels each option and its goods, and prices the goods at the local market', () => {
      const world = createWorld();
      world.productivityModifiers = { metal: 8, food: 0, chemicals: 0, energy: 0 };
      world.marketState = { inventory: { refinedMetal: 200 } };

      const mine = getBuildOptions(world, buildingsData, goodsData).find(option => option.type === 'Mine');

      expect(mine).toEqual(expect.objectContaining({
        label: 'Mine',
        goodsCost: [{ goodName: 'refinedMetal', label: 'Refined Metal', quantity: 10 }],
        goodsTotal: 680,
        data: buildingsData.Mine
      }));
    });

    test('prices goods the market lacks as galaxy imports', () => {
      const world = createWorld();
      world.marketState = { inventory: {} };

      const options = getBuildOptions(world, buildingsData, goodsData);
      const mine = options.find(option => option.type === 'Mine');

      expect(mine.goodsTotal).toBe(10 * 153);
      expect(mine.goodsImportTotal).toBe(10 * 153);
      expect(options.find(option => option.type === 'Warehouse').goodsTotal).toBe(0);
    });

    test('gives null goods totals only when a cost names an unknown good', () => {
      const world = createWorld();
      buildingsData.Mine.buildCost = { ticks: 10, credits: 500, goods: { metal: 10 } };

      const mine = getBuildOptions(world, buildingsData, goodsData).find(option => option.type === 'Mine');
      expect(mine.goodsTotal).toBeNull();
      expect(mine.goodsImportTotal).toBeNull();
    });

    test('a world without buildings has no options', () => {
      typeDetails.buildings = false;
      expect(getBuildOptions(createWorld(), buildingsData)).toEqual([]);
    });
  });

  describe('grantBuilding', () => {
    test('adds a finished building at no cost, with nothing queued', () => {
      const world = createWorld();
      const creditsBefore = world.buildingCredits;

      expect(grantBuilding(world, 'Farm', realBuildings)).toBe(true);
      expect(world.buildings.list()).toEqual([{ id: 1, type: 'Farm', product: 'wheat', outputCarry: 0, upkeepCarry: {},
        experienceDays: 0, switchedFrom: null, mothballed: false }]);
      expect(world.buildings.queued()).toEqual([]);
      expect(world.buildingCredits).toBe(creditsBefore);
    });

    test('follows the construction rules: known, supported, under the type and world limits', () => {
      const world = createWorld();
      expect(grantBuilding(world, 'Bogus', realBuildings)).toBe(false);
      expect(grantBuilding(world, 'Cannon', realBuildings)).toBe(false); // not buildable yet

      for (let i = 0; i < 4; i++) {
        expect(grantBuilding(world, 'Farm', realBuildings)).toBe(true);
      }
      expect(grantBuilding(world, 'Farm', realBuildings)).toBe(false);

      world.buildingLimit = 5;
      world.buildings.enqueue('Mine', { ticks: 3 });
      expect(grantBuilding(world, 'Factory', realBuildings)).toBe(false);
      expect(world.buildings.total()).toBe(5);
    });

    test('a granted building matches one that finished construction', () => {
      const granted = createWorld('Granted');
      const constructed = createWorld('Constructed');
      grantBuilding(granted, 'Farm', realBuildings);
      // Construction queues the product it was ordered with (D-50); a granted Farm takes the first.
      constructed.buildings.enqueue('Farm', { ticks: 1, product: 'wheat' });
      constructed.onTick({ ticks: 1, delta: 1 });

      expect(granted.buildings.list()).toEqual(constructed.buildings.list());
    });
  });

  describe('setBuildingProduct', () => {
    test('switches one building and leaves the others alone (D-72)', () => {
      const world = createWorld();
      grantBuilding(world, 'Farm', realBuildings);
      grantBuilding(world, 'Farm', realBuildings);

      expect(setBuildingProduct(world, 2, 'wood', realBuildings)).toEqual({ success: true, buildingType: 'Farm', product: 'wood' });
      expect(world.buildings.list().map(instance => instance.product)).toEqual(['wheat', 'wood']);
    });

    test('refuses a building that isn\'t here and a product it can\'t make', () => {
      const world = createWorld();
      grantBuilding(world, 'Farm', realBuildings);

      expect(setBuildingProduct(world, 9, 'wood', realBuildings)).toEqual({ success: false, reason: 'not_built', buildingType: null });
      expect(setBuildingProduct(world, 1, 'bread', realBuildings))
        .toEqual({ success: false, reason: 'invalid_product', buildingType: 'Farm' });
      expect(world.buildings.get(1).product).toBe('wheat');
    });
  });

  describe('constructBuilding', () => {
    test('queues construction, pays the build credits plus the goods to the world, and takes the goods', () => {
      const obj = createBuildSite();
      const goodsCost = mineGoodsCost(obj);
      expect(goodsCost).toBe(680); // 10 units at 68: refinedMetal 102 (derived) × 0.95 supply × 0.7 made well (ideal 160, stock 200)
      const { money, company, player, galaxy, payment } = createFundedPayment(500 + goodsCost + 50);

      const result = constructBuilding(obj, 'Mine', buildingsData, payment, pricing);

      expect(result).toEqual({
        success: true, buildingId: 1, buildingType: 'Mine', buildingLabel: 'Mine', product: null, ticksRemaining: 10,
        goodsCost: 680, importCost: 0, totalCost: 1180
      });
      expect(obj.buildings.queued()).toEqual([{ id: 1, type: 'Mine', label: 'Mine', product: null, ticksRemaining: 10 }]);
      expect(company.getBalance()).toBe(50);
      expect(obj.getBalance()).toBe(1180);
      expect(obj.marketState.inventory.refinedMetal).toBe(190);
      expect(money.audit({ all: [company, player, galaxy, obj] }).balanced).toBe(true);
    });

    test('builds copies of a type up to its limit, each with its own product (D-60)', () => {
      const world = createWorld();
      const { payment } = createFundedPayment(100000);

      const first = constructBuilding(world, 'Farm', realBuildings, payment, pricing, { product: 'cotton' });
      const second = constructBuilding(world, 'Farm', realBuildings, payment, pricing, { product: 'wood' });

      expect([first.buildingId, second.buildingId]).toEqual([1, 2]);
      expect(world.buildings.queued().map(entry => entry.product)).toEqual(['cotton', 'wood']);
    });

    test('world building credits no longer pay for anything (D-41)', () => {
      const obj = createBuildSite();
      obj.buildingCredits = 100000;

      const result = constructBuilding(obj, 'Mine', buildingsData, createFundedPayment(0).payment, pricing);

      expect(result).toEqual({ success: false, reason: 'Not enough credits to build here. Need 1180 cr, have 0 cr' });
      expect(obj.buildingCredits).toBe(100000);
    });

    test('buys in as many transactions as the per-trade limit needs, each at the price the last left', () => {
      // Metal rating 1: ideal stock 20, so 2 units per trade, and the price rises after each.
      const obj = createBuildSite({ stock: 20, metal: 1 });
      const flatPrice = Math.ceil(unitPrice(20, pricingContext(obj, 'refinedMetal', goodsData), 'buy')) * 10;
      const goodsCost = mineGoodsCost(obj);
      expect(goodsCost).toBeGreaterThan(flatPrice);
      const { company, payment } = createFundedPayment(500 + goodsCost);

      expect(constructBuilding(obj, 'Mine', buildingsData, payment, pricing).success).toBe(true);
      expect(company.getBalance()).toBe(0);
      expect(obj.marketState.inventory.refinedMetal).toBe(10);
    });

    test('imports what the market lacks from the galaxy at 1.5x base value (D-42)', () => {
      const obj = createBuildSite({ stock: 5 });
      const plan = quotePurchase(obj, { refinedMetal: 10 }, goodsData);
      expect(plan.importTotal).toBe(5 * 153);
      const { money, company, player, galaxy, payment } = createFundedPayment(100000);

      const result = constructBuilding(obj, 'Mine', buildingsData, payment, pricing);

      expect(result).toEqual(expect.objectContaining({ success: true, importCost: 765, totalCost: 500 + plan.total }));
      expect(obj.marketState.inventory.refinedMetal).toBeUndefined(); // sold out, so removed from the market
      expect(galaxy.getBalance()).toBe(765);
      expect(obj.getBalance()).toBe(500 + plan.localTotal);
      expect(money.audit({ all: [company, player, galaxy, obj] }).balanced).toBe(true);
    });

    test('a world without a market imports every good', () => {
      const obj = createBuildSite();
      obj.marketState = null;
      const { galaxy, payment } = createFundedPayment(100000);

      expect(constructBuilding(obj, 'Mine', buildingsData, payment, pricing).success).toBe(true);
      expect(galaxy.getBalance()).toBe(10 * 153);
      expect(obj.getBalance()).toBe(500);
    });

    test('refuses when the credits cover the build cost but not the goods, and changes nothing', () => {
      const obj = createBuildSite();
      const { company, payment } = createFundedPayment(500 + mineGoodsCost(obj) - 1);

      const result = constructBuilding(obj, 'Mine', buildingsData, payment, pricing);

      expect(result).toEqual({ success: false, reason: 'Not enough credits to build here. Need 1180 cr, have 1179 cr' });
      expect(company.getBalance()).toBe(1179);
      expect(obj.getBalance()).toBe(0);
      expect(obj.marketState.inventory.refinedMetal).toBe(200);
      expect(obj.buildings.queued()).toEqual([]);
    });

    test('refuses a building whose cost names something that is not a good', () => {
      const obj = createBuildSite();
      buildingsData.Mine.buildCost = { ticks: 10, credits: 500, goods: { metal: 10 } };

      expect(constructBuilding(obj, 'Mine', buildingsData, createFundedPayment(100000).payment, pricing).reason)
        .toBe('Unknown building material: metal');
    });

    test('refuses a building with no build time', () => {
      const obj = createBuildSite();
      buildingsData.Warehouse.buildCost = { credits: 500 };

      expect(constructBuilding(obj, 'Warehouse', buildingsData, createFundedPayment(100000).payment, pricing).reason)
        .toBe('Unknown building type');
    });

    test('a building without goods needs no market', () => {
      const obj = createBuildSite();
      obj.marketState = null;
      const { company, payment } = createFundedPayment(500);

      expect(constructBuilding(obj, 'Warehouse', buildingsData, payment, pricing).success).toBe(true);
      expect(company.getBalance()).toBe(0);
    });

    test("tops up the company from the player's credits with an explicit owner investment", () => {
      const obj = createBuildSite();
      const { money, company, player, galaxy, payment } = createFundedPayment(680, { playerCredits: 1000 });

      const result = constructBuilding(obj, 'Mine', buildingsData, payment, pricing);

      expect(result.success).toBe(true);
      expect(company.getBalance()).toBe(0);
      expect(player.getBalance()).toBe(500);
      expect(money.transferredByReason).toEqual({ owner_investment: 500, construction: 1180 });
      expect(money.audit({ all: [company, player, galaxy, obj] }).balanced).toBe(true);
    });

    test('leaves the queue and the stock unchanged when the payment fails', () => {
      const obj = createBuildSite();
      obj.buildings.enqueue('Warehouse', { ticks: 3 });

      const result = constructBuilding(obj, 'Mine', buildingsData, {
        availableCredits: 2000,
        pay: jest.fn(() => false)
      }, pricing);

      expect(result.success).toBe(false);
      expect(obj.buildings.queued().map(entry => entry.type)).toEqual(['Warehouse']);
      expect(obj.marketState.inventory.refinedMetal).toBe(200);
    });

    test.each([
      ['built', (obj) => { obj.buildings.add('Mine'); }],
      ['under construction', (obj) => { obj.buildings.enqueue('Mine', { ticks: 4 }); }]
    ])('refuses a building over its type limit when one is already %s', (_state, setup) => {
      const obj = createBuildSite();
      const { company, payment } = createFundedPayment(100000);
      setup(obj);

      const result = constructBuilding(obj, 'Mine', buildingsData, payment, pricing);

      expect(result).toEqual({ success: false, reason: 'This world already has as many Mine buildings as it can hold (1)' });
      expect(obj.marketState.inventory.refinedMetal).toBe(200);
      expect(company.getBalance()).toBe(100000);
    });

    test('refuses a building when the world is full', () => {
      const obj = createBuildSite();
      obj.buildingLimit = 1;
      obj.buildings.add('Warehouse');

      expect(constructBuilding(obj, 'Mine', buildingsData, createFundedPayment(100000).payment, pricing).reason)
        .toBe('No room for more buildings here (1 of 1)');
    });

    test('refuses buildings marked not buildable, and a product the building can\'t make', () => {
      const obj = createBuildSite();
      const { payment } = createFundedPayment(100000);

      expect(constructBuilding(obj, 'Bank', buildingsData, payment, pricing).reason).toBe('Bank is not supported here');
      expect(constructBuilding(obj, 'Farm', realBuildings, payment, pricing, { product: 'bread' }).reason)
        .toBe('Farm can\'t make that');
    });

    test('uses the message resolver for every refusal', () => {
      const obj = createBuildSite();
      const getMessage = jest.fn((key) => `localized:${key}`);

      expect(constructBuilding(obj, 'Mine', buildingsData, createFundedPayment(0, { getMessage }).payment, pricing).reason)
        .toBe('localized:construction.reasons.insufficient_building_credits');
      expect(getMessage).toHaveBeenCalledWith(
        'construction.reasons.insufficient_building_credits',
        { requiredCredits: 1180, availableCredits: 0 },
        expect.any(String)
      );
    });

    test('the building is finished only after its build time, keeping its id', () => {
      const obj = createBuildSite();

      const result = constructBuilding(obj, 'Mine', buildingsData, createFundedPayment(2000).payment, pricing);
      expect(result.success).toBe(true);

      obj.onTick({ delta: 9 });
      expect(obj.buildings.countBuilt('Mine')).toBe(0);
      expect(obj.buildings.queued()).toHaveLength(1);

      obj.onTick({ delta: 1 });
      expect(obj.buildings.get(result.buildingId)).toEqual(expect.objectContaining({ type: 'Mine' }));
      expect(obj.buildings.queued()).toHaveLength(0);
    });
  });
});
