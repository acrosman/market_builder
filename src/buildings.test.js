/**
 * A world's buildings (src/buildings.js, D-60, D-65, D-71, D-73): the instance list and queue, the limits, and
 * what a world shows and saves about them.
 */
const {
  DEFAULT_BUILDING_TUNING,
  getBuildingTuning,
  worldBuildingLimit,
  maxPerWorld,
  WorldBuildings
} = require('./buildings');
const { loadContent } = require('./contentCache');
const { loadInternals } = require('./internals');
const { createTestGame } = require('./testFixtures');
const { getSaveData, loadGame } = require('./persistence');
const { grantBuilding } = require('./construction');

/** The test universe's Farm World, owned by the player's company with one Farm (wheat, id 1). */
const HOME_WORLD_ID = 3;

describe('building limits', () => {
  test('the shipped tuning matches the code defaults, and bad values fall back key by key', () => {
    const shipped = loadInternals().buildings;
    expect({ limitPerDecade: shipped.limitPerDecade, limitFloorLog10: shipped.limitFloorLog10 })
      .toEqual(DEFAULT_BUILDING_TUNING);
    expect(getBuildingTuning()).toEqual(DEFAULT_BUILDING_TUNING);
    expect(getBuildingTuning({ buildings: { limitPerDecade: -1, limitFloorLog10: 'x' } })).toEqual(DEFAULT_BUILDING_TUNING);
    expect(getBuildingTuning({ buildings: { limitPerDecade: 6 } })).toEqual({ limitPerDecade: 6, limitFloorLog10: 2 });
  });

  test('a world\'s limit grows with each power of ten of its maximum population (D-65)', () => {
    const stellarObjects = loadContent('stellarObjects', 'data/default/en-us');
    const limits = {};
    for (const typeDetails of Object.values(stellarObjects)) {
      for (const [className, classDetails] of Object.entries(typeDetails.classes)) {
        limits[className] = worldBuildingLimit(classDetails.populationLimit);
      }
    }
    expect(limits).toEqual({
      'Earth-like': 32,
      'Farm World': 36,
      'Metal World': 24,
      'Trading Post': 11,
      'Battle Station': 8,
      'Abandoned Station': 0,
      Ice: 3
    });
    expect(worldBuildingLimit(100)).toBe(0);
    expect(worldBuildingLimit(1e6, { limitPerDecade: 2, limitFloorLog10: 3 })).toBe(6);
  });

  test('a type\'s own limit is maxPerWorld, 1 when it has none (D-71)', () => {
    const buildingsData = loadContent('buildings', 'data/default/en-us');
    expect(maxPerWorld(buildingsData.Farm)).toBe(4);
    expect(maxPerWorld(buildingsData.Mine)).toBe(4);
    expect(maxPerWorld(buildingsData.Factory)).toBe(8);
    expect(maxPerWorld(buildingsData.Cannon)).toBe(1);
    expect(maxPerWorld({ maxPerWorld: 0 })).toBe(0);
    expect(maxPerWorld({ maxPerWorld: 2.5 })).toBe(1);
    expect(maxPerWorld(undefined)).toBe(1);
  });
});

describe('WorldBuildings', () => {
  test('ids are given when a building is queued and kept when it is finished', () => {
    const buildings = new WorldBuildings();
    const granted = buildings.add('Farm', { product: 'wheat' });
    const first = buildings.enqueue('Farm', { label: 'Farm', ticks: 2, product: 'cotton' });
    const second = buildings.enqueue('Mine', { ticks: 5 });

    expect([granted.id, first.id, second.id]).toEqual([1, 2, 3]);
    expect(buildings.advance(2)).toEqual([{ id: 2, type: 'Farm', label: 'Farm', product: 'cotton', ticksRemaining: 0 }]);
    expect(buildings.list().map(({ id, product }) => ({ id, product }))).toEqual([
      { id: 1, product: 'wheat' },
      { id: 2, product: 'cotton' }
    ]);
    expect(buildings.queued()).toEqual([{ id: 3, type: 'Mine', label: 'Mine', product: null, ticksRemaining: 3 }]);
  });

  test('counts by type and in total include buildings under construction', () => {
    const buildings = new WorldBuildings();
    buildings.add('Farm');
    buildings.enqueue('Farm', { ticks: 1 });
    buildings.enqueue('Mine', { ticks: 1 });

    expect(buildings.count('Farm')).toBe(2);
    expect(buildings.countBuilt('Farm')).toBe(1);
    expect(buildings.total()).toBe(3);
  });

  test('what it hands out are copies; changes go through its methods', () => {
    const buildings = new WorldBuildings();
    buildings.add('Farm', { product: 'wheat' });
    buildings.enqueue('Mine', { ticks: 4 });

    const farm = buildings.get(1);
    farm.product = 'wood';
    farm.upkeepCarry.chemicals = 7;
    buildings.list()[0].outputCarry = 5;
    buildings.queued()[0].ticksRemaining = 0;

    expect(buildings.get(1)).toEqual({ id: 1, type: 'Farm', product: 'wheat', outputCarry: 0, upkeepCarry: {},
        experienceDays: 0, switchedFrom: null, mothballed: false });
    expect(buildings.queued()[0].ticksRemaining).toBe(4);
    expect(buildings.get(2)).toBeNull();
  });

  test('carries and products change per building', () => {
    const buildings = new WorldBuildings();
    buildings.add('Farm', { product: 'wheat' });
    buildings.add('Farm', { product: 'wheat' });

    buildings.setCarries(2, { outputCarry: 0.25, upkeepCarry: { chemicals: 0.5 } });
    buildings.setCarries(2, { outputCarry: 0.75 });
    expect(buildings.setProduct(2, 'yeast')).toBe(true);

    expect(buildings.get(1)).toEqual({ id: 1, type: 'Farm', product: 'wheat', outputCarry: 0, upkeepCarry: {},
        experienceDays: 0, switchedFrom: null, mothballed: false });
    expect(buildings.get(2)).toEqual({ id: 2, type: 'Farm', product: 'yeast', outputCarry: 0.75, upkeepCarry: { chemicals: 0.5 },
        experienceDays: 0, switchedFrom: null, mothballed: false });
    expect(buildings.setProduct(9, 'yeast')).toBe(false);
    expect(() => buildings.setCarries(9, { outputCarry: 1 })).not.toThrow();
  });

  test('cancel takes a building off the queue and remove takes a finished one away', () => {
    const buildings = new WorldBuildings();
    buildings.add('Farm');
    const queued = buildings.enqueue('Mine', { ticks: 4 });

    expect(buildings.cancel(queued.id)).toBe(true);
    expect(buildings.cancel(queued.id)).toBe(false);
    expect(buildings.remove(1)).toBe(true);
    expect(buildings.remove(1)).toBe(false);
    expect(buildings.total()).toBe(0);
    // Ids are never reused.
    expect(buildings.add('Farm').id).toBe(3);
  });

  test('round-trips through JSON with every field', () => {
    const buildings = new WorldBuildings();
    buildings.add('Farm', { product: 'cotton' });
    buildings.setCarries(1, { outputCarry: 0.5, upkeepCarry: { chemicals: 0.25 } });
    buildings.enqueue('Mine', { ticks: 4, product: 'metalOre' });

    const restored = WorldBuildings.fromJSON(JSON.parse(JSON.stringify(buildings)));

    expect(restored).toBeInstanceOf(WorldBuildings);
    expect(restored).toEqual(buildings);
  });
});

describe('a world\'s buildings in play', () => {
  test('describeBuildings groups by type and product, with a count', () => {
    const game = createTestGame();
    const world = game.findStellarObject(HOME_WORLD_ID);
    const buildingsData = game.getBuildingsData();
    grantBuilding(world, 'Farm', buildingsData);
    grantBuilding(world, 'Farm', buildingsData);
    world.buildings.setProduct(3, 'cotton');
    world.buildings.add('Warehouse');

    expect(world.describeBuildings(buildingsData, game.getMarket().getGoodsData())).toEqual([
      { type: 'Farm', label: 'Farm', count: 2, mothballed: false, product: 'wheat', productLabel: 'Wheat' },
      { type: 'Farm', label: 'Farm', count: 1, mothballed: false, product: 'cotton', productLabel: 'Cotton' },
      { type: 'Warehouse', label: 'Warehouse', count: 1, mothballed: false, product: null, productLabel: null }
    ]);
    // Without goods data the product id stands in for its label.
    expect(world.describeBuildings(buildingsData)[0].productLabel).toBe('wheat');
  });

  test('a building whose product is missing or no longer allowed makes its first product', () => {
    const game = createTestGame();
    const world = game.findStellarObject(HOME_WORLD_ID);
    world.buildings.setProduct(1, 'bread');

    expect(world.describeBuildings(game.getBuildingsData())[0].product).toBe('wheat');
  });

  test('describeConstruction lists what is being built, with time left', () => {
    const game = createTestGame();
    const world = game.findStellarObject(HOME_WORLD_ID);
    world.buildings.enqueue('Mine', { label: 'Mine', ticks: 6, product: 'metalOre' });
    world.buildings.enqueue('Factory', { ticks: 9 });

    expect(world.describeConstruction(game.getBuildingsData(), game.getMarket().getGoodsData())).toEqual([
      { id: 2, type: 'Mine', label: 'Mine', product: 'metalOre', productLabel: 'Metal Ore', ticksRemaining: 6 },
      { id: 3, type: 'Factory', label: 'Factory', product: null, productLabel: null, ticksRemaining: 9 }
    ]);
    expect(world.getBuildingSlots()).toEqual({ used: 3, limit: 36 });
  });

  test('the location state carries each world\'s summaries and slots', () => {
    const game = createTestGame();
    const world = game.findStellarObject(HOME_WORLD_ID);
    game.getPlayer().location = world.location;

    const listed = game.getCurrentLocationState().objects.find(obj => obj.id === HOME_WORLD_ID);

    expect(listed.buildingSummary).toEqual([expect.objectContaining({ type: 'Farm', count: 1, product: 'wheat' })]);
    expect(listed.constructionSummary).toEqual([]);
    expect(listed.buildingSlots).toEqual({ used: 1, limit: 36 });
  });

  test('a save keeps every instance, its product and carries, and the queue', () => {
    const game = createTestGame();
    const world = game.findStellarObject(HOME_WORLD_ID);
    grantBuilding(world, 'Farm', game.getBuildingsData());
    world.buildings.setProduct(2, 'yeast');
    world.buildings.setCarries(2, { outputCarry: 0.5, upkeepCarry: { chemicals: 0.5 } });
    world.buildings.enqueue('Mine', { label: 'Mine', ticks: 10, product: 'metalOre' });

    const loaded = loadGame(JSON.parse(JSON.stringify(getSaveData(game))));
    const restored = loaded.findStellarObject(HOME_WORLD_ID);

    expect(restored.buildings).toBeInstanceOf(WorldBuildings);
    expect(restored.buildings.list()).toEqual(world.buildings.list());
    expect(restored.buildings.queued()).toEqual([{ id: 3, type: 'Mine', label: 'Mine', product: 'metalOre', ticksRemaining: 10 }]);
    expect(restored.buildingLimit).toBe(36);
    expect(loaded.auditMoney().balanced).toBe(true);
  });

  test('a version 2 save is refused (M1.5 changed how buildings are saved)', () => {
    const game = createTestGame();
    const data = JSON.parse(JSON.stringify(getSaveData(game)));
    data.saveVersion = 2;

    expect(() => loadGame(data)).toThrow(expect.objectContaining({ code: 'UNSUPPORTED_SAVE_VERSION' }));
  });
});
