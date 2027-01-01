const {
  TIERS,
  DEFAULT_DEMAND_TUNING,
  getDemandTuning,
  walletHealth,
  tierFactor,
  dailyDemand,
  dailyBasket,
  basketByTier,
  factoryDailyUse,
  ownDailyCapacity,
  factoryDailyDemand
} = require('./demand');
const { pricingContext } = require('../pricing');
const { createTestGame } = require('../testFixtures');
const { grantBuilding } = require('../construction');
const { loadInternals } = require('../internals');

/**
 * A world with a population, enough for demand, and optionally a class and a wallet.
 * @param {number} current - Population.
 * @param {Object} [options={}] - `className`, and `balance` for a wallet (none by default).
 * @returns {Object} World stand-in.
 */
function worldOf(current, { className, balance } = {}) {
  const world = { population: { current }, className };
  if (Number.isFinite(balance)) world.getBalance = () => balance;
  return world;
}

describe('demand (M1.4; tiers since M2.4, D-59, D-77, D-116)', () => {
  describe('getDemandTuning', () => {
    test('the shipped file matches the defaults', () => {
      const shipped = getDemandTuning(loadInternals());
      expect(shipped).toEqual(getDemandTuning());
      expect(shipped.tiers).toEqual(DEFAULT_DEMAND_TUNING.tiers);
      expect(shipped.walletPhase).toEqual(DEFAULT_DEMAND_TUNING.walletPhase);
      expect(shipped.classWeights).toEqual(DEFAULT_DEMAND_TUNING.classWeights);
    });

    test('reads a frozen block once, and an editable one every time', () => {
      const internals = loadInternals();
      expect(getDemandTuning(internals)).toBe(getDemandTuning({ ...internals }));
      expect(Object.isFrozen(getDemandTuning(internals).basket)).toBe(true);
      const editable = structuredClone(internals);
      expect(getDemandTuning(editable).idealStockDays).toBe(10);
      editable.demand.idealStockDays = 20;
      expect(getDemandTuning(editable).idealStockDays).toBe(20);
    });

    test('flattens the tiers into basket and tierOf', () => {
      const { basket, tierOf } = getDemandTuning(loadInternals());
      expect(basket.bread).toBe(10);
      expect(tierOf).toEqual(expect.objectContaining({ bread: 'basic', furniture: 'comfort', jewelry: 'premium' }));
      expect(Object.keys(basket)).toHaveLength(9);
    });

    test('falls back key by key and drops entries that are not valid', () => {
      const tuning = getDemandTuning({ demand: {
        tiers: { basic: { bread: 4, water: 0, yeast: -1, cotton: 'lots' } },
        walletPhase: { comfort: [1, 0.5], premium: [0.2, 0.8] },
        classWeights: { 'Farm World': { basic: 2, comfort: -1, premium: 0 } },
        idealStockDays: 0
      } });
      expect(tuning.tiers.basic).toEqual({ bread: 4 });
      expect(tuning.tiers.comfort).toEqual(DEFAULT_DEMAND_TUNING.tiers.comfort);
      expect(tuning.walletPhase).toEqual({ comfort: [0.5, 1], premium: [0.2, 0.8] });
      expect(tuning.classWeights).toEqual({ 'Farm World': { basic: 2, premium: 0 } });
      expect(tuning.idealStockDays).toBe(DEFAULT_DEMAND_TUNING.idealStockDays);
    });
  });

  describe('tiers by class and wallet health (D-116)', () => {
    test('wallet health is balance over the healthy wallet, and 1 without a wallet', () => {
      // 10^10.5 people: scale 6.5, healthy wallet 52,000.
      expect(walletHealth(worldOf(10 ** 10.5, { balance: 26000 }), loadInternals())).toBeCloseTo(0.5);
      expect(walletHealth(worldOf(10 ** 10.5), loadInternals())).toBe(1);
      expect(walletHealth(worldOf(0, { balance: 500 }), loadInternals())).toBe(1);
    });

    test('basic is always bought; comfort phases in from half healthy to healthy, premium above healthy', () => {
      const internals = loadInternals();
      const at = (balance) => worldOf(10 ** 10.5, { balance, className: 'Trading Post' });
      expect(TIERS.map(tier => tierFactor(at(0), tier, internals))).toEqual([1, 0, 0]);
      expect(tierFactor(at(39000), 'comfort', internals)).toBeCloseTo(0.5);
      expect(TIERS.map(tier => tierFactor(at(52000), tier, internals))).toEqual([1, 1, 0]);
      expect(tierFactor(at(65000), 'premium', internals)).toBeCloseTo(0.5);
      expect(tierFactor(at(1e9), 'premium', internals)).toBe(1);
    });

    test('the class weight multiplies each tier; a class not listed buys every tier in full', () => {
      const internals = loadInternals();
      const rich = (className) => worldOf(10 ** 10.5, { balance: 1e9, className });
      expect(TIERS.map(tier => tierFactor(rich('Farm World'), tier, internals))).toEqual([1, 0.4, 0.1]);
      expect(TIERS.map(tier => tierFactor(rich('Ice'), tier, internals))).toEqual([1, 1, 1]);
    });
  });

  describe('dailyDemand', () => {
    test('is the amount per point times the log-scale demand of the population times the tier factor', () => {
      // 10^10.5 people: scale 6.5. A world with no wallet stand-in counts as healthy.
      const world = worldOf(10 ** 10.5, { className: 'Farm World' });
      expect(dailyDemand(world, 'bread', loadInternals())).toBeCloseTo(65);
      expect(dailyDemand(world, 'clothing', loadInternals())).toBeCloseTo(9.75);
      expect(dailyDemand(world, 'furniture', loadInternals())).toBeCloseTo(2.5 * 6.5 * 0.4);
      expect(dailyDemand(world, 'jewelry', loadInternals())).toBe(0);
    });

    test('populations consume finished goods only: raw goods have no demand (D-59)', () => {
      const world = worldOf(10 ** 10.5);
      for (const raw of ['wheat', 'water', 'cotton', 'metalOre']) {
        expect(dailyDemand(world, raw, loadInternals())).toBe(0);
      }
    });

    test('is 0 for goods outside the basket and for small or missing populations', () => {
      expect(dailyDemand(worldOf(1e10), 'flour', loadInternals())).toBe(0);
      expect(dailyDemand(worldOf(10000), 'bread', loadInternals())).toBe(0);
      expect(dailyDemand({}, 'bread', loadInternals())).toBe(0);
    });
  });

  describe('dailyBasket', () => {
    test('rounds to whole units and leaves out goods wanted not at all', () => {
      expect(dailyBasket(worldOf(10 ** 10.5, { className: 'Farm World' }), loadInternals())).toEqual({
        bread: 65, clothing: 10, glassware: 23, preparedMeals: 22, furniture: 7, jackets: 7
      });
      // Scale 0.04: 0.41 bread rounds to nothing, and so does everything else.
      expect(dailyBasket(worldOf(11000), loadInternals())).toEqual({});
    });

    test('basketByTier lists every tier with its factor and each good\'s demand', () => {
      const tiers = basketByTier(worldOf(10 ** 10.5, { className: 'Farm World' }), loadInternals());
      expect(tiers.map(entry => entry.tier)).toEqual(TIERS);
      expect(tiers[1].factor).toBeCloseTo(0.4);
      expect(tiers[0].goods[0]).toEqual({ goodName: 'bread', perPoint: 10, demand: expect.closeTo(65) });
      expect(tiers[2].goods.every(good => good.demand === 0)).toBe(true);
    });
  });

  describe('the factory term (M2.3, D-112)', () => {
    /**
     * The test home world (Farm World, food 10, one wheat Farm) with Factories added, each set to a recipe.
     * @param {string[]} recipeIds - Recipes for the new Factories.
     * @returns {{game: Object, world: Object, goods: Object}} The game, the world and the goods catalog.
     */
    function homeWith(recipeIds) {
      const game = createTestGame();
      const world = game.findStellarObject(3);
      for (const recipeId of recipeIds) {
        grantBuilding(world, 'Factory', game.getBuildingsData(), game.getRecipes());
        world.buildings.setProduct(world.buildings.list().at(-1).id, recipeId);
      }
      return { game, world, goods: game.getMarket().getGoodsData() };
    }

    test('a bakery uses 60 flour a day at food 10 (D-113); with no mill all of it is demand', () => {
      const { game, world, goods } = homeWith(['bread']);
      expect(factoryDailyUse(world, goods.flour, game.getInternals())).toBe(60);
      expect(ownDailyCapacity(world, goods.flour, game.getInternals())).toBe(0);
      expect(factoryDailyDemand(world, goods.flour, game.getInternals())).toBe(60);
      const idealStock = pricingContext(world, 'flour', goods, game.getInternals()).idealStock;
      expect(idealStock).toBe(getDemandTuning(game.getInternals()).idealStockDays * 60);
    });

    test('a bakery beside its own mill adds only what the mill can\'t make', () => {
      const { game, world, goods } = homeWith(['bread', 'flour']);
      // The mill makes 24 flour a day; the bakery uses 60.
      expect(ownDailyCapacity(world, goods.flour, game.getInternals())).toBe(24);
      expect(factoryDailyDemand(world, goods.flour, game.getInternals())).toBe(36);
    });

    test('mills beside the Farm want the wheat the Farm can\'t grow; nothing else adds demand', () => {
      const { game, world, goods } = homeWith(['flour', 'flour', 'flour']);
      // Three mills use 72 wheat a day; the Farm grows 60.
      expect(ownDailyCapacity(world, goods.wheat, game.getInternals())).toBe(60);
      expect(factoryDailyDemand(world, goods.wheat, game.getInternals())).toBe(12);
      expect(factoryDailyDemand(world, goods.yeast, game.getInternals())).toBe(0);
      expect(factoryDailyDemand({}, goods.wheat, game.getInternals())).toBe(0);
    });
  });
});
