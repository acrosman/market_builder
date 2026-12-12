const fs = require('fs');
const path = require('path');
const { Market } = require('./market');
const { Player } = require('./player');
const { Money, REASONS } = require('./economy/money');
const { healthyWallet } = require('./economy/wallets');
const { giveCredits } = require('./testFixtures');

describe('Market Class', () => {
  /**
   * Helper function to create test market with stellar object
   */
  function createTestMarketSetup() {
    const { Universe, System } = require('./universe');
    const universe = new Universe();
    const system1 = new System(1, 'Test System');
    universe.systems.push(system1);

    // Create a stellar object with market capability
    const { StellarObject } = require('./stellarObject');
    const dataDir = 'data/default/en-us';
    const stellarObjectsData = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', dataDir, 'stellarObjects.json'), 'utf-8')
    );

    const planetData = stellarObjectsData.Planet;
    const stellarObject = new StellarObject(
      1,
      'Planet',
      'Earth-like',
      1,
      planetData,
      'Test Planet',
      dataDir
    );

    universe.stellarObjects.push(stellarObject);

    const settings = {
      starting_credits: 10000,
      initial_ship: 'Cargo Hauler',
      data_directory: dataDir
    };

    // Money as a game sets it up: the player's credits counted, the world's wallet at its healthy size.
    const money = new Money();
    const market = new Market(universe, settings, undefined, () => money);
    const player = new Player('Test Captain', settings);
    player.location = 1;
    player.landedOn = 1;
    money.recordOpeningBalance(player);
    giveCredits(stellarObject, healthyWallet(stellarObject), money);

    // Initialize markets
    market.initializeMarkets();

    // Override market inventory to control exact amounts for testing
    stellarObject.marketState.inventory = {
      wheat: 100,
      water: 50,
      bread: 20
    };
    stellarObject.marketState.prices = {
      wheat: 10,
      water: 8,
      bread: 40
    };

    return { market, player, stellarObject, universe, settings, money };
  }

  describe('initializeMarkets', () => {
    test('initializes markets for stellar objects with market capability', () => {
      const setup = createTestMarketSetup();
      const stellarObject = setup.stellarObject;

      expect(stellarObject.marketState).toBeDefined();
      expect(stellarObject.marketState.inventory).toBeDefined();
      expect(stellarObject.marketState.prices).toBeDefined();
    });
  });

  describe('buyGood', () => {
    test('successfully buys goods when all conditions are met', () => {
      const { market, player, stellarObject } = createTestMarketSetup();

      const result = market.buyGood(player, 1, 'wheat', 10);

      expect(result.success).toBe(true);
      expect(player.cargo.wheat).toBe(10);
      expect(stellarObject.marketState.inventory.wheat).toBe(90);
    });

    test('fails when stellar object not found', () => {
      const { market, player } = createTestMarketSetup();

      const result = market.buyGood(player, 999, 'wheat', 10);

      expect(result.success).toBe(false);
      expect(result.message).toBe('Stellar object not found');
    });

    test('fails when no market available', () => {
      const { Universe, System } = require('./universe');
      const universe = new Universe();
      const system1 = new System(1, 'Test System');
      universe.systems.push(system1);

      const { StellarObject } = require('./stellarObject');
      const dataDir = 'data/default/en-us';
      const stellarObjectsData = JSON.parse(
        fs.readFileSync(path.join(__dirname, '..', dataDir, 'stellarObjects.json'), 'utf-8')
      );

      // Create asteroid without market capability
      const asteroidData = stellarObjectsData.Asteroid;
      const asteroid = new StellarObject(
        2,
        'Asteroid',
        'Ice',
        1,
        asteroidData,
        'Test Asteroid',
        dataDir
      );
      asteroid.marketState = null; // No market

      universe.stellarObjects.push(asteroid);

      const settings = {
        starting_credits: 10000,
        initial_ship: 'Cargo Hauler',
        data_directory: dataDir
      };

      const market = new Market(universe, settings);
      const player = new Player('Test Captain', settings);
player.landedOn = 2;

      const result = market.buyGood(player, 2, 'wheat', 10);

      expect(result.success).toBe(false);
      expect(result.message).toBe('No market available at this location');
    });

    test('fails when insufficient goods available', () => {
      const { market, player } = createTestMarketSetup();

      const result = market.buyGood(player, 1, 'wheat', 200);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Only');
    });

    test('fails when insufficient credits', () => {
      const { market, player } = createTestMarketSetup();
      player.credits = 10; // Not enough for purchase

      const result = market.buyGood(player, 1, 'wheat', 30);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Insufficient credits');
    });

    test('fails when insufficient cargo space', () => {
      const { market, player } = createTestMarketSetup();
      // Fill cargo to near capacity
      player.cargo.wheat = 1000;

      const result = market.buyGood(player, 1, 'water', 30);

      expect(result.success).toBe(false);
      expect(result.message).toContain('Insufficient cargo space');
    });

    test('fails when good is unknown', () => {
      const { market, player } = createTestMarketSetup();

      const result = market.buyGood(player, 1, 'unknown_item', 10);

      expect(result.success).toBe(false);
      expect(result.message).toBe('Unknown good');
    });
  });

  describe('sellGood', () => {
    test('successfully sells goods when all conditions are met', () => {
      const { market, player, stellarObject } = createTestMarketSetup();
      player.cargo.wheat = 20;
      const initialCredits = player.credits;

      const result = market.sellGood(player, 1, 'wheat', 10);

      expect(result.success).toBe(true);
      expect(player.cargo.wheat).toBe(10);
      expect(player.credits).toBeGreaterThan(initialCredits);
      expect(stellarObject.marketState.inventory.wheat).toBe(110);
    });

    test('removes cargo entry when selling all units', () => {
      const { market, player } = createTestMarketSetup();
      player.cargo.wheat = 10;

      const result = market.sellGood(player, 1, 'wheat', 10);

      expect(result.success).toBe(true);
      expect(player.cargo.wheat).toBeUndefined();
    });

    test('fails when stellar object not found', () => {
      const { market, player } = createTestMarketSetup();
      player.cargo.wheat = 10;

      const result = market.sellGood(player, 999, 'wheat', 10);

      expect(result.success).toBe(false);
      expect(result.message).toBe('Stellar object not found');
    });

    test('fails when no market available', () => {
      const { Universe, System } = require('./universe');
      const universe = new Universe();
      const system1 = new System(1, 'Test System');
      universe.systems.push(system1);

      const { StellarObject } = require('./stellarObject');
      const dataDir = 'data/default/en-us';
      const stellarObjectsData = JSON.parse(
        fs.readFileSync(path.join(__dirname, '..', dataDir, 'stellarObjects.json'), 'utf-8')
      );

      const asteroidData = stellarObjectsData.Asteroid;
      const asteroid = new StellarObject(
        2,
        'Asteroid',
        'Ice',
        1,
        asteroidData,
        'Test Asteroid',
        dataDir
      );
      asteroid.marketState = null;

      universe.stellarObjects.push(asteroid);

      const settings = {
        starting_credits: 10000,
        initial_ship: 'Cargo Hauler',
        data_directory: dataDir
      };

      const market = new Market(universe, settings);
      const player = new Player('Test Captain', settings);
      player.landedOn = 2;
      player.cargo.wheat = 10;

      const result = market.sellGood(player, 2, 'wheat', 10);

      expect(result.success).toBe(false);
      expect(result.message).toBe('No market available at this location');
    });

    test('fails when player does not have enough goods', () => {
      const { market, player } = createTestMarketSetup();
      player.cargo.wheat = 5;

      const result = market.sellGood(player, 1, 'wheat', 10);

      expect(result.success).toBe(false);
      expect(result.message).toContain('You only have');
    });

    test('fails when player has no goods at all', () => {
      const { market, player } = createTestMarketSetup();

      const result = market.sellGood(player, 1, 'wheat', 10);

      expect(result.success).toBe(false);
      expect(result.message).toContain('You only have 0 units');
    });
  });

  describe('calculateCargoUsed', () => {
    test('calculates cargo for goods in metric tons', () => {
      const { market, player } = createTestMarketSetup();
      player.cargo.wheat = 10; // Wheat is measured in metric tons

      const cargoUsed = market.calculateCargoUsed(player);

      expect(cargoUsed).toBeGreaterThan(0);
    });

    test('calculates cargo for goods in kilograms', () => {
      const { market, player } = createTestMarketSetup();
      player.cargo.water = 10; // Water might be in kilograms

      const cargoUsed = market.calculateCargoUsed(player);

      expect(cargoUsed).toBeGreaterThan(0);
    });

    test('calculates cargo for passengers (10 per ton)', () => {
      const { market, player } = createTestMarketSetup();
      player.cargo.passengers = 100; // 100 passengers = 10 tons

      const cargoUsed = market.calculateCargoUsed(player);

      expect(cargoUsed).toBe(10);
    });

    test('calculates total cargo for mixed goods and passengers', () => {
      const { market, player } = createTestMarketSetup();
      player.cargo.wheat = 10;
      player.cargo.passengers = 50; // 5 tons

      const cargoUsed = market.calculateCargoUsed(player);

      expect(cargoUsed).toBeGreaterThan(5);
    });

    test('returns 0 for empty cargo', () => {
      const { market, player } = createTestMarketSetup();
      player.cargo = {};

      const cargoUsed = market.calculateCargoUsed(player);

      expect(cargoUsed).toBe(0);
    });

    test('handles unknown goods gracefully', () => {
      const { market, player } = createTestMarketSetup();
      player.cargo.unknown_good = 10;

      const cargoUsed = market.calculateCargoUsed(player);

      // Should not crash, might be 0 if good not found
      expect(typeof cargoUsed).toBe('number');
    });
  });

  describe('initializeMarkets (additional)', () => {
    test('skips stellar objects that have no market capability (line 40)', () => {
      const { market, universe } = createTestMarketSetup();
      // Add a non-market object directly (marketState = null)
      universe.stellarObjects.push({ id: 99, marketState: null, productivityModifiers: {} });

      expect(() => market.initializeMarkets()).not.toThrow();
    });
  });

  describe('buyGood (additional)', () => {
    test('fails when good exists in inventory but not in goods data (line 274)', () => {
      const { market, player, stellarObject } = createTestMarketSetup();
      // Put a fake good in inventory so availability check passes
      stellarObject.marketState.inventory['fake_good'] = 100;

      const result = market.buyGood(player, 1, 'fake_good', 5);

      expect(result.success).toBe(false);
      expect(result.message).toBe('Unknown good');
    });

    test('correctly calculates cargo for kilograms-unit goods (lines 282-283)', () => {
      const { market, player, stellarObject } = createTestMarketSetup();
      // yeast: kilograms, 10kg per unit
      stellarObject.marketState.inventory = { yeast: 100 };

      const result = market.buyGood(player, 1, 'yeast', 5);

      expect(result.success).toBe(true);
      expect(player.cargo.yeast).toBe(5);
    });
  });

  describe('calculateCargoUsed (additional)', () => {
    test('correctly calculates cargo for kilograms-unit goods (lines 366-367)', () => {
      const { market, player } = createTestMarketSetup();
      // yeast: kilograms, 10kg per unit; 5 units = 50kg = 0.05 metric tons
      player.cargo = { yeast: 5 };

      const cargoUsed = market.calculateCargoUsed(player);

      expect(cargoUsed).toBeCloseTo(0.05, 5);
    });
  });

  describe('quotes and trade rules', () => {
    test('quoteTrade returns the pricing quote for a known object', () => {
      const { market } = createTestMarketSetup();
      const q = market.quoteTrade(1, 'wheat', 10, 'buy');
      expect(q).toEqual(expect.objectContaining({ success: true, quantity: 10, side: 'buy', stockBefore: 100, stockAfter: 90 }));
      expect(q.total).toBeGreaterThan(0);
    });

    test('quoteTrade localizes failures', () => {
      const { market } = createTestMarketSetup();
      expect(market.quoteTrade(999, 'wheat', 1, 'buy'))
        .toEqual({ success: false, reason: 'stellar_object_missing', message: 'Stellar object not found' });
      expect(market.quoteTrade(1, 'wheat', 500, 'buy'))
        .toEqual({ success: false, reason: 'insufficient_stock', message: 'Only 100 units available' });
      expect(market.quoteTrade(1, 'wheat', -2, 'sell').message).toBe('Enter a whole number of units greater than 0');
    });

    test('a buy charges the quoted total and reports it', () => {
      const { market, player } = createTestMarketSetup();
      const before = player.credits;
      const { total } = market.quoteTrade(1, 'wheat', 10, 'buy');

      const { unitPrice } = market.quoteTrade(1, 'wheat', 10, 'buy');
      const result = market.buyGood(player, 1, 'wheat', 10);

      expect(result.total).toBe(total);
      expect(player.credits).toBe(before - total);
      expect(result.message).toBe(`Bought 10 units of Wheat at ${unitPrice} cr/unit for ${total} credits`);
    });

    test('a sale pays the quoted total and reports it', () => {
      const { market, player } = createTestMarketSetup();
      player.cargo.wheat = 10;
      const before = player.credits;
      const { total, unitPrice } = market.quoteTrade(1, 'wheat', 10, 'sell');

      const result = market.sellGood(player, 1, 'wheat', 10);

      expect(player.credits).toBe(before + total);
      expect(result.message).toBe(`Sold 10 units of Wheat at ${unitPrice} cr/unit for ${total} credits`);
    });

    test("trades pay the world's own wallet, and every credit stays accounted for (M1.2)", () => {
      const { market, player, stellarObject, money } = createTestMarketSetup();
      const wallet = stellarObject.getBalance();

      const bought = market.buyGood(player, 1, 'wheat', 5);
      expect(stellarObject.getBalance()).toBe(wallet + bought.total);
      const sold = market.sellGood(player, 1, 'wheat', 5);
      expect(stellarObject.getBalance()).toBe(wallet + bought.total - sold.total);

      expect(money.transferredByReason).toEqual({ trade_purchase: bought.total, trade_sale: sold.total });
      expect(money.audit({ all: [player, stellarObject] }).balanced).toBe(true);
    });

    test('a world that cannot afford the goods refuses to buy them, and nothing changes (D-40)', () => {
      const { market, player, stellarObject, money } = createTestMarketSetup();
      player.cargo.wheat = 10;
      // Leave the world 3 credits.
      money.transfer(stellarObject, player, stellarObject.getBalance() - 3, REASONS.TRADE_SALE);

      const result = market.sellGood(player, 1, 'wheat', 10);

      expect(result.success).toBe(false);
      expect(result.reason).toBe('market_cannot_afford');
      expect(result.message).toMatch(/^Test Planet's traders can't pay \d+ cr for that\. They have 3 cr\.$/);
      expect(player.cargo.wheat).toBe(10);
      expect(stellarObject.getBalance()).toBe(3);
      expect(stellarObject.marketState.inventory.wheat).toBe(100);
    });

    test('a full market refuses a sale past its stock cap, says how much room is left, and nothing changes (D-79)', () => {
      const { market, player, stellarObject, money } = createTestMarketSetup();
      const { pricingContext, marketRoom } = require('./pricing');
      const ctx = pricingContext(stellarObject, 'wheat', market.getGoodsData(), market.internals);
      // Leave room for 4 more units.
      stellarObject.adjustMarketStock('wheat', marketRoom(ctx, 100, market.internals) - 4);
      const stock = stellarObject.marketState.inventory.wheat;
      const wallet = stellarObject.getBalance();
      player.cargo.wheat = 10;

      const result = market.sellGood(player, 1, 'wheat', 10);

      expect(result).toEqual({
        success: false,
        reason: 'market_full',
        message: 'This market is full: it will buy at most 4 more units of that'
      });
      expect(player.cargo.wheat).toBe(10);
      expect(stellarObject.marketState.inventory.wheat).toBe(stock);
      expect(stellarObject.getBalance()).toBe(wallet);
      expect(market.sellGood(player, 1, 'wheat', 4).success).toBe(true);
      expect(money.audit({ all: [player, stellarObject] }).balanced).toBe(true);
    });

    test('a thin wallet lowers what the market pays, but never what it charges (D-40)', () => {
      const { market, stellarObject, money, player } = createTestMarketSetup();
      const fullSell = market.quoteTrade(1, 'wheat', 1, 'sell').unitPrice;
      const fullBuy = market.quoteTrade(1, 'wheat', 1, 'buy').unitPrice;
      // Leave a tenth of the healthy wallet: a fifth of the full-price level, so about a fifth of the price.
      money.transfer(stellarObject, player, stellarObject.getBalance() - Math.round(healthyWallet(stellarObject) / 10), REASONS.TRADE_SALE);

      expect(market.quoteTrade(1, 'wheat', 1, 'sell').unitPrice).toBeLessThan(fullSell);
      expect(market.quoteTrade(1, 'wheat', 1, 'buy').unitPrice).toBe(fullBuy);
    });

    test('buying the whole stock removes the good from the market', () => {
      const { market, player, stellarObject } = createTestMarketSetup();
      player.credits = 1_000_000;
      stellarObject.marketState.inventory.bread = 5;

      expect(market.buyGood(player, 1, 'bread', 5).success).toBe(true);
      expect(stellarObject.marketState.inventory).not.toHaveProperty('bread');
    });

    test.each(['buyGood', 'sellGood'])('%s is refused when the player is not at the market', (method) => {
      const { market, player } = createTestMarketSetup();
      player.landedOn = null;
      player.cargo.wheat = 10;

      const result = market[method](player, 1, 'wheat', 5);

      expect(result).toEqual({ success: false, reason: 'not_at_location', message: 'You must be docked or landed here to trade' });
    });

    test('a player docked at a station can trade there', () => {
      const { market, player } = createTestMarketSetup();
      player.landedOn = null;
      player.dockedAt = 1;

      expect(market.buyGood(player, 1, 'wheat', 5).success).toBe(true);
    });

    test('a fractional quantity is refused before anything moves', () => {
      const { market, player, stellarObject } = createTestMarketSetup();
      const before = player.credits;

      const result = market.buyGood(player, 1, 'wheat', 2.5);

      expect(result.reason).toBe('invalid_quantity');
      expect(player.credits).toBe(before);
      expect(stellarObject.getMarketStock('wheat')).toBe(100);
    });

    test('a trade over the per-transaction limit is refused with the limit', () => {
      const { market, player, stellarObject } = createTestMarketSetup();
      const { pricingContext, tradeLimit } = require('./pricing');
      // Ideal stock sets the limit.
      const limit = tradeLimit(pricingContext(stellarObject, 'wheat', market.getGoodsData(), market.internals),
        market.internals);
      // Keep the stock above the limit so the limit, not the stock, refuses the trade.
      stellarObject.adjustMarketStock('wheat', limit);

      const result = market.buyGood(player, 1, 'wheat', limit + 1);

      expect(result).toEqual({
        success: false,
        reason: 'exceeds_trade_limit',
        message: `This market trades at most ${limit} units per transaction`
      });
    });

    test('regression: buying out a good and selling it straight back loses money', () => {
      const { market, player } = createTestMarketSetup();
      player.credits = 1_000_000;
      const before = player.credits;
      let paid = 0;
      let received = 0;

      for (let i = 0; i < 3; i++) paid += market.buyGood(player, 1, 'wheat', 33).total;
      for (let i = 0; i < 3; i++) received += market.sellGood(player, 1, 'wheat', 33).total;

      expect(received).toBeLessThanOrEqual(paid * 0.9);
      expect(before - player.credits).toBe(paid - received);
    });
  });
});
