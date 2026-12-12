const { createTestGame } = require('./testFixtures');

/** The test universe's Farm World, in System 3, owned by the player's company with one Farm. */
const HOME_WORLD_ID = 3;

/**
 * A started game with the player landed on their company's home world.
 * @returns {{game: Object, world: Object}} The game and the home world.
 */
function landedAtHome() {
  const game = createTestGame();
  const player = game.getPlayer();
  player.location = 3;
  player.landedOn = HOME_WORLD_ID;
  return { game, world: game.findStellarObject(HOME_WORLD_ID) };
}

describe('construction at the current world (M1.4, D-50)', () => {
  describe('buildBuildingAtCurrentObject', () => {
    test('a Farm is queued with the chosen crop, and finishes growing it', () => {
      const { game, world } = landedAtHome();
      world.removeBuilding('Farm');

      const result = game.buildBuildingAtCurrentObject('Farm', 'cotton');

      expect(result).toEqual(expect.objectContaining({ success: true, product: 'cotton', objectId: HOME_WORLD_ID }));
      expect(world.buildingsUnderConstruction).toEqual([expect.objectContaining({ type: 'Farm', product: 'cotton' })]);
      expect(world.getBuildingProduct('Farm', game.getBuildingsData())).toBe('cotton');

      game.advanceTicks(2, 'test');
      expect(world.getBuildingRecord('Farm')).toEqual(expect.objectContaining({ count: 1, product: 'cotton' }));
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('without a choice a production building gets its first product; others get none', () => {
      const { game, world } = landedAtHome();
      world.removeBuilding('Farm');

      expect(game.buildBuildingAtCurrentObject('Farm').product).toBe('wheat');
      expect(game.buildBuildingAtCurrentObject('Mine').product).toBe('metalOre');
      expect(game.buildBuildingAtCurrentObject('Factory')).toEqual(expect.objectContaining({ product: null }));
    });

    test('a product the building can\'t make is refused before anything is paid', () => {
      const { game, world } = landedAtHome();
      world.removeBuilding('Farm');
      const cash = game.getPlayer().corporation.getBalance();

      const result = game.buildBuildingAtCurrentObject('Farm', 'metalOre');

      expect(result).toEqual({ success: false, reason: 'Farm can\'t make that.' });
      expect(world.buildingsUnderConstruction).toEqual([]);
      expect(game.getPlayer().corporation.getBalance()).toBe(cash);
    });

    test('away from a world, or at one the player doesn\'t control, nothing is built', () => {
      const game = createTestGame();
      expect(game.buildBuildingAtCurrentObject('Mine'))
        .toEqual({ success: false, reason: 'You must be docked or landed to build' });

      game.getPlayer().landedOn = 1;
      expect(game.buildBuildingAtCurrentObject('Mine'))
        .toEqual({ success: false, reason: 'You do not control this stellar object' });
    });
  });

  describe('setBuildingProductAtCurrentObject', () => {
    test('switches a built Farm\'s crop and says so', () => {
      const { game, world } = landedAtHome();

      const result = game.setBuildingProductAtCurrentObject('Farm', 'yeast');

      expect(result).toEqual({
        success: true,
        buildingType: 'Farm',
        product: 'yeast',
        objectId: HOME_WORLD_ID,
        message: 'Farm at Harvest will make Yeast from tomorrow.'
      });
      expect(world.getBuildingProduct('Farm', game.getBuildingsData())).toBe('yeast');
    });

    test('refuses a building that isn\'t built here and a product it can\'t make', () => {
      const { game, world } = landedAtHome();

      expect(game.setBuildingProductAtCurrentObject('Mine', 'metalOre'))
        .toEqual({ success: false, reason: 'There is no Mine here to change.' });
      expect(game.setBuildingProductAtCurrentObject('Farm', 'bread'))
        .toEqual({ success: false, reason: 'Farm can\'t make that.' });
      expect(world.getBuildingProduct('Farm', game.getBuildingsData())).toBe('wheat');
    });

    test('needs the player at a world they control', () => {
      const game = createTestGame();
      expect(game.setBuildingProductAtCurrentObject('Farm', 'cotton').success).toBe(false);
    });
  });

  describe('getBuildableBuildingsForCurrentObject', () => {
    test('lists each building\'s products and what the built one makes', () => {
      const { game } = landedAtHome();

      const options = game.getBuildableBuildingsForCurrentObject();
      const farm = options.find((option) => option.type === 'Farm');
      const mine = options.find((option) => option.type === 'Mine');

      expect(farm.products.map((product) => product.label)).toEqual(['Wheat', 'Water', 'Yeast', 'Cotton', 'Wood']);
      expect(farm.product).toBe('wheat');
      expect(mine.products).toEqual([{ goodName: 'metalOre', label: 'Metal Ore' }]);
      expect(mine.product).toBeNull();
    });

    test('is empty away from a controlled world', () => {
      expect(createTestGame().getBuildableBuildingsForCurrentObject()).toEqual([]);
    });
  });
});
