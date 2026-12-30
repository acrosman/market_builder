/**
 * Market pricing: one context per world and good, an unrounded price per unit, and quotes for whole
 * transactions.
 *
 * Every trade path prices through `quote()`. A market agrees one flat unit price for the whole transaction,
 * set by its stock before the trade; the price moves only after the trade. Buying 10 units twice
 * therefore costs more than buying 20 at once.
 *
 * Flat pricing alone would let a trader buy out a market cheaply and sell straight back into the emptied
 * market dearly. Three properties stop round trips paying:
 * - The buy price never rises as stock rises, and the sell price is the buy price times a sell ratio of at
 *   most `MAX_SELL_RATIO` (times a wallet factor of at most 1).
 * - One transaction trades at most `tradeLimit()` units: `pricing.tradeLimitShare` of ideal stock, at
 *   least 1. So no single trade moves the price far.
 * - Unit prices round to whole credits in the market's favour (buys up, sells down), so the total is exactly
 *   quantity × unit price.
 * A market also stops buying a good once its stock reaches `pricing.stockCapMultiple` × ideal stock
 * (`marketRoom()`, D-79), so goods nobody takes away don't drain a world's wallet at the bottom of the curve.
 * The round-trip tests in `src/pricing.test.js` check this.
 *
 * Pure functions: no I/O, no mutation. Callers pass the goods data and internals.
 */

/** Highest share of the buy price a market ever pays a seller. The round-trip guarantee depends on it. */
const MAX_SELL_RATIO = 0.8;

/** Used when `game_internals.json` has no `pricing` block. Keep in step with that file. */
const { walletFactor } = require('./economy/wallets');
const { dailyDemand, factoryDailyDemand, getDemandTuning } = require('./economy/demand');

const DEFAULT_PRICING_TUNING = Object.freeze({
  idealStockFloor: 5,
  tradeLimitShare: 0.1,
  importPremium: 1.5,
  stockCapMultiple: 3
});

/** Absorbs floating-point noise before rounding (e.g. 3.9999999 credits is 4). */
const ROUNDING_EPSILON = 1e-9;

/**
 * Read the pricing tuning block, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{idealStockFloor: number, tradeLimitShare: number, importPremium: number,
 *   stockCapMultiple: number}} Pricing tuning.
 * @example
 * const { idealStockFloor } = getPricingTuning(game.getInternals());
 */
function getPricingTuning(internals = {}) {
  const block = internals?.pricing || {};
  return {
    // Ideal stock divides the stock level, so it must stay above 0.
    idealStockFloor: Number.isFinite(block.idealStockFloor) && block.idealStockFloor > 0
      ? block.idealStockFloor
      : DEFAULT_PRICING_TUNING.idealStockFloor,
    // Above 0.2 a round trip can break even or pay; the round-trip tests fail if the default allows it.
    tradeLimitShare: Number.isFinite(block.tradeLimitShare) && block.tradeLimitShare > 0 && block.tradeLimitShare <= 1
      ? block.tradeLimitShare
      : DEFAULT_PRICING_TUNING.tradeLimitShare,
    // Imports must cost at least the good's value, or importing would undercut every local market.
    importPremium: Number.isFinite(block.importPremium) && block.importPremium >= 1
      ? block.importPremium
      : DEFAULT_PRICING_TUNING.importPremium,
    // Below ideal stock a market would refuse goods it is short of.
    stockCapMultiple: Number.isFinite(block.stockCapMultiple) && block.stockCapMultiple >= 1
      ? block.stockCapMultiple
      : DEFAULT_PRICING_TUNING.stockCapMultiple
  };
}

/**
 * Stock level a world's market aims for, before the floor. General and military goods use fixed levels;
 * category goods scale with the world's productivity in that category.
 * @param {Object} good - Good definition from goods.json.
 * @param {number} productivityModifier - The world's 0-10 rating for the good's category.
 * @returns {number} Ideal stock from productivity alone.
 * @example
 * productivityIdealStock({ category: 'food', type: 'raw' }, 8); // 400
 */
function productivityIdealStock(good, productivityModifier) {
  if (good.category === 'general' || good.category === 'military') {
    if (good.type === 'raw') return 100;
    if (good.type === 'intermediate') return 50;
    return 25;
  }
  if (good.type === 'raw') return productivityModifier * 50;
  if (good.type === 'intermediate') return productivityModifier * 20;
  return productivityModifier * 10;
}

/**
 * Price multiplier from the world's ability to make the good. Good local production makes it cheaper;
 * none means it is imported. General and military goods are unaffected.
 * @param {Object} good - Good definition.
 * @param {number} productivityModifier - The world's 0-10 rating for the good's category.
 * @returns {number} Multiplier between 0.7 and 1.5.
 * @example
 * productionFactorFor({ category: 'food' }, 8); // 0.7
 */
function productionFactorFor(good, productivityModifier) {
  if (good.category === 'general' || good.category === 'military') return 1.0;
  if (productivityModifier >= 8) return 0.7;
  if (productivityModifier >= 6) return 0.85;
  if (productivityModifier >= 4) return 1.0;
  if (productivityModifier >= 2) return 1.15;
  if (productivityModifier > 0) return 1.3;
  return 1.5;
}

/**
 * The stock a world's market aims for: the largest of the productivity term, `demand.idealStockDays` days of the daily
 * demand for the good (the population's basket plus what the world's Factories use, M2.3), and
 * `pricing.idealStockFloor`.
 * @param {Object} stellarObject - World with `productivityModifiers` and `population`.
 * @param {string} goodName - Good id, in the catalog.
 * @param {Object} goodsData - The goods catalog.
 * @param {Object} [internals={}] - Parsed game_internals.json.
 * @param {Object} [options] - What to count.
 * @param {boolean} [options.factories=true] - Whether the world's Factories count.
 * @returns {number} Units, unrounded.
 * @example
 * marketIdealStock(farmWorld, 'bread', goodsData, internals); // about 650
 */
function marketIdealStock(stellarObject, goodName, goodsData, internals = {}, { factories = true } = {}) {
  const good = goodsData[goodName];
  const demand = dailyDemand(stellarObject, goodName, internals) +
    (factories ? factoryDailyDemand(stellarObject, good, internals) : 0);
  return Math.max(productivityIdealStock(good, stellarObject?.productivityModifiers?.[good.category] || 0),
    getDemandTuning(internals).idealStockDays * demand, getPricingTuning(internals).idealStockFloor);
}

/**
 * A good's price across the galaxy, which every price starts from: `price` in a game's catalog, moved daily by the
 * price index (M2.5, src/economy/priceIndex.js), or its value in a catalog no game has priced.
 * @param {Object} good - Catalog entry.
 * @returns {number} Credits, unrounded.
 * @example
 * galaxyPrice({ value: 46, price: 42.3 }); // 42.3
 */
function galaxyPrice(good) {
  return good.price ?? good.value;
}

/**
 * Everything about a world and good that a price depends on, apart from the stock level.
 * @param {Object} stellarObject - World with `productivityModifiers` and `population`.
 * @param {string} goodName - Good id.
 * @param {Object} goodsData - Parsed goods.json.
 * @param {Object} [internals={}] - Parsed game_internals.json.
 * @returns {{base: number, idealStock: number, productionFactor: number, walletFactor: number}|null}
 *   Pricing context, or null for an unknown good.
 * @example
 * const ctx = pricingContext(world, 'wheat', goodsData, internals);
 */
function pricingContext(stellarObject, goodName, goodsData, internals = {}) {
  const good = goodsData?.[goodName];
  if (!good) return null;

  const productivityModifier = stellarObject?.productivityModifiers?.[good.category] || 0;

  return {
    base: galaxyPrice(good),
    idealStock: marketIdealStock(stellarObject, goodName, goodsData, internals),
    productionFactor: productionFactorFor(good, productivityModifier),
    // A thin wallet lowers what the market pays sellers (D-40). Always <= 1, which round trips rely on.
    walletFactor: walletFactor(stellarObject, internals)
  };
}

/**
 * Buy-price multiplier from stock against ideal stock: 2.0 when empty, 1.0 at ideal, falling to 0.6 when
 * heavily oversupplied. Continuous and never rising as stock rises.
 * @param {number} stockRatio - Stock divided by ideal stock (>= 0).
 * @returns {number} Supply multiplier.
 * @example
 * supplyFactor(1); // 1.0
 */
function supplyFactor(stockRatio) {
  if (stockRatio < 0.25) return 2.0 - (stockRatio * 2);
  if (stockRatio < 0.5) return 1.5 - ((stockRatio - 0.25) * 1.0);
  if (stockRatio < 1.0) return 1.25 - ((stockRatio - 0.5) * 0.5);
  if (stockRatio < 2.0) return 1.0 - ((stockRatio - 1.0) * 0.2);
  return Math.max(0.6, 0.8 - ((stockRatio - 2.0) * 0.1));
}

/**
 * Share of the buy price paid to a seller: `MAX_SELL_RATIO` (0.8) when the market is empty, falling to
 * 0.5 when it is heavily oversupplied. Continuous and never rising as stock rises.
 * @param {number} stockRatio - Stock divided by ideal stock (>= 0).
 * @returns {number} Sell ratio.
 * @example
 * sellRatio(0); // 0.8
 */
function sellRatio(stockRatio) {
  if (stockRatio < 0.5) return MAX_SELL_RATIO - (stockRatio * 0.2);
  if (stockRatio < 1.0) return 0.7 - ((stockRatio - 0.5) * 0.1);
  if (stockRatio < 2.0) return 0.65 - ((stockRatio - 1.0) * 0.1);
  return Math.max(0.5, 0.55 - ((stockRatio - 2.0) * 0.025));
}

/**
 * Unrounded price of one unit at a given stock level.
 * @param {number} stock - Stock level the unit is priced at.
 * @param {Object} ctx - From `pricingContext()`.
 * @param {'buy'|'sell'} side - 'buy' is the trader buying from the market; 'sell' is the trader selling.
 * @returns {number} Price per unit, unrounded.
 * @example
 * unitPrice(100, ctx, 'buy');
 */
function unitPrice(stock, ctx, side) {
  const stockRatio = Math.max(0, stock) / ctx.idealStock;
  const buyPrice = ctx.base * supplyFactor(stockRatio) * ctx.productionFactor;
  if (side === 'sell') {
    return buyPrice * sellRatio(stockRatio) * Math.min(1, ctx.walletFactor);
  }
  return buyPrice;
}

/**
 * Most units one transaction may trade at this world: `tradeLimitShare` of ideal stock, at least 1.
 * @param {Object} ctx - From `pricingContext()`.
 * @param {Object} [internals={}] - Parsed game_internals.json.
 * @returns {number} Unit limit per transaction.
 * @example
 * tradeLimit({ idealStock: 400 }, internals); // 40
 */
function tradeLimit(ctx, internals = {}) {
  const { tradeLimitShare } = getPricingTuning(internals);
  return Math.max(1, Math.floor(tradeLimitShare * ctx.idealStock + ROUNDING_EPSILON));
}

/**
 * Units a market will still buy of a good before its stock reaches the cap, `stockCapMultiple` × ideal stock
 * (D-79). 0 once the market is full; it buys nothing more until stock falls.
 * @param {Object} ctx - From `pricingContext()`.
 * @param {number} stock - The market's stock of the good now.
 * @param {Object} [internals={}] - Parsed game_internals.json.
 * @returns {number} Whole units, 0 or more.
 * @example
 * marketRoom({ idealStock: 500 }, 1400, internals); // 100
 */
function marketRoom(ctx, stock, internals = {}) {
  const { stockCapMultiple } = getPricingTuning(internals);
  return Math.max(0, Math.floor((stockCapMultiple * ctx.idealStock) - Math.max(0, stock) + ROUNDING_EPSILON));
}

/**
 * Round a unit price to whole credits in the market's favour: buys up, sells down. Never below 1 credit,
 * so no good is ever given away or bought for nothing. (A buy rounds up, so it is already at least 1; a
 * sell price of 1 is never more than the buy price, so the floor can't make round trips pay.)
 * @param {number} price - Unrounded unit price.
 * @param {'buy'|'sell'} side - Trader's side.
 * @returns {number} Price in whole credits, at least 1.
 * @example
 * toWholeCredits(3.4481, 'buy'); // 4
 * toWholeCredits(3.4481, 'sell'); // 3
 */
function toWholeCredits(price, side) {
  const rounded = side === 'buy'
    ? Math.ceil(price - ROUNDING_EPSILON)
    : Math.floor(price + ROUNDING_EPSILON);
  return Math.max(1, rounded);
}

/**
 * Price one transaction of `quantity` units at the market's current price.
 *
 * Every unit costs the same: the unit price at the stock before the trade, in whole credits (buys
 * rounded up, sells down). The total is exactly quantity × unit price. The stock, and so the next
 * transaction's price, changes only once the trade is made.
 * @param {Object} stellarObject - World with `marketState.inventory` and `productivityModifiers`.
 * @param {string} goodName - Good id.
 * @param {number} quantity - Units to trade (a positive integer, at most the trade limit).
 * @param {'buy'|'sell'} side - Trader's side.
 * @param {Object} goodsData - Parsed goods.json.
 * @param {Object} [internals={}] - Parsed game_internals.json.
 * @returns {Object} `{ success: true, goodName, side, quantity, unitPrice, total, tradeLimit, stockBefore,
 *   stockAfter }` with `unitPrice` and `total` in whole credits, or `{ success: false, reason, vars }` where
 *   reason is one of `invalid_side`, `invalid_quantity`, `no_market`, `unknown_good`,
 *   `insufficient_stock` (vars: `{ available }`), `market_full` (selling more than `marketRoom()`; vars:
 *   `{ room }`), `exceeds_trade_limit` (vars: `{ limit }`).
 * @example
 * const q = quote(world, 'wheat', 10, 'buy', goodsData, internals);
 * if (q.success) console.log(q.unitPrice, q.total);
 */
function quote(stellarObject, goodName, quantity, side, goodsData, internals = {}) {
  if (side !== 'buy' && side !== 'sell') {
    return { success: false, reason: 'invalid_side', vars: {} };
  }
  if (!Number.isInteger(quantity) || quantity <= 0) {
    return { success: false, reason: 'invalid_quantity', vars: {} };
  }
  if (!stellarObject?.marketState) {
    return { success: false, reason: 'no_market', vars: {} };
  }

  const ctx = pricingContext(stellarObject, goodName, goodsData, internals);
  if (!ctx) {
    return { success: false, reason: 'unknown_good', vars: {} };
  }

  const stockBefore = stellarObject.marketState.inventory?.[goodName] || 0;
  if (side === 'buy' && quantity > stockBefore) {
    return { success: false, reason: 'insufficient_stock', vars: { available: stockBefore } };
  }
  if (side === 'sell') {
    const room = marketRoom(ctx, stockBefore, internals);
    if (quantity > room) {
      return { success: false, reason: 'market_full', vars: { room } };
    }
  }

  const limit = tradeLimit(ctx, internals);
  if (quantity > limit) {
    return { success: false, reason: 'exceeds_trade_limit', vars: { limit } };
  }

  const price = toWholeCredits(unitPrice(stockBefore, ctx, side), side);

  return {
    success: true,
    goodName,
    side,
    quantity,
    unitPrice: price,
    total: price * quantity,
    tradeLimit: limit,
    stockBefore,
    stockAfter: side === 'buy' ? stockBefore - quantity : stockBefore + quantity
  };
}

/**
 * Price of one unit imported from the wider galaxy: `importPremium` × the good's galaxy price, rounded up to
 * whole credits (D-42). Construction imports what the local market can't supply.
 * @param {Object} good - Good definition.
 * @param {Object} [internals={}] - Parsed game_internals.json.
 * @returns {number} Whole credits per unit.
 * @example
 * importUnitPrice(goodsData.refinedMetal, internals); // 135
 */
function importUnitPrice(good, internals = {}) {
  const { importPremium } = getPricingTuning(internals);
  return Math.ceil(galaxyPrice(good) * importPremium - ROUNDING_EPSILON);
}

/**
 * Price buying several goods for a world: as much as its own market holds, in as many transactions as the
 * per-trade limit needs (each priced at the stock the last one left, exactly as a trader buying them one
 * trade after another would pay), and the shortfall imported from the galaxy at `importUnitPrice()`. A world
 * without a market imports everything. Construction uses this for its build-cost goods.
 * @param {Object} stellarObject - World with `marketState.inventory` and `productivityModifiers`.
 * @param {Object<string, number>} goods - Units wanted, by good id. Each a positive integer.
 * @param {Object} goodsData - Parsed goods.json.
 * @param {Object} [internals={}] - Parsed game_internals.json.
 * @returns {Object} `{ success: true, total, localTotal, importTotal, purchases }`, where each purchase is
 *   `{ goodName, quantity, localQuantity, localTotal, importedQuantity, importTotal, total }`; or
 *   `{ success: false, reason, vars }` where reason is `invalid_quantity` or `unknown_good` (vars:
 *   `{ goodName }`). Never changes the world.
 * @example
 * const plan = quotePurchase(world, { refinedMetal: 10 }, goodsData, internals);
 * if (plan.success) console.log(plan.localTotal, plan.importTotal);
 */
function quotePurchase(stellarObject, goods, goodsData, internals = {}) {
  // Price against a copy of the stock, so each transaction sees what the last one left.
  const inventory = { ...(stellarObject?.marketState?.inventory || {}) };
  const hasMarket = Boolean(stellarObject?.marketState);
  const scratchWorld = {
    productivityModifiers: stellarObject?.productivityModifiers,
    population: stellarObject?.population,
    marketState: { inventory }
  };
  const purchases = [];
  let localTotal = 0;
  let importTotal = 0;

  for (const [goodName, quantity] of Object.entries(goods || {})) {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      return { success: false, reason: 'invalid_quantity', vars: { goodName } };
    }
    const ctx = pricingContext(scratchWorld, goodName, goodsData, internals);
    if (!ctx) {
      return { success: false, reason: 'unknown_good', vars: { goodName } };
    }

    const localQuantity = hasMarket ? Math.min(quantity, Math.max(0, inventory[goodName] || 0)) : 0;
    const limit = tradeLimit(ctx, internals);
    let goodLocalTotal = 0;
    for (let remaining = localQuantity; remaining > 0;) {
      const size = Math.min(limit, remaining);
      const transaction = quote(scratchWorld, goodName, size, 'buy', goodsData, internals);
      goodLocalTotal += transaction.total;
      inventory[goodName] = transaction.stockAfter;
      remaining -= size;
    }

    const importedQuantity = quantity - localQuantity;
    const goodImportTotal = importedQuantity * importUnitPrice(goodsData[goodName], internals);
    purchases.push({
      goodName,
      quantity,
      localQuantity,
      localTotal: goodLocalTotal,
      importedQuantity,
      importTotal: goodImportTotal,
      total: goodLocalTotal + goodImportTotal
    });
    localTotal += goodLocalTotal;
    importTotal += goodImportTotal;
  }

  return { success: true, total: localTotal + importTotal, localTotal, importTotal, purchases };
}

module.exports = {
  MAX_SELL_RATIO,
  DEFAULT_PRICING_TUNING,
  getPricingTuning,
  marketIdealStock,
  galaxyPrice,
  pricingContext,
  productionFactorFor,
  supplyFactor,
  sellRatio,
  unitPrice,
  tradeLimit,
  marketRoom,
  toWholeCredits,
  quote,
  importUnitPrice,
  quotePurchase
};
