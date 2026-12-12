/**
 * What a world keeps about its production buildings (M1.4, D-50): products, carries, the display summary,
 * and that saves keep them. Kept apart from stellarObject.test.js, which is over 1000 lines.
 */
const { createTestGame } = require('./testFixtures');
const { getSaveData, loadGame } = require('./persistence');

/** The test universe's Farm World, owned by the player's company with one Farm (wheat). */
const HOME_WORLD_ID = 3;

describe('StellarObject production buildings (M1.4)', () => {
  test('getBuildingRecord is a copy; carries change only through setBuildingCarries', () => {
    const game = createTestGame();
    const world = game.findStellarObject(HOME_WORLD_ID);

    const record = world.getBuildingRecord('Farm');
    record.count = 99;
    record.upkeepCarry.chemicals = 7;
    expect(world.getBuildingRecord('Farm')).toEqual({ count: 1, product: 'wheat', upkeepCarry: {} });

    world.setBuildingCarries('Farm', { outputCarry: 0.25, upkeepCarry: { chemicals: 0.5 } });
    expect(world.getBuildingRecord('Farm')).toEqual({
      count: 1, product: 'wheat', outputCarry: 0.25, upkeepCarry: { chemicals: 0.5 }
    });
    world.setBuildingCarries('Farm', { outputCarry: 0.75 });
    expect(world.getBuildingRecord('Farm').upkeepCarry).toEqual({ chemicals: 0.5 });

    expect(world.getBuildingRecord('Mine')).toBeNull();
    expect(() => world.setBuildingCarries('Mine', { outputCarry: 1 })).not.toThrow();
    expect(world.buildings.Mine).toBeUndefined();
  });

  test('a building with no product saved (an older save) makes its first product', () => {
    const game = createTestGame();
    const world = game.findStellarObject(HOME_WORLD_ID);
    const buildingsData = game.getBuildingsData();
    delete world.buildings.Farm.product;

    expect(world.getBuildingProduct('Farm', buildingsData)).toBe('wheat');
    expect(world.getBuildingProduct('Mine', buildingsData)).toBeNull();
    expect(world.setBuildingProduct('Farm', 'wood', buildingsData)).toEqual({ success: true, product: 'wood' });
    expect(world.getBuildingProduct('Farm', buildingsData)).toBe('wood');
  });

  test('describeBuildings names each finished building and what it makes', () => {
    const game = createTestGame();
    const world = game.findStellarObject(HOME_WORLD_ID);
    world.setBuildingProduct('Farm', 'cotton', game.getBuildingsData());
    world.completeBuilding('Warehouse');

    expect(world.describeBuildings(game.getBuildingsData(), game.getMarket().getGoodsData())).toEqual([
      { type: 'Farm', label: 'Farm', count: 1, product: 'cotton', productLabel: 'Cotton' },
      { type: 'Warehouse', label: 'Warehouse', count: 1, product: null, productLabel: null }
    ]);
    // Without goods data the product id stands in for its label.
    expect(world.describeBuildings(game.getBuildingsData())[0].productLabel).toBe('cotton');
  });

  test('a save keeps products, carries and the product of queued construction', () => {
    const game = createTestGame();
    const world = game.findStellarObject(HOME_WORLD_ID);
    world.setBuildingProduct('Farm', 'yeast', game.getBuildingsData());
    world.setBuildingCarries('Farm', { outputCarry: 0.5, upkeepCarry: { chemicals: 0.5 } });
    world.addBuilding('Mine', game.getBuildingsData(), 'metalOre');

    const loaded = loadGame(JSON.parse(JSON.stringify(getSaveData(game))));
    const restored = loaded.findStellarObject(HOME_WORLD_ID);

    expect(restored.getBuildingRecord('Farm')).toEqual({
      count: 1, product: 'yeast', outputCarry: 0.5, upkeepCarry: { chemicals: 0.5 }
    });
    expect(restored.buildingsUnderConstruction).toEqual([
      { type: 'Mine', label: 'Mine', ticksRemaining: 10, product: 'metalOre' }
    ]);
    expect(loaded.auditMoney().balanced).toBe(true);
  });
});
