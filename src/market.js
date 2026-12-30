const { createLogger } = require('./logger');
const { loadContent } = require('./contentCache');
const { loadGoods, goodMass } = require('./goods');
const { loadInternals } = require('./internals');
const { getLocalizedGameMessage } = require('./gameMessages');
const { quote } = require('./pricing');
const { REASONS } = require('./economy/money');

const logger = createLogger('Market');

/**
 * Market manager: stocks markets at the start of a game and carries out trades.
 * Every price comes from `quote()` in `src/pricing.js`, and every payment goes through the game's `Money`:
 * the player trades with the world's own wallet.
 */
class Market {
  /**
   * @param {Object} universe - Universe whose stellar objects hold the markets.
   * @param {Object} settings - Game settings (`data_directory`).
   * @param {Object} [internals=loadInternals()] - Parsed `data/game_internals.json` (pricing tuning).
   * @param {Function} [getMoney] - Returns the game's `Money`, which every trade pays through. A getter,
   *   because a loaded game replaces its `Money` after the market is built.
   * @param {Function} [getPriceIndex] - Returns the game's `PriceIndex` (M2.5); without one, goods sell at their value.
   * @example
   * const market = new Market(universe, settings, game.getInternals(), () => game.getMoney());
   */
  constructor(universe, settings, internals = loadInternals(), getMoney = () => null, getPriceIndex = () => null) {
    this.universe = universe;
    this.settings = settings;
    this.internals = internals;
    this.getMoney = getMoney;
    this.getPriceIndex = getPriceIndex;
  }

  /**
   * Active data directory.
   * @returns {string} Data directory path.
   * @example
   * loadGoods(market.getDataDirectory());
   */
  getDataDirectory() {
    return this.settings.data_directory || 'data/default/en-us';
  }

  /**
   * The goods catalog for this game (cached, read-only): goods.json with made goods' values derived from
   * their recipes under this game's internals (`src/goods.js`, D-90), and each good's `price` across the galaxy today
   * (`src/economy/priceIndex.js`, M2.5). Ask again after a day passes; don't keep it.
   * @returns {Object} Goods by id.
   * @example
   * const wheat = market.getGoodsData().wheat;
   */
  getGoodsData() {
    const catalog = loadGoods(this.getDataDirectory(), this.internals);
    return this.getPriceIndex()?.applyTo(catalog) ?? catalog;
  }

  /**
   * Resolve a `market.*` message from game_messages.json.
   * @param {string} key - Key under `market`.
   * @param {Object} [vars={}] - Token values.
   * @param {string} [fallback=''] - Text used if the key is missing.
   * @returns {string} Localized text.
   * @example
   * market.getMessage('no_market', {}, 'No market available at this location');
   */
  getMessage(key, vars = {}, fallback = '') {
    return getLocalizedGameMessage(this.getDataDirectory(), `market.${key}`, vars, fallback, { logger });
  }

  /**
   * Find a stellar object by id.
   * @param {number} stellarObjectId - Object id.
   * @returns {Object|undefined} The stellar object.
   * @example
   * const world = market.findStellarObject(3);
   */
  findStellarObject(stellarObjectId) {
    return this.universe.stellarObjects.find(obj => obj.id === stellarObjectId);
  }

  /**
   * Initialize market conditions across all systems
   */
  initializeMarkets() {
    const goodsData = this.getGoodsData();

    // Categorize goods dynamically based on their category field from goods.json
    const categorizeGoods = () => {
      const categories = {};

      Object.keys(goodsData).forEach(goodName => {
        const category = goodsData[goodName].category || 'general';
        if (!categories[category]) {
          categories[category] = [];
        }
        categories[category].push(goodName);
      });

      return categories;
    };

    const categories = categorizeGoods();

    // Populate markets for all stellar objects with market capability
    this.universe.stellarObjects.forEach(obj => {
      if (!obj.marketState) {
        return; // Skip objects without markets
      }

      // Initialize empty inventory and prices
      obj.marketState.inventory = {};
      obj.marketState.prices = {};

      // Determine which goods to stock based on productivity modifiers
      const stockGoods = (category, modifier) => {
        const goodsList = categories[category] || [];
        goodsList.forEach(goodName => {
          const goodType = goodsData[goodName].type;

          // Quantity based on productivity modifier (0-10 scale)
          // Higher modifier = more goods
          let baseQuantity = 0;
          if (goodType === 'raw') {
            baseQuantity = modifier * 50; // 0-500 units
          } else if (goodType === 'intermediate') {
            baseQuantity = modifier * 20; // 0-200 units
          } else if (goodType === 'finished') {
            baseQuantity = modifier * 10; // 0-100 units
          }

          // Add some randomness (±30%)
          const randomFactor = 0.7 + Math.random() * 0.6;
          const quantity = Math.floor(baseQuantity * randomFactor);

          if (quantity > 0) {
            obj.marketState.inventory[goodName] = quantity;
            // Prices will be calculated dynamically when accessed
          }
        });
      };

      // Stock goods based on all productivity modifiers dynamically
      // This ensures planets with any productivity modifier get their relevant goods
      Object.keys(obj.productivityModifiers).forEach(modifierKey => {
        const modifier = obj.productivityModifiers[modifierKey] || 0;
        stockGoods(modifierKey, modifier);
      });

      // Stock general category goods at moderate levels on all markets
      if (categories.general) {
        categories.general.forEach(goodName => {
          const goodType = goodsData[goodName].type;

          let baseQuantity = 0;
          if (goodType === 'raw') {
            baseQuantity = 100;
          } else if (goodType === 'intermediate') {
            baseQuantity = 50;
          } else if (goodType === 'finished') {
            baseQuantity = 25;
          }

          const randomFactor = 0.5 + Math.random();
          const quantity = Math.floor(baseQuantity * randomFactor);

          if (quantity > 0) {
            obj.marketState.inventory[goodName] = quantity;
            // Prices will be calculated dynamically when accessed
          }
        });
      }
    });
  }

  /**
   * Turn a pricing failure into a localized result for the renderer.
   * @param {{reason: string, vars: Object}} failure - From `quote()`.
   * @returns {{success: false, reason: string, message: string}} Failure result.
   */
  describeQuoteFailure(failure) {
    return { success: false, reason: failure.reason, message: this.getMessage(failure.reason, failure.vars, failure.reason) };
  }

  /**
   * Price an order at a stellar object without carrying it out.
   * @param {number} stellarObjectId - Object id.
   * @param {string} goodName - Good id.
   * @param {number} quantity - Units (a positive integer).
   * @param {'buy'|'sell'} side - The trader's side.
   * @returns {Object} The quote (see `quote()` in `src/pricing.js`), or
   *   `{ success: false, reason, message }` with a localized message.
   * @example
   * const q = market.quoteTrade(3, 'wheat', 10, 'buy');
   */
  quoteTrade(stellarObjectId, goodName, quantity, side) {
    const stellarObject = this.findStellarObject(stellarObjectId);
    if (!stellarObject) {
      return this.describeQuoteFailure({ reason: 'stellar_object_missing', vars: {} });
    }

    const result = quote(stellarObject, goodName, quantity, side, this.getGoodsData(), this.internals);
    return result.success ? result : this.describeQuoteFailure(result);
  }

  /**
   * Check the trader is docked at or landed on the market, then quote the order.
   * @param {Object} trader - Player with `dockedAt` / `landedOn`.
   * @param {number} stellarObjectId - Object id.
   * @param {string} goodName - Good id.
   * @param {number} quantity - Units.
   * @param {'buy'|'sell'} side - The trader's side.
   * @returns {{failure: Object}|{stellarObject: Object, quoted: Object}} A failure result, or the market
   *   and its quote.
   */
  prepareTrade(trader, stellarObjectId, goodName, quantity, side) {
    const stellarObject = this.findStellarObject(stellarObjectId);
    if (!stellarObject) {
      return { failure: this.describeQuoteFailure({ reason: 'stellar_object_missing', vars: {} }) };
    }
    if (trader.dockedAt !== stellarObjectId && trader.landedOn !== stellarObjectId) {
      return { failure: this.describeQuoteFailure({ reason: 'not_at_location', vars: {} }) };
    }

    const quoted = quote(stellarObject, goodName, quantity, side, this.getGoodsData(), this.internals);
    if (!quoted.success) {
      return { failure: this.describeQuoteFailure(quoted) };
    }
    return { stellarObject, quoted };
  }

  /**
   * Buy goods from the market the player is docked at or landed on: one transaction, at the current price.
   * @param {Object} player - The buyer.
   * @param {number} stellarObjectId - Object id.
   * @param {string} goodName - Good id.
   * @param {number} quantity - Units (a positive integer).
   * @returns {{success: boolean, reason?: string, message: string, total?: number}} Result.
   * @example
   * const result = market.buyGood(player, 3, 'wheat', 10);
   */
  buyGood(player, stellarObjectId, goodName, quantity) {
    const prepared = this.prepareTrade(player, stellarObjectId, goodName, quantity, 'buy');
    if (prepared.failure) return prepared.failure;
    const { stellarObject, quoted } = prepared;

    if (!player.canAfford(quoted.total)) {
      return this.describeQuoteFailure({ reason: 'insufficient_credits', vars: { total: quoted.total } });
    }

    const good = this.getGoodsData()[goodName];
    const cargoNeeded = this.calculateGoodMass(good, quantity);
    const availableSpace = this.cargoSpaceLeft(player);

    if (cargoNeeded > availableSpace) {
      return this.describeQuoteFailure({
        reason: 'insufficient_cargo_space',
        vars: { cargoNeeded: cargoNeeded.toFixed(2), availableSpace: availableSpace.toFixed(2) }
      });
    }

    if (!this.getMoney().transfer(player, stellarObject, quoted.total, REASONS.TRADE_PURCHASE).success) {
      return this.describeQuoteFailure({ reason: 'insufficient_credits', vars: { total: quoted.total } });
    }
    stellarObject.adjustMarketStock(goodName, -quantity);
    player.addCargo(goodName, quantity);

    return {
      success: true,
      total: quoted.total,
      message: this.getMessage('buy_success', {
        quantity, goodName: good.label || goodName, unitPrice: quoted.unitPrice, total: quoted.total
      })
    };
  }

  /**
   * Sell goods from the hold to the market the trader is docked at or landed on: one transaction, at the current
   * price, the world's wallet paying the payee. A world that can't afford the goods doesn't buy them (D-40).
   * @param {Object} trader - The trader whose hold the goods are in.
   * @param {number} stellarObjectId - Object id.
   * @param {string} goodName - Good id.
   * @param {number} quantity - Units (a positive integer).
   * @param {{available: number, remove: Function, payee: Object, reason: string, successKey: string,
   *   successVars?: Object}} from - Where the goods come from: units in the hold, how to take them out, who is
   *   paid and why, and the `market.*` message for success.
   * @returns {{success: boolean, reason?: string, message: string, total?: number}} Result.
   */
  sellFromHold(trader, stellarObjectId, goodName, quantity, from) {
    const prepared = this.prepareTrade(trader, stellarObjectId, goodName, quantity, 'sell');
    if (prepared.failure) return prepared.failure;
    const { stellarObject, quoted } = prepared;

    if (from.available < quantity) {
      return this.describeQuoteFailure({ reason: 'insufficient_cargo', vars: { available: from.available } });
    }

    const good = this.getGoodsData()[goodName];
    const paid = this.getMoney().transfer(stellarObject, from.payee, quoted.total, from.reason);
    if (!paid.success) {
      return this.describeQuoteFailure({
        reason: 'market_cannot_afford',
        vars: { objectName: stellarObject.name, total: quoted.total, available: paid.available }
      });
    }
    stellarObject.adjustMarketStock(goodName, quantity);
    from.remove();

    return {
      success: true,
      total: quoted.total,
      message: this.getMessage(from.successKey, {
        ...(from.successVars || {}),
        quantity, goodName: good.label || goodName, unitPrice: quoted.unitPrice, total: quoted.total
      })
    };
  }

  /**
   * Sell goods to the market the player is docked at or landed on: one transaction, at the current price.
   * @param {Object} player - The seller.
   * @param {number} stellarObjectId - Object id.
   * @param {string} goodName - Good id.
   * @param {number} quantity - Units (a positive integer).
   * @returns {{success: boolean, reason?: string, message: string, total?: number}} Result.
   * @example
   * const result = market.sellGood(player, 3, 'wheat', 10);
   */
  sellGood(player, stellarObjectId, goodName, quantity) {
    return this.sellFromHold(player, stellarObjectId, goodName, quantity, {
      available: player.getCargoQuantity(goodName),
      remove: () => player.removeCargo(goodName, quantity),
      payee: player,
      reason: REASONS.TRADE_SALE,
      successKey: 'sell_success'
    });
  }

  /**
   * Sell the company's goods from the player's hold (D-96) to the market the player is at: one transaction, at the
   * current price, the world's wallet paying the company (`company_cargo_sale`).
   * @param {Object} player - The player carrying the goods.
   * @param {Object} company - The player's company, which owns them and is paid.
   * @param {number} stellarObjectId - Object id.
   * @param {string} goodName - Good id.
   * @param {number} quantity - Units (a positive integer).
   * @returns {{success: boolean, reason?: string, message: string, total?: number}} Result.
   * @example
   * const result = market.sellCompanyCargo(player, company, 1, 'wheat', 60);
   */
  sellCompanyCargo(player, company, stellarObjectId, goodName, quantity) {
    return this.sellFromHold(player, stellarObjectId, goodName, quantity, {
      available: player.getCompanyCargoQuantity(goodName),
      remove: () => player.removeCompanyCargo(goodName, quantity),
      payee: company,
      reason: REASONS.COMPANY_CARGO_SALE,
      successKey: 'company_sell_success',
      successVars: { companyName: company.name }
    });
  }

  /**
   * Cargo mass of some units of a good, in tons.
   * @param {Object} good - Good definition with `finishedMass`.
   * @param {number} quantity - Units.
   * @returns {number} Tons.
   * @example
   * market.calculateGoodMass(goodsData.wheat, 10);
   */
  calculateGoodMass(good, quantity) {
    return goodMass(good, quantity);
  }

  /**
   * Calculate total cargo space used: the trader's own cargo, passengers, and the company's goods in the hold
   * (D-96).
   * @param {Object} player - The player whose cargo to calculate
   * @returns {number} Cargo space used in tons
   * @example
   * const used = market.calculateCargoUsed(player);
   */
  calculateCargoUsed(player) {
    let cargoUsed = 0;
    const goodsData = this.getGoodsData();

    for (const [goodName, quantity] of Object.entries(player.cargo)) {
      if (goodName === 'passengers') {
        cargoUsed += quantity / 10; // 10 people per ton
      } else {
        cargoUsed += this.calculateGoodMass(goodsData[goodName], quantity);
      }
    }
    for (const [goodName, quantity] of Object.entries(player.companyCargo || {})) {
      cargoUsed += this.calculateGoodMass(goodsData[goodName], quantity);
    }

    return cargoUsed;
  }

  /**
   * Tons the trader's hold can still take.
   * @param {Object} player - Trader with a `ship` from ships.json.
   * @returns {number} Tons, 0 or more.
   * @example
   * if (market.calculateGoodMass(goodsData.wheat, 60) > market.cargoSpaceLeft(player)) { ... }
   */
  cargoSpaceLeft(player) {
    const cargoCapacity = loadContent('ships', this.getDataDirectory())[player.ship]?.cargoCapacity || 0;
    return Math.max(0, cargoCapacity - this.calculateCargoUsed(player));
  }
}

module.exports = { Market };
