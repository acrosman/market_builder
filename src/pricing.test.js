const { loadContent } = require('./contentCache');
const { loadGoods } = require('./goods');
const {
  MAX_SELL_RATIO,
  DEFAULT_PRICING_TUNING,
  getPricingTuning,
  pricingContext,
  supplyFactor,
  sellRatio,
  unitPrice,
  tradeLimit,
  marketRoom,
  toWholeCredits,
  quote,
  importUnitPrice,
  quotePurchase
} = require('./pricing');

const goodsData = loadGoods('data/default/en-us');

/**
 * Internals with the stock cap (D-79) out of reach, for tests of the price curve itself deep into oversupply.
 * The cap is tested on its own under `quote`.
 */
const UNCAPPED = Object.freeze({ pricing: { stockCapMultiple: Number.MAX_SAFE_INTEGER } });

/**
 * A world as pricing sees it: productivity ratings and a market inventory.
 * @param {Object} [options={}] - World options.
 * @param {Object} [options.productivity={}] - Category ratings (0-10).
 * @param {Object} [options.inventory={}] - Stock by good id.
 * @returns {Object} Minimal world.
 */
function createWorld({ productivity = {}, inventory = {} } = {}) {
  return {
    productivityModifiers: { metal: 0, food: 0, chemicals: 0, energy: 0, ...productivity },
    marketState: { inventory: { ...inventory } }
  };
}

/**
 * Stock levels from 0 to 4x ideal in small steps, for monotonicity checks.
 * @returns {number[]} Stock ratios.
 */
function ratioGrid() {
  const ratios = [];
  for (let r = 0; r <= 4; r += 0.01) ratios.push(Number(r.toFixed(2)));
  return ratios;
}

describe('pricing', () => {
  describe('getPricingTuning', () => {
    test('falls back to the defaults without a pricing block', () => {
      expect(getPricingTuning({})).toEqual(DEFAULT_PRICING_TUNING);
      expect(getPricingTuning(undefined)).toEqual(DEFAULT_PRICING_TUNING);
    });

    test('uses valid values and ignores invalid ones key by key', () => {
      expect(getPricingTuning({ pricing: { idealStockFloor: 12, tradeLimitShare: 0, importPremium: 2, stockCapMultiple: 4 } }))
        .toEqual({ idealStockFloor: 12, tradeLimitShare: DEFAULT_PRICING_TUNING.tradeLimitShare, importPremium: 2,
          stockCapMultiple: 4 });
      expect(getPricingTuning({ pricing: { idealStockFloor: 'x', tradeLimitShare: 0.05, importPremium: 0.9, stockCapMultiple: 0.5 } }))
        .toEqual({
          idealStockFloor: DEFAULT_PRICING_TUNING.idealStockFloor,
          tradeLimitShare: 0.05,
          importPremium: DEFAULT_PRICING_TUNING.importPremium,
          stockCapMultiple: DEFAULT_PRICING_TUNING.stockCapMultiple
        });
      expect(getPricingTuning({ pricing: { tradeLimitShare: 1.5 } }).tradeLimitShare)
        .toBe(DEFAULT_PRICING_TUNING.tradeLimitShare);
      expect(getPricingTuning({ pricing: { idealStockFloor: 0 } }).idealStockFloor)
        .toBe(DEFAULT_PRICING_TUNING.idealStockFloor);
    });

    test('the shipped game_internals.json matches the code defaults', () => {
      const internals = loadContent('game_internals', 'data');
      expect(getPricingTuning(internals)).toEqual(DEFAULT_PRICING_TUNING);
      expect(internals.pricing.comment).toEqual(expect.objectContaining({
        idealStockFloor: expect.any(String),
        tradeLimitShare: expect.any(String),
        importPremium: expect.any(String)
      }));
    });
  });

  describe('pricingContext', () => {
    test('returns null for an unknown good', () => {
      expect(pricingContext(createWorld(), 'unobtainium', goodsData)).toBeNull();
    });

    test('category goods scale ideal stock with productivity', () => {
      const ctx = pricingContext(createWorld({ productivity: { food: 8 } }), 'wheat', goodsData);
      expect(ctx).toEqual({ base: goodsData.wheat.value, idealStock: 400, productionFactor: 0.7, walletFactor: 1 });
    });

    test('basket goods hold at least idealStockDays of the population\'s demand (M1.4, D-77)', () => {
      // 10^10.5 people: scale 6.5. Bread demand 13 a day, so 130 against a productivity term of 80.
      const world = { ...createWorld({ productivity: { food: 8 } }), population: { current: 10 ** 10.5 } };
      expect(pricingContext(world, 'bread', goodsData).idealStock).toBeCloseTo(130);
      // Clothing (general, finished: a fixed 25) is wanted 3.25 a day, so 32.5.
      expect(pricingContext(world, 'clothing', goodsData).idealStock).toBeCloseTo(32.5);
      // Raw goods are outside the basket (D-59) and keep their productivity term.
      expect(pricingContext(world, 'wheat', goodsData).idealStock).toBe(400);
      expect(pricingContext(world, 'cotton', goodsData).idealStock).toBe(400);
      // A tuned basket and horizon apply.
      const tuned = { demand: { basket: { cotton: 2 }, idealStockDays: 40 } };
      expect(pricingContext(world, 'cotton', goodsData, tuned).idealStock).toBeCloseTo(520);
    });

    test('quotePurchase prices against the same ideal stock as a single quote', () => {
      const world = { ...createWorld({ productivity: { food: 8 }, inventory: { wheat: 300 } }), population: { current: 10 ** 10.5 } };
      const single = quote(world, 'wheat', 10, 'buy', goodsData);
      const plan = quotePurchase(world, { wheat: 10 }, goodsData);
      expect(plan.localTotal).toBe(single.total);
    });

    test('general goods use fixed ideal stock and no production factor', () => {
      const generalGood = Object.keys(goodsData).find(name => goodsData[name].category === 'general');
      const ctx = pricingContext(createWorld(), generalGood, goodsData);
      expect([100, 50, 25]).toContain(ctx.idealStock);
      expect(ctx.productionFactor).toBe(1);
    });

    test('the ideal-stock floor applies when the world cannot make the good', () => {
      const ctx = pricingContext(createWorld(), 'wheat', goodsData);
      expect(ctx.idealStock).toBe(DEFAULT_PRICING_TUNING.idealStockFloor);
      expect(ctx.productionFactor).toBe(1.5);

      const tuned = pricingContext(createWorld(), 'wheat', goodsData, { pricing: { idealStockFloor: 20 } });
      expect(tuned.idealStock).toBe(20);
    });

    test.each([
      [9, 0.7], [6, 0.85], [4, 1.0], [2, 1.15], [1, 1.3], [0, 1.5]
    ])('production factor at productivity %i is %d', (rating, factor) => {
      expect(pricingContext(createWorld({ productivity: { food: rating } }), 'wheat', goodsData).productionFactor)
        .toBe(factor);
    });
  });

  describe('supplyFactor and sellRatio', () => {
    test('are continuous at every breakpoint', () => {
      for (const breakpoint of [0.25, 0.5, 1.0, 2.0]) {
        expect(supplyFactor(breakpoint - 1e-9)).toBeCloseTo(supplyFactor(breakpoint), 6);
        expect(sellRatio(breakpoint - 1e-9)).toBeCloseTo(sellRatio(breakpoint), 6);
      }
    });

    test('never rise as stock rises', () => {
      const ratios = ratioGrid();
      for (let i = 1; i < ratios.length; i++) {
        expect(supplyFactor(ratios[i])).toBeLessThanOrEqual(supplyFactor(ratios[i - 1]) + 1e-12);
        expect(sellRatio(ratios[i])).toBeLessThanOrEqual(sellRatio(ratios[i - 1]) + 1e-12);
      }
    });

    test('keep their documented ranges', () => {
      expect(supplyFactor(0)).toBe(2.0);
      expect(supplyFactor(1)).toBe(1.0);
      expect(supplyFactor(100)).toBe(0.6);
      expect(sellRatio(0)).toBe(MAX_SELL_RATIO);
      expect(sellRatio(100)).toBe(0.5);
      expect(Math.max(...ratioGrid().map(sellRatio))).toBeLessThanOrEqual(MAX_SELL_RATIO);
    });
  });

  describe('unitPrice', () => {
    const ctx = { base: 10, idealStock: 100, productionFactor: 1, walletFactor: 1 };

    test('sell price is a share of the buy price at the same stock', () => {
      expect(unitPrice(100, ctx, 'buy')).toBe(10);
      expect(unitPrice(100, ctx, 'sell')).toBeCloseTo(6.5, 10);
    });

    test('a market with no stock still pays sellers', () => {
      expect(unitPrice(0, ctx, 'sell')).toBeCloseTo(16, 10);
    });

    test('a wallet factor above 1 is clamped so it cannot break the round-trip guarantee', () => {
      expect(unitPrice(100, { ...ctx, walletFactor: 3 }, 'sell')).toBeCloseTo(6.5, 10);
      expect(unitPrice(100, { ...ctx, walletFactor: 0.5 }, 'sell')).toBeCloseTo(3.25, 10);
    });
  });

  describe('tradeLimit', () => {
    test.each([[400, 40], [180, 18], [30, 3], [70, 7], [10, 1], [5, 1]])('ideal stock %i allows %i per trade', (ideal, limit) => {
      expect(tradeLimit({ idealStock: ideal })).toBe(limit);
    });

    test('follows tradeLimitShare', () => {
      expect(tradeLimit({ idealStock: 400 }, { pricing: { tradeLimitShare: 0.05 } })).toBe(20);
    });
  });

  describe('quote', () => {
    const world = () => createWorld({ productivity: { food: 8 }, inventory: { wheat: 400 } });

    test.each([
      ['invalid_side', 'wheat', 1, 'steal'],
      ['invalid_quantity', 'wheat', 0, 'buy'],
      ['invalid_quantity', 'wheat', 2.5, 'buy'],
      ['invalid_quantity', 'wheat', '3', 'sell'],
      ['unknown_good', 'unobtainium', 1, 'buy']
    ])('refuses with %s', (reason, goodName, quantity, side) => {
      expect(quote(world(), goodName, quantity, side, goodsData)).toEqual({ success: false, reason, vars: {} });
    });

    test('refuses a world without a market', () => {
      expect(quote({ productivityModifiers: {}, marketState: null }, 'wheat', 1, 'buy', goodsData))
        .toEqual({ success: false, reason: 'no_market', vars: {} });
    });

    test('refuses to buy more than the market holds', () => {
      expect(quote(world(), 'wheat', 401, 'buy', goodsData))
        .toEqual({ success: false, reason: 'insufficient_stock', vars: { available: 400 } });
    });

    test.each(['buy', 'sell'])('refuses a %s over the trade limit', (side) => {
      expect(quote(world(), 'wheat', 41, side, goodsData))
        .toEqual({ success: false, reason: 'exceeds_trade_limit', vars: { limit: 40 } });
      expect(quote(world(), 'wheat', 40, side, goodsData).success).toBe(true);
    });

    test('every unit in a transaction costs the same, the price at the current stock, in whole credits', () => {
      const w = world();
      const ctx = pricingContext(w, 'wheat', goodsData);
      const one = quote(w, 'wheat', 1, 'buy', goodsData);
      const forty = quote(w, 'wheat', 40, 'buy', goodsData);

      expect(one.unitPrice).toBe(Math.ceil(unitPrice(400, ctx, 'buy')));
      expect(Number.isInteger(one.unitPrice)).toBe(true);
      expect(forty.unitPrice).toBe(one.unitPrice);
      expect(forty.total).toBe(forty.unitPrice * 40);
      expect(forty).toEqual(expect.objectContaining({ tradeLimit: 40, stockBefore: 400, stockAfter: 360 }));
    });

    test('regression (hand tests of #64): the total is always quantity × the displayed unit price', () => {
      // Water at food rating 2 with 514 in stock costs 3.45 unrounded; the player sees and pays 4 a unit.
      const water = quote(createWorld({ productivity: { food: 2 }, inventory: { water: 514 } }), 'water', 10, 'buy', goodsData);
      expect(water).toEqual(expect.objectContaining({ unitPrice: 4, total: 40 }));

      for (const goodName of Object.keys(goodsData)) {
        for (const side of ['buy', 'sell']) {
          const w = createWorld({ productivity: { [goodsData[goodName].category]: 5 }, inventory: { [goodName]: 169 } });
          const q = quote(w, goodName, 1, side, goodsData, UNCAPPED);
          expect(Number.isInteger(q.unitPrice)).toBe(true);
          expect(q.total).toBe(q.unitPrice);
        }
      }
    });

    describe('stock cap (D-79)', () => {
      // Food rating 8: wheat's ideal stock is 400, so the default cap (3x) is 1,200.
      const at = (stock) => createWorld({ productivity: { food: 8 }, inventory: { wheat: stock } });

      test('marketRoom is the units left below stockCapMultiple x ideal stock, never below 0', () => {
        const ctx = pricingContext(at(0), 'wheat', goodsData);
        expect(DEFAULT_PRICING_TUNING.stockCapMultiple).toBe(3);
        expect(marketRoom(ctx, 0)).toBe(1200);
        expect(marketRoom(ctx, 1170)).toBe(30);
        expect(marketRoom(ctx, 1200)).toBe(0);
        expect(marketRoom(ctx, 5000)).toBe(0);
        expect(marketRoom(ctx, -10)).toBe(1200);
        expect(marketRoom(ctx, 1000, { pricing: { stockCapMultiple: 2 } })).toBe(0);
      });

      test('a market refuses a sale that would take it past the cap, and says how much room is left', () => {
        expect(quote(at(1170), 'wheat', 31, 'sell', goodsData))
          .toEqual({ success: false, reason: 'market_full', vars: { room: 30 } });
        expect(quote(at(1170), 'wheat', 30, 'sell', goodsData)).toEqual(expect.objectContaining({ success: true, stockAfter: 1200 }));
        expect(quote(at(1200), 'wheat', 1, 'sell', goodsData))
          .toEqual({ success: false, reason: 'market_full', vars: { room: 0 } });
      });

      test('a full market still sells to buyers', () => {
        expect(quote(at(1500), 'wheat', 10, 'buy', goodsData).success).toBe(true);
      });

      test('a tuned cap applies', () => {
        expect(quote(at(1500), 'wheat', 10, 'sell', goodsData, { pricing: { stockCapMultiple: 5 } }).success).toBe(true);
      });
    });

    test('sales round the unit price down to whole credits', () => {
      const w = world();
      const ctx = pricingContext(w, 'wheat', goodsData);
      const q = quote(w, 'wheat', 7, 'sell', goodsData);
      // 1e-9 absorbs float noise (3.9999… is 4), as the code does.
      expect(q.unitPrice).toBe(Math.floor(unitPrice(400, ctx, 'sell') + 1e-9));
      expect(q.total).toBe(q.unitPrice * 7);
      expect(q.stockAfter).toBe(407);
    });

    test('the price moves between transactions: two buys of 10 cost more than one of 20', () => {
      const w = createWorld({ productivity: { metal: 5 }, inventory: { metalOre: 60 } });
      const once = quote(w, 'metalOre', 20, 'buy', goodsData).total;

      const first = quote(w, 'metalOre', 10, 'buy', goodsData);
      w.marketState.inventory.metalOre = first.stockAfter;
      const second = quote(w, 'metalOre', 10, 'buy', goodsData);

      expect(second.unitPrice).toBeGreaterThan(first.unitPrice);
      expect(first.total + second.total).toBeGreaterThan(once);
    });

    test('and two sales of 10 pay less than one of 20', () => {
      const w = createWorld({ productivity: { metal: 5 }, inventory: { metalOre: 60 } });
      const once = quote(w, 'metalOre', 20, 'sell', goodsData).total;

      const first = quote(w, 'metalOre', 10, 'sell', goodsData);
      w.marketState.inventory.metalOre = first.stockAfter;
      const second = quote(w, 'metalOre', 10, 'sell', goodsData);

      expect(first.total + second.total).toBeLessThan(once);
    });

    test.each(['buy', 'sell'])('for every good, the next %s is never on better terms than the last', (side) => {
      // Cheap goods can keep the same whole-credit price for a trade or two; it never moves the trader's way.
      for (const goodName of Object.keys(goodsData)) {
        for (const rating of [0, 3, 8]) {
          const w = createWorld({ productivity: { [goodsData[goodName].category]: rating }, inventory: { [goodName]: 120 } });
          const size = tradeLimit(pricingContext(w, goodName, goodsData));
          const first = quote(w, goodName, size, side, goodsData, UNCAPPED);
          w.marketState.inventory[goodName] = first.stockAfter;
          const second = quote(w, goodName, size, side, goodsData, UNCAPPED);
          if (side === 'buy') expect(second.unitPrice).toBeGreaterThanOrEqual(first.unitPrice);
          else expect(second.unitPrice).toBeLessThanOrEqual(first.unitPrice);
        }
      }
    });

    test('no flat price between transactions: buying a world out raises its price', () => {
      const w = createWorld({ inventory: { wheat: 5 } });
      const first = quote(w, 'wheat', 1, 'buy', goodsData);
      w.marketState.inventory.wheat = 1;
      expect(quote(w, 'wheat', 1, 'buy', goodsData).unitPrice).toBeGreaterThan(first.unitPrice);
    });

    test('selling into an empty market pays more than 0', () => {
      expect(quote(createWorld(), 'wheat', 1, 'sell', goodsData).total).toBeGreaterThan(0);
    });

    test('does not change the world', () => {
      const w = world();
      quote(w, 'wheat', 40, 'buy', goodsData);
      expect(w.marketState.inventory.wheat).toBe(400);
    });
  });

  describe('toWholeCredits', () => {
    test.each([
      [3.0001, 'buy', 4], [3.9999, 'sell', 3], [28.03, 'buy', 29], [28.03, 'sell', 28],
      [4 - 1e-12, 'buy', 4], [4 - 1e-12, 'sell', 4]
    ])('rounds %d to %i credits on a %s in the market\'s favour', (price, side, expected) => {
      expect(toWholeCredits(price, side)).toBe(expected);
    });

    test('never prices a unit below 1 credit', () => {
      expect(toWholeCredits(0.4, 'sell')).toBe(1);
      expect(toWholeCredits(0.4, 'buy')).toBe(1);
    });

    test('every good sells for at least 1 credit in the most oversupplied market', () => {
      for (const goodName of Object.keys(goodsData)) {
        const w = createWorld({ productivity: { [goodsData[goodName].category]: 10 }, inventory: { [goodName]: 100000 } });
        expect(quote(w, goodName, 1, 'sell', goodsData, UNCAPPED).total).toBeGreaterThanOrEqual(1);
      }
    });
  });

  describe('quotePurchase', () => {
    test('prices each good in limit-sized transactions, the same as buying them one trade after another', () => {
      // Metal rating 1: ideal 20, so 2 refined metal per trade.
      const w = createWorld({ productivity: { metal: 1, food: 8 }, inventory: { refinedMetal: 20, lumber: 200 } });
      const plan = quotePurchase(w, { refinedMetal: 10, lumber: 5 }, goodsData);

      const manual = createWorld({ productivity: { metal: 1, food: 8 }, inventory: { refinedMetal: 20, lumber: 200 } });
      let metalTotal = 0;
      for (let i = 0; i < 5; i++) {
        const q = quote(manual, 'refinedMetal', 2, 'buy', goodsData);
        metalTotal += q.total;
        manual.marketState.inventory.refinedMetal = q.stockAfter;
      }
      const lumberTotal = quote(manual, 'lumber', 5, 'buy', goodsData).total;

      expect(plan).toEqual({
        success: true,
        total: metalTotal + lumberTotal,
        localTotal: metalTotal + lumberTotal,
        importTotal: 0,
        purchases: [
          { goodName: 'refinedMetal', quantity: 10, localQuantity: 10, localTotal: metalTotal, importedQuantity: 0, importTotal: 0, total: metalTotal },
          { goodName: 'lumber', quantity: 5, localQuantity: 5, localTotal: lumberTotal, importedQuantity: 0, importTotal: 0, total: lumberTotal }
        ]
      });
      expect(metalTotal).toBeGreaterThan(10 * quote(w, 'refinedMetal', 1, 'buy', goodsData).unitPrice);
    });

    test('does not change the world', () => {
      const w = createWorld({ productivity: { metal: 1 }, inventory: { refinedMetal: 20 } });
      quotePurchase(w, { refinedMetal: 10 }, goodsData);
      expect(w.marketState.inventory.refinedMetal).toBe(20);
    });

    test('an empty list costs nothing and needs no market', () => {
      expect(quotePurchase({ marketState: null }, {}, goodsData))
        .toEqual({ success: true, total: 0, localTotal: 0, importTotal: 0, purchases: [] });
      expect(quotePurchase({ marketState: null }, undefined, goodsData).total).toBe(0);
    });

    test('imports the shortfall from the galaxy at 1.5x base value, rounded up (D-42)', () => {
      const w = createWorld({ productivity: { food: 8 }, inventory: { wheat: 3 } });
      const local = quote(createWorld({ productivity: { food: 8 }, inventory: { wheat: 3 } }), 'wheat', 3, 'buy', goodsData).total;
      const plan = quotePurchase(w, { wheat: 5 }, goodsData);

      expect(importUnitPrice(goodsData.wheat)).toBe(Math.ceil(goodsData.wheat.value * 1.5));
      expect(plan.purchases).toEqual([{
        goodName: 'wheat',
        quantity: 5,
        localQuantity: 3,
        localTotal: local,
        importedQuantity: 2,
        importTotal: 2 * importUnitPrice(goodsData.wheat),
        total: local + 2 * importUnitPrice(goodsData.wheat)
      }]);
      expect(plan.importTotal).toBe(2 * importUnitPrice(goodsData.wheat));
    });

    test('a world without a market imports everything', () => {
      const plan = quotePurchase({ marketState: null }, { refinedMetal: 4 }, goodsData);
      expect(plan).toEqual(expect.objectContaining({
        success: true,
        localTotal: 0,
        importTotal: 4 * importUnitPrice(goodsData.refinedMetal)
      }));
      expect(importUnitPrice(goodsData.refinedMetal, { pricing: { importPremium: 2 } })).toBe(2 * goodsData.refinedMetal.value);
    });

    test.each([
      [createWorld(), { metal: 1 }, { success: false, reason: 'unknown_good', vars: { goodName: 'metal' } }],
      [createWorld({ inventory: { wheat: 3 } }), { wheat: 1.5 }, { success: false, reason: 'invalid_quantity', vars: { goodName: 'wheat' } }]
    ])('refuses what it cannot price (%#)', (w, goods, expected) => {
      expect(quotePurchase(w, goods, goodsData)).toEqual(expected);
    });
  });

  describe('round trips (regression: trading back and forth never pays)', () => {
    const productivityLevels = [0, 1, 3, 5, 8, 10];
    const stockLevels = [0, 1, 5, 40, 250, 1200];

    /**
     * Trade `quantity` units in transactions of at most the trade limit, updating the world's stock.
     * @param {Object} world - World to trade with.
     * @param {string} goodName - Good id.
     * @param {number} quantity - Units in total.
     * @param {'buy'|'sell'} side - Trader's side.
     * @returns {number} Credits paid (buy) or received (sell).
     */
    function tradeInFullSizeSteps(world, goodName, quantity, side) {
      let credits = 0;
      let remaining = quantity;
      while (remaining > 0) {
        const size = Math.min(tradeLimit(pricingContext(world, goodName, goodsData)), remaining);
        const q = quote(world, goodName, size, side, goodsData, UNCAPPED);
        expect(q.success).toBe(true);
        credits += q.total;
        world.marketState.inventory[goodName] = q.stockAfter;
        remaining -= size;
      }
      return credits;
    }

    // Where ideal stock is 10 or more a round trip loses at least 11%. At the floor of 5 one unit moves the
    // price so far that the worst case (1 unit held, bought, then sold into the empty market) breaks even.
    test.each(Object.keys(goodsData))('%s: buying and selling straight back never pays, and loses 10% where ideal stock is 10+', (goodName) => {
      const category = goodsData[goodName].category;
      for (const rating of productivityLevels) {
        for (const stock of stockLevels.filter(level => level > 0)) {
          for (const quantity of [1, 7, stock]) {
            if (quantity > stock) continue;
            const world = createWorld({ productivity: { [category]: rating }, inventory: { [goodName]: stock } });
            const ideal = pricingContext(world, goodName, goodsData).idealStock;
            const paid = tradeInFullSizeSteps(world, goodName, quantity, 'buy');
            const received = tradeInFullSizeSteps(world, goodName, quantity, 'sell');
            expect(world.marketState.inventory[goodName]).toBe(stock);
            expect(received).toBeLessThanOrEqual(ideal >= 10 ? paid * 0.9 : paid);
          }
        }
      }
    });

    test.each(Object.keys(goodsData))('%s: selling and buying straight back never pays', (goodName) => {
      const category = goodsData[goodName].category;
      for (const rating of productivityLevels) {
        for (const stock of stockLevels) {
          for (const quantity of [1, 7, 60]) {
            const world = createWorld({ productivity: { [category]: rating }, inventory: { [goodName]: stock } });
            const received = tradeInFullSizeSteps(world, goodName, quantity, 'sell');
            const paid = tradeInFullSizeSteps(world, goodName, quantity, 'buy');
            expect(world.marketState.inventory[goodName] || 0).toBe(stock);
            expect(received).toBeLessThanOrEqual(paid);
          }
        }
      }
    });

    test('random trading that ends where it started never makes money', () => {
      // Deterministic pseudo-random sequence (LCG), so a failure always reproduces.
      let seed = 20261128;
      const next = () => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return seed / 2147483648;
      };

      const goods = ['wheat', 'water', 'refinedMetal', 'bread', 'plastics', 'electronics'].filter(name => goodsData[name]);
      for (let run = 0; run < 300; run++) {
        const goodName = goods[Math.floor(next() * goods.length)];
        const rating = productivityLevels[Math.floor(next() * productivityLevels.length)];
        const stock = stockLevels[Math.floor(next() * stockLevels.length)];
        const world = createWorld({
          productivity: { [goodsData[goodName].category]: rating },
          inventory: { [goodName]: stock }
        });

        let cash = 0;
        let held = 0;
        for (let step = 0; step < 40; step++) {
          const current = world.marketState.inventory[goodName] || 0;
          const side = next() < 0.5 ? 'buy' : 'sell';
          const limit = tradeLimit(pricingContext(world, goodName, goodsData));
          const max = side === 'buy' ? Math.min(limit, current) : Math.min(limit, held);
          if (max < 1) continue;
          const size = 1 + Math.floor(next() * max);
          const q = quote(world, goodName, size, side, goodsData, UNCAPPED);
          cash += side === 'buy' ? -q.total : q.total;
          held += side === 'buy' ? size : -size;
          world.marketState.inventory[goodName] = q.stockAfter;
        }

        // Unwind: sell back whatever is held, in full-size trades.
        cash += tradeInFullSizeSteps(world, goodName, held, 'sell');
        expect((world.marketState.inventory[goodName] || 0)).toBe(stock);
        expect(cash).toBeLessThanOrEqual(0);
      }
    });
  });
});
