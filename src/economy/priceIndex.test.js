const { DEFAULT_PRICE_INDEX_TUNING, HISTORY_DAYS, getPriceIndexTuning, coverInputs, offMapSupply, worldFlows, targetLevel,
  PriceIndex } = require('./priceIndex');
const { quote, importUnitPrice, pricingContext } = require('../pricing');
const { buildingBookValue } = require('../companyValue');
const { stockUnitValue } = require('./companyStock');
const { loadInternals } = require('../internals');
const { loadGame, getSaveData } = require('../persistence');
const { createTestGame, setMarketStock } = require('../testFixtures');

describe('price index (M2.5, D-62, D-152, D-155)', () => {
  const internals = loadInternals();
  const tuning = getPriceIndexTuning(internals);

  /**
   * One day's flows, from one world.
   * @param {Object} [made={}] - Units made by good id.
   * @param {Object} [used={}] - Units used by good id.
   * @returns {Object} For `PriceIndex.advance()`.
   */
  const flows = (made = {}, used = {}) => ({ 3: { made, used } });

  /**
   * Run an index for some days of the same flows.
   * @param {PriceIndex} index - The index.
   * @param {number} days - How many.
   * @param {Object} day - `{ offMap, flows }`.
   * @returns {PriceIndex} The index.
   */
  function run(index, days, day) {
    for (let count = 0; count < days; count++) index.advance({ ...day, internals });
    return index;
  }

  describe('tuning', () => {
    test('the shipped values match the defaults, and each is explained', () => {
      expect(tuning).toEqual(DEFAULT_PRICE_INDEX_TUNING);
      for (const key of ['_block', ...Object.keys(DEFAULT_PRICE_INDEX_TUNING)]) {
        expect(internals.priceIndex.comment[key]).toEqual(expect.any(String));
      }
    });

    test('invalid values fall back key by key', () => {
      expect(getPriceIndexTuning()).toEqual(DEFAULT_PRICE_INDEX_TUNING);
      expect(getPriceIndexTuning({ priceIndex: { strength: -1, adjustRate: 0, min: 1.5, max: 0.5, offMapStockDays: 0, minMarkets: 'x' } }))
        .toEqual(DEFAULT_PRICE_INDEX_TUNING);
      expect(getPriceIndexTuning({ priceIndex: { strength: 0, adjustRate: 1 } }))
        .toEqual({ ...DEFAULT_PRICE_INDEX_TUNING, strength: 0, adjustRate: 1 });
    });
  });

  describe('targetLevel', () => {
    test('making more lowers it, using more raises it, and both together cancel out', () => {
      expect(targetLevel(1000, 100, 0, tuning)).toBeCloseTo(0.826, 3); // 10% more made, about a fifth cheaper (D-155)
      expect(targetLevel(1000, 0, 100, tuning)).toBeCloseTo(1.21, 3);
      expect(targetLevel(1000, 100, 100, tuning)).toBe(1);
      expect(targetLevel(1000, 0, 0, tuning)).toBe(1);
    });

    test('stays within bounds, and at 1 with nothing to measure against or strength 0', () => {
      expect(targetLevel(10, 1e6, 0, tuning)).toBe(tuning.min);
      expect(targetLevel(10, 0, 1e6, tuning)).toBe(tuning.max);
      expect(targetLevel(0, 50, 0, tuning)).toBe(1);
      expect(targetLevel(100, 50, 0, { ...tuning, strength: 0 })).toBe(1);
    });
  });

  describe('worldFlows', () => {
    test('adds up what buildings made and factories used, by good', () => {
      expect(worldFlows({ production: [
        { product: 'wheat', made: 60 },
        { product: 'wheat', made: 40 },
        { product: 'flour', made: 6, outputs: { flour: 24 }, used: { wheat: 24 } },
        { product: 'bread', made: 0, outputs: {}, used: {} },
        { product: null, made: 0 }
      ] })).toEqual({ made: { wheat: 100, flour: 24 }, used: { wheat: 24 } });
      expect(worldFlows({})).toEqual({ made: {}, used: {} });
    });
  });

  describe('off-map supply', () => {
    test('covers the inputs of its own output, through every stage', () => {
      const recipes = {
        flour: { inputs: { wheat: 4 }, outputs: { flour: 4 } },
        bread: { inputs: { flour: 10 }, outputs: { bread: 10 } },
        butchery: { inputs: { livestock: 2 }, outputs: { meat: 2, leather: 1 } },
        oilA: { inputs: { crude: 1 }, outputs: { fuel: 1 } },
        oilB: { inputs: { gas: 2 }, outputs: { fuel: 1 } }
      };
      const good = (stage, ...by) => ({ stage, madeBy: by.map(recipe => ({ recipe })) });
      const goodsData = { wheat: good(0, null), flour: good(1, 'flour'), bread: good(2, 'bread'), livestock: good(0, null),
        meat: good(1, 'butchery'), leather: good(1, 'butchery'), crude: good(0, null), gas: good(0, null), fuel: good(1, 'oilA', 'oilB') };
      const supply = { wheat: 50, flour: 100, bread: 300, livestock: 500, meat: 20, leather: 30, crude: 0, gas: 0, fuel: 80 };
      expect(coverInputs(supply, goodsData, recipes)).toEqual({ ...supply, flour: 300, wheat: 300, crude: 40, gas: 80 });
      expect(supply.flour).toBe(100);
    });

    test('ignores company factories, and a small galaxy counts as a bigger one', () => {
      const game = createTestGame();
      const worlds = game.getUniverse().stellarObjects;
      const supply = (tuned = internals) => offMapSupply(worlds, game.getMarket().getGoodsData(), game.getRecipes(), tuned);
      const before = supply();
      expect(Object.values(before).every(units => units > 0)).toBe(true);
      game.findStellarObject(3).buildings.add('Factory', { product: 'bread' });
      expect(supply()).toEqual(before);

      const markets = worlds.filter(world => world.marketState).length;
      const unscaled = supply({ ...internals, priceIndex: { ...internals.priceIndex, minMarkets: 0 } });
      expect(before.bread / unscaled.bread).toBeCloseTo(tuning.minMarkets / markets, 6);
      expect(offMapSupply([], game.getMarket().getGoodsData(), game.getRecipes(), internals)).toEqual({});
    });
  });

  describe('levels', () => {
    const offMap = { bread: 1000, wheat: 1000 };

    test('close a tenth of the gap a day, and go back to 1 when the flow stops', () => {
      const index = new PriceIndex();
      const target = targetLevel(1000, 100, 0, tuning);
      run(index, 1, { offMap, flows: flows({ bread: 100 }) });
      expect(index.getLevel('bread')).toBeCloseTo(1 + (0.1 * (target - 1)), 10);
      expect(index.getLevel('wheat')).toBe(1);
      run(index, 90, { offMap, flows: flows({ bread: 100 }) });
      expect(index.getLevel('bread')).toBeCloseTo(target, 3);
      run(index, 90, { offMap, flows: {} });
      expect(index.getLevel('bread')).toBeCloseTo(1, 3);
    });

    test('move steadily to a crowd\'s price, never past it', () => {
      const index = new PriceIndex();
      let last = 1;
      for (let day = 0; day < 120; day++) {
        run(index, 1, { offMap, flows: flows({ bread: 5000 }) });
        expect(index.getLevel('bread')).toBeLessThanOrEqual(last);
        expect(index.getLevel('bread')).toBeGreaterThanOrEqual(tuning.min);
        last = index.getLevel('bread');
      }
      expect(last).toBeCloseTo(tuning.min, 3);
    });

    test('add up every world, and keep a month of history', () => {
      const index = new PriceIndex();
      expect(index.getHistory('bread')).toEqual([]);
      index.advance({ offMap, flows: { ...flows({ bread: 50 }), 4: { made: { bread: 50 }, used: {} } }, internals });
      const together = new PriceIndex();
      together.advance({ offMap, flows: flows({ bread: 100 }), internals });
      expect(index.getLevel('bread')).toBe(together.getLevel('bread'));
      run(index, HISTORY_DAYS + 5, { offMap, flows: flows() });
      expect(index.getHistory('bread')).toHaveLength(HISTORY_DAYS);
      expect(index.getHistory('bread').at(-1)).toBeCloseTo(index.getLevel('bread'), 4);
    });

    test('names on Object\'s prototype are not goods', () => {
      expect(new PriceIndex().getLevel('constructor')).toBe(1);
      expect(new PriceIndex().getHistory('constructor')).toEqual([]);
    });
  });

  describe('in a game', () => {
    /**
     * A started game whose galaxy prices sit at given levels.
     * @param {Object<string, number>} levels - Level by good id.
     * @returns {Object} The game.
     */
    function gameAt(levels) {
      const game = createTestGame();
      game.restoreMoney({ money: game.getMoney(), bank: game.getBank(), galaxy: game.getGalaxy(),
        priceIndex: PriceIndex.fromJSON({ levels }) });
      return game;
    }

    test('prices, imports and stock without a market follow it; the value on the books doesn\'t', () => {
      const usual = createTestGame().getMarket().getGoodsData();
      const game = gameAt({ refinedMetal: 0.5 });
      const goodsData = game.getMarket().getGoodsData();
      const world = game.findStellarObject(3);
      expect(goodsData.refinedMetal.value).toBe(usual.refinedMetal.value);
      expect(pricingContext(world, 'refinedMetal', goodsData, internals).base).toBe(usual.refinedMetal.value / 2);
      expect(importUnitPrice(goodsData.refinedMetal, internals)).toBe(Math.ceil(usual.refinedMetal.value * 0.75));
      expect(stockUnitValue({}, 'refinedMetal', goodsData, internals)).toBe(Math.floor(usual.refinedMetal.value / 2));
      const factory = game.getBuildingsData().Factory;
      expect(buildingBookValue(factory, goodsData)).toBe(buildingBookValue(factory, usual)); // D-141
    });

    test.each([0.5, 0.75, 1, 1.5, 2])('buying and selling straight back loses at least 20%% at level %d', (level) => {
      const names = ['wheat', 'flour', 'bread', 'clothing', 'electronics'];
      const game = gameAt(Object.fromEntries(names.map(goodName => [goodName, level])));
      const world = game.findStellarObject(3);
      const goodsData = game.getMarket().getGoodsData();
      for (const goodName of names) {
        for (const ratio of [0.5, 1, 2]) {
          const ideal = pricingContext(world, goodName, goodsData, internals).idealStock;
          setMarketStock(world, goodName, Math.max(1, Math.round(ideal * ratio)));
          const bought = quote(world, goodName, 1, 'buy', goodsData, internals);
          setMarketStock(world, goodName, bought.stockAfter);
          const sold = quote(world, goodName, 1, 'sell', goodsData, internals);
          expect(sold.total).toBeLessThanOrEqual(bought.total * 0.8);
        }
      }
    });

    test('the daily cycle moves it with what companies make, and the catalog follows from the next day', () => {
      const game = createTestGame();
      const day0 = game.getMarket().getGoodsData();
      expect(game.getMarket().getGoodsData()).toBe(day0);
      game.advanceTime({ mode: 'days', days: 3 });
      expect(game.getPriceIndex().getLevel('wheat')).toBeLessThan(1); // The home Farm's
      expect(game.getPriceIndex().getFlows()[3].made.wheat).toBeGreaterThan(0);
      const day3 = game.getMarket().getGoodsData();
      expect(day3.wheat.price).toBeCloseTo(day3.wheat.value * game.getPriceIndex().getLevel('wheat'), 10);
      expect(Object.isFrozen(day3) && Object.isFrozen(day3.wheat)).toBe(true);
      expect(day0.wheat.price).toBe(day0.wheat.value);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('survives a save, and a save from before it starts every good at its value', () => {
      const game = createTestGame();
      game.advanceTime({ mode: 'days', days: 3 });
      const saveData = JSON.parse(JSON.stringify(getSaveData(game)));
      const loaded = loadGame(structuredClone(saveData));
      expect(loaded.getPriceIndex()).toBeInstanceOf(PriceIndex);
      expect(loaded.getPriceIndex().toJSON()).toEqual(game.getPriceIndex().toJSON());
      expect(loaded.getMarket().getGoodsData().wheat.price).toBe(game.getMarket().getGoodsData().wheat.price);

      delete saveData.priceIndex;
      const older = loadGame(saveData);
      expect(older.getPriceIndex().getLevel('wheat')).toBe(1);
      older.advanceTime({ mode: 'days', days: 1 });
      expect(older.getPriceIndex().getHistory('wheat')).toHaveLength(1);
    });
  });
});
