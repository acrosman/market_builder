const { StellarObject } = require('./stellarObject');

describe('StellarObject', () => {
  let mockTypeDetails;
  let mockBuildingsData;

  beforeEach(() => {
    // Mock stellarObjects.json structure
    mockTypeDetails = {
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
          productivityModifiers: {
            metal: 5,
            food: 7,
            chemicals: 6,
            energy: 8
          }
        }
      }
    };

    // Mock buildings.json structure
    mockBuildingsData = {
      'Shield Generator': {
        buildCost: { ticks: 10, credits: 1000 },
        isShieldGenerator: true,
        shieldsMaxCharge: 1000,
        shieldsChargeRate: 10
      },
      'Cannon': {
        buildCost: { ticks: 8, credits: 800 },
        isCannon: true,
        cannonBurstOutput: [50, 100]
      },
      'Mine': {
        label: 'Mine',
        buildCost: { ticks: 10, credits: 500, goods: { refinedMetal: 10 } },
        mining: 5
      },
      'Bank': {
        buildable: false,
        buildCost: { ticks: 15, credits: 5000 },
        bankLoans: 6
      },
      'Warehouse': {
        buildCost: { ticks: 5, credits: 500 },
        storage: 10000
      }
    };
  });

  describe('constructor', () => {
    test('should create a stellar object with basic properties', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      expect(obj.id).toBe(1);
      expect(obj.type).toBe('Planet');
      expect(obj.className).toBe('Earth-like');
      expect(obj.location).toBe(5);
      expect(obj.name).toBe('Test Planet');
      expect(obj.owner).toBe('Independent');
      expect(obj.value).toBe(0);
    });

    test('should set capabilities from typeDetails', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      expect(obj.capabilities.market).toBe(true);
      expect(obj.capabilities.buildings).toBe(true);
      expect(obj.capabilities.shipyard).toBe(true);
      expect(obj.capabilities.shields).toBe(true);
      expect(obj.capabilities.cannons).toBe(true);
      expect(obj.capabilities.fighters).toBe(true);
      expect(obj.capabilities.resistance).toBe(false);
    });

    test('should initialize population within specified percentage range', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      expect(obj.population.limit).toBe(8000000000);
      expect(obj.population.growthRate).toBe(5);
      expect(obj.population.current).toBeGreaterThanOrEqual(8000000000 * 0.30);
      expect(obj.population.current).toBeLessThanOrEqual(8000000000 * 0.40);
    });

    test('starts with no buildings and a limit from its population (D-65)', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      expect(obj.buildings.list()).toEqual([]);
      expect(obj.buildings.queued()).toEqual([]);
      expect(obj.getBuildingSlots()).toEqual({ used: 0, limit: 32 });
    });

    test('should initialize fighters to 0', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      expect(obj.fighters).toBe(0);
    });

    test('should initialize market state when capability enabled', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      expect(obj.marketState).not.toBeNull();
      expect(obj.marketState.inventory).toEqual({});
      expect(obj.marketState.prices).toEqual({});
      expect(obj.marketState.tradeRoutes).toEqual([]);
    });

    test('should initialize shipyard state when capability enabled', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      expect(obj.shipyardState).not.toBeNull();
      expect(obj.shipyardState.shipsUnderConstruction).toEqual([]);
      expect(obj.shipyardState.availableShipTypes).toEqual([]);
      expect(obj.shipyardState.constructionQueue).toEqual([]);
    });

    test('should not initialize market state when capability disabled', () => {
      mockTypeDetails.market = false;
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      expect(obj.marketState).toBeNull();
    });

    test('should throw error for unknown class', () => {
      expect(() => {
        new StellarObject(
          1,
          'Planet',
          'Unknown Class',
          5,
          mockTypeDetails,
          'Test Planet'
        );
      }).toThrow('Unknown class "Unknown Class" for type "Planet"');
    });

    test('should initialize productivity modifiers from class details', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      expect(obj.productivityModifiers).toEqual({
        metal: 5,
        food: 7,
        chemicals: 6,
        energy: 8
      });
    });
  });

  describe('getShieldStrength', () => {
    test('should calculate shield strength from Shield Generator buildings', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      for (let i = 0; i < 3; i++) obj.buildings.add('Shield Generator');

      const strength = obj.getShieldStrength(mockBuildingsData);
      expect(strength).toBe(3000); // 3 * 1000
    });

    test('should return 0 when no Shield Generators exist', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      const strength = obj.getShieldStrength(mockBuildingsData);
      expect(strength).toBe(0);
    });

    test('should return 0 when shields capability is disabled', () => {
      mockTypeDetails.shields = false;
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      obj.buildings.add('Shield Generator');
      obj.buildings.add('Shield Generator');
      const strength = obj.getShieldStrength(mockBuildingsData);
      expect(strength).toBe(0);
    });
  });

  describe('getCannonStrength', () => {
    test('should calculate cannon strength from Cannon buildings', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      obj.buildings.add('Cannon');
      obj.buildings.add('Cannon');

      const strength = obj.getCannonStrength(mockBuildingsData);
      expect(strength).toBe(200); // 2 * 100 (max output)
    });

    test('should return 0 when no Cannons exist', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      const strength = obj.getCannonStrength(mockBuildingsData);
      expect(strength).toBe(0);
    });
  });

  describe('addFighters and removeFighters', () => {
    test('should add fighters when capability enabled', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      obj.addFighters(50);
      expect(obj.fighters).toBe(50);

      obj.addFighters(25);
      expect(obj.fighters).toBe(75);
    });

    test('should not add fighters when capability disabled', () => {
      mockTypeDetails.fighters = false;
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      obj.addFighters(50);
      expect(obj.fighters).toBe(0);
    });

    test('should remove fighters up to available count', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      obj.addFighters(50);
      const removed = obj.removeFighters(30);

      expect(removed).toBe(30);
      expect(obj.fighters).toBe(20);
    });

    test('should only remove available fighters when requesting more than exist', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      obj.addFighters(50);
      const removed = obj.removeFighters(100);

      expect(removed).toBe(50);
      expect(obj.fighters).toBe(0);
    });
  });

  describe('getMarketStock and adjustMarketStock', () => {
    const createMarketWorld = () => new StellarObject(1, 'Planet', 'Earth-like', 5, mockTypeDetails, 'Test Planet');

    test('reads 0 for a good the market does not hold, or with no market', () => {
      expect(createMarketWorld().getMarketStock('wheat')).toBe(0);

      mockTypeDetails.market = false;
      expect(createMarketWorld().getMarketStock('wheat')).toBe(0);
    });

    test('adds and removes whole units', () => {
      const world = createMarketWorld();

      expect(world.adjustMarketStock('wheat', 10)).toBe(10);
      expect(world.adjustMarketStock('wheat', -4)).toBe(6);
      expect(world.getMarketStock('wheat')).toBe(6);
    });

    test('drops a good from the inventory when its stock reaches 0', () => {
      const world = createMarketWorld();
      world.adjustMarketStock('wheat', 3);

      world.adjustMarketStock('wheat', -3);

      expect(world.marketState.inventory).not.toHaveProperty('wheat');
    });

    test('refuses to go below 0, take fractions, or work without a market', () => {
      const world = createMarketWorld();
      world.adjustMarketStock('wheat', 2);

      expect(() => world.adjustMarketStock('wheat', -3)).toThrow('cannot go below 0');
      expect(() => world.adjustMarketStock('wheat', 0.5)).toThrow('whole number');
      expect(world.getMarketStock('wheat')).toBe(2);

      mockTypeDetails.market = false;
      expect(() => createMarketWorld().adjustMarketStock('wheat', 1)).toThrow('no market');
    });
  });

  describe('updatePopulation', () => {
    test('should increase population based on growth rate', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      const initialPopulation = obj.population.current;
      obj.updatePopulation(1);

      // Growth rate is 5, which means 0.05%, so population should increase slightly
      expect(obj.population.current).toBeGreaterThan(initialPopulation);
      expect(obj.population.current).toBeLessThanOrEqual(obj.population.limit);
    });

    test('should decrease population with negative growth rate', () => {
      mockTypeDetails.classes['Earth-like'].reproductionRate = -10;
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      const initialPopulation = obj.population.current;
      obj.updatePopulation(1);

      expect(obj.population.current).toBeLessThan(initialPopulation);
      expect(obj.population.current).toBeGreaterThanOrEqual(0);
    });

    test('should cap population at limit', () => {
      mockTypeDetails.classes['Earth-like'].reproductionRate = 1000000; // Very high growth (100%)
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      obj.updatePopulation(10);

      expect(obj.population.current).toBe(obj.population.limit);
    });

    test('should not allow population below 0', () => {
      mockTypeDetails.classes['Earth-like'].reproductionRate = -1000000; // -100% growth (population dies)
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      obj.updatePopulation(100);

      expect(obj.population.current).toBe(0);
    });
  });

  describe('calculateValue', () => {
    test('should calculate basic value from properties', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      const value = obj.calculateValue();
      expect(value).toBeGreaterThan(0);
      expect(obj.value).toBe(value);
    });

    test('should include market value when capability enabled', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      const baseValues = { marketValue: 50000 };
      const value = obj.calculateValue(baseValues);

      expect(value).toBeGreaterThanOrEqual(50000);
    });

    test('should include shipyard value when capability enabled', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      const baseValues = { shipyardValue: 75000 };
      const value = obj.calculateValue(baseValues);

      expect(value).toBeGreaterThanOrEqual(75000);
    });
  });

  describe('setOwner', () => {
    test('should set owner to specified corporation', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      obj.setOwner('Test Corp');
      expect(obj.owner).toBe('Test Corp');
    });

    test('should set owner to Independent when null', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      obj.setOwner('Test Corp');
      obj.setOwner(null);
      expect(obj.owner).toBe('Independent');
    });
  });

  describe('toJSON and fromJSON', () => {
    test('should serialize and deserialize correctly', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      obj.setOwner('Test Corp');
      obj.buildings.add('Warehouse');
      obj.buildings.add('Warehouse');
      obj.buildings.enqueue('Cannon', { ticks: 3 });
      obj.addFighters(100);
      obj.landedImage = 'path/to/image.jpg';

      const json = obj.toJSON();
      const restored = StellarObject.fromJSON(json, mockTypeDetails);

      expect(restored.id).toBe(obj.id);
      expect(restored.type).toBe(obj.type);
      expect(restored.className).toBe(obj.className);
      expect(restored.location).toBe(obj.location);
      expect(restored.name).toBe(obj.name);
      expect(restored.owner).toBe(obj.owner);
      expect(restored.landedImage).toBe(obj.landedImage);
      expect(restored.buildings.countBuilt('Warehouse')).toBe(2);
      expect(restored.buildings.queued()).toEqual([{ id: 3, type: 'Cannon', label: 'Cannon', product: null, ticksRemaining: 3 }]);
      expect(restored.buildings.nextId).toBe(4);
      expect(restored.buildingLimit).toBe(obj.buildingLimit);
      expect(restored.fighters).toBe(100);
      expect(restored.population.current).toBe(obj.population.current);
      expect(restored.productivityModifiers).toEqual(obj.productivityModifiers);
      expect(restored.dataDir).toBe(obj.dataDir);
      expect(restored.populationGrowthDivisor).toBe(obj.populationGrowthDivisor);
    });
  });

  describe('onTick', () => {
    test('should advance construction queue by ticks', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      obj.buildings.enqueue('Warehouse', { ticks: 5 });
      obj.buildings.enqueue('Cannon', { ticks: 8 });

      obj.onTick({ delta: 2 });

      expect(obj.buildings.queued().map(entry => entry.ticksRemaining)).toEqual([3, 6]);
      expect(obj.buildings.countBuilt('Warehouse')).toBe(0); // Not complete yet
    });

    test('should complete buildings when construction finishes', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      obj.buildings.enqueue('Warehouse', { ticks: 3 });
      obj.buildings.enqueue('Cannon', { ticks: 8 });
      const notify = jest.fn();

      obj.onTick({ delta: 5, notify });

      // Warehouse should be complete, keeping its id, and reported
      expect(obj.buildings.list()).toEqual([{ id: 1, type: 'Warehouse', product: null, outputCarry: 0, upkeepCarry: {} }]);
      expect(obj.buildings.queued()).toEqual([expect.objectContaining({ type: 'Cannon', ticksRemaining: 3 })]);
      expect(notify).toHaveBeenCalledWith(expect.objectContaining({ buildingType: 'Warehouse', buildingLabel: 'Warehouse' }));
    });

    test('should complete multiple buildings in one tick', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      obj.buildings.enqueue('Warehouse', { ticks: 2 });
      obj.buildings.enqueue('Cannon', { ticks: 3 });

      obj.onTick({ delta: 5 });

      // Both should be complete
      expect(obj.buildings.countBuilt('Warehouse')).toBe(1);
      expect(obj.buildings.countBuilt('Cannon')).toBe(1);
      expect(obj.buildings.queued()).toHaveLength(0);
    });

    test('should update population based on growth rate', () => {
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      const initialPopulation = obj.population.current;
      obj.onTick({ delta: 1 });

      // Population should have grown
      expect(obj.population.current).toBeGreaterThan(initialPopulation);
    });

    test('should not update population when growth rate is 0', () => {
      mockTypeDetails.classes['Earth-like'].reproductionRate = 0;
      const obj = new StellarObject(
        1,
        'Planet',
        'Earth-like',
        5,
        mockTypeDetails,
        'Test Planet'
      );

      const initialPopulation = obj.population.current;
      obj.onTick({ delta: 5 });

      // Population should not change
      expect(obj.population.current).toBe(initialPopulation);
    });
  });
});
