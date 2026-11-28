const { loadContent } = require('./contentCache');
const {
  MAX_SELL_RATIO,
  DEFAULT_PRICING_TUNING,
  getPricingTuning,
  pricingContext,
  supplyFactor,
  sellRatio,
  unitPrice,
  quote
} = require('./pricing');

const goodsData = loadContent('goods', 'data/default/en-us');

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
      expect(getPricingTuning({ pricing: { idealStockFloor: 12, quoteMaxEvaluations: 0 } }))
        .toEqual({ idealStockFloor: 12, quoteMaxEvaluations: DEFAULT_PRICING_TUNING.quoteMaxEvaluations });
      expect(getPricingTuning({ pricing: { idealStockFloor: 'x', quoteMaxEvaluations: 7 } }))
        .toEqual({ idealStockFloor: DEFAULT_PRICING_TUNING.idealStockFloor, quoteMaxEvaluations: 7 });
      expect(getPricingTuning({ pricing: { idealStockFloor: 0 } }).idealStockFloor)
        .toBe(DEFAULT_PRICING_TUNING.idealStockFloor);
    });

    test('the shipped game_internals.json matches the code defaults', () => {
      const internals = loadContent('game_internals', 'data');
      expect(getPricingTuning(internals)).toEqual(DEFAULT_PRICING_TUNING);
      expect(internals.pricing.comment).toEqual(expect.objectContaining({
        idealStockFloor: expect.any(String),
        quoteMaxEvaluations: expect.any(String)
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

    test('a single unit costs its unit price, rounded up', () => {
      const w = world();
      const ctx = pricingContext(w, 'wheat', goodsData);
      const q = quote(w, 'wheat', 1, 'buy', goodsData);
      expect(q).toEqual(expect.objectContaining({
        success: true, quantity: 1, total: Math.ceil(unitPrice(400, ctx, 'buy')), stockBefore: 400, stockAfter: 399
      }));
    });

    test('a single sold unit pays its unit price, rounded down', () => {
      const w = world();
      const ctx = pricingContext(w, 'wheat', goodsData);
      const q = quote(w, 'wheat', 1, 'sell', goodsData);
      expect(q.total).toBe(Math.floor(unitPrice(401, ctx, 'sell')));
      expect(q.stockAfter).toBe(401);
    });

    test('large orders slip: each extra unit bought costs more, each extra unit sold pays less', () => {
      const w = world();
      expect(quote(w, 'wheat', 300, 'buy', goodsData).averagePrice)
        .toBeGreaterThan(quote(w, 'wheat', 1, 'buy', goodsData).averagePrice);
      // Compare against 10 units: a single unit's total is rounded down to a whole credit.
      expect(quote(w, 'wheat', 300, 'sell', goodsData).averagePrice)
        .toBeLessThan(quote(w, 'wheat', 10, 'sell', goodsData).averagePrice);
    });

    test('no flat price: a world that cannot make a good still charges more as its stock runs down', () => {
      const w = createWorld({ inventory: { wheat: 50 } });
      expect(quote(w, 'wheat', 50, 'buy', goodsData).averagePrice)
        .toBeGreaterThan(quote(w, 'wheat', 1, 'buy', goodsData).averagePrice);
    });

    test('selling into an empty market pays more than 0', () => {
      expect(quote(createWorld(), 'wheat', 1, 'sell', goodsData).total).toBeGreaterThan(0);
    });

    test('chunking only ever favours the market', () => {
      const exact = { pricing: { quoteMaxEvaluations: 1_000_000 } };
      const coarse = { pricing: { quoteMaxEvaluations: 7 } };
      const w = world();
      expect(quote(w, 'wheat', 350, 'buy', goodsData, coarse).total)
        .toBeGreaterThanOrEqual(quote(w, 'wheat', 350, 'buy', goodsData, exact).total);
      expect(quote(w, 'wheat', 350, 'sell', goodsData, coarse).total)
        .toBeLessThanOrEqual(quote(w, 'wheat', 350, 'sell', goodsData, exact).total);
    });

    test('a 100-chunk quote stays within 2% of the exact unit-by-unit total', () => {
      const exact = quote(world(), 'wheat', 400, 'buy', goodsData, { pricing: { quoteMaxEvaluations: 1_000_000 } });
      const chunked = quote(world(), 'wheat', 400, 'buy', goodsData);
      expect(chunked.total / exact.total).toBeLessThan(1.02);
    });

    test('does not change the world', () => {
      const w = world();
      quote(w, 'wheat', 100, 'buy', goodsData);
      expect(w.marketState.inventory.wheat).toBe(400);
    });
  });

  describe('round trip (regression: buying and selling straight back loses at least 20%)', () => {
    const productivityLevels = [0, 1, 3, 5, 8, 10];
    const stockLevels = [1, 5, 40, 250, 1200];
    const quantities = [1, 3, 17, 100, 1000];

    test.each(Object.keys(goodsData))('%s', (goodName) => {
      const category = goodsData[goodName].category;
      let checked = 0;

      for (const rating of productivityLevels) {
        for (const stock of stockLevels) {
          for (const quantity of quantities.filter(q => q <= stock)) {
            const world = createWorld({ productivity: { [category]: rating }, inventory: { [goodName]: stock } });
            const bought = quote(world, goodName, quantity, 'buy', goodsData);
            world.marketState.inventory[goodName] = bought.stockAfter;
            const sold = quote(world, goodName, quantity, 'sell', goodsData);

            expect(sold.stockAfter).toBe(stock);
            expect(sold.total).toBeLessThanOrEqual(bought.total * (1 - 0.2));
            checked++;
          }
        }
      }

      expect(checked).toBeGreaterThan(0);
    });
  });
});
