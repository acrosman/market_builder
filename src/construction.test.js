const { createTestGame } = require('./testFixtures');

/** The test universe's Farm World, in System 3, owned by the player's company with one Farm (id 1). */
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

describe('construction at the current world (M1.4, D-50; instances M1.5)', () => {
  describe('buildBuildingAtCurrentObject', () => {
    test('a Farm is queued with the chosen crop, and finishes growing it', () => {
      const { game, world } = landedAtHome();
      const result = game.buildBuildingAtCurrentObject('Farm', 'cotton');

      expect(result).toEqual(expect.objectContaining({ success: true, buildingId: 2, product: 'cotton', objectId: HOME_WORLD_ID }));
      expect(world.buildings.queued()).toEqual([expect.objectContaining({ id: 2, type: 'Farm', product: 'cotton' })]);

      game.advanceTicks(2, 'test');
      // A second Farm beside the first (D-60), growing its own crop.
      expect(world.buildings.list().map(({ id, product }) => ({ id, product }))).toEqual([
        { id: 1, product: 'wheat' },
        { id: 2, product: 'cotton' }
      ]);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('without a choice a production building gets its first product; others get none', () => {
      const { game } = landedAtHome();

      expect(game.buildBuildingAtCurrentObject('Farm').product).toBe('wheat');
      expect(game.buildBuildingAtCurrentObject('Mine').product).toBe('metalOre');
      expect(game.buildBuildingAtCurrentObject('Factory')).toEqual(expect.objectContaining({ product: null }));
    });

    test('a product the building can\'t make is refused before anything is paid', () => {
      const { game, world } = landedAtHome();
      const cash = game.getPlayer().corporation.getBalance();

      const result = game.buildBuildingAtCurrentObject('Farm', 'metalOre');

      expect(result).toEqual({ success: false, reason: 'Farm can\'t make that.' });
      expect(world.buildings.queued()).toEqual([]);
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

      const result = game.setBuildingProductAtCurrentObject(1, 'yeast');

      expect(result).toEqual({
        success: true,
        buildingId: 1,
        buildingType: 'Farm',
        product: 'yeast',
        objectId: HOME_WORLD_ID,
        message: 'Farm at Harvest will make Yeast from tomorrow.'
      });
      expect(world.buildings.get(1).product).toBe('yeast');
    });

    test('refuses a building that isn\'t built here and a product it can\'t make', () => {
      const { game, world } = landedAtHome();

      expect(game.setBuildingProductAtCurrentObject(9, 'metalOre'))
        .toEqual({ success: false, reason: 'There is no such building here to change.' });
      expect(game.setBuildingProductAtCurrentObject(1, 'bread'))
        .toEqual({ success: false, reason: 'Farm can\'t make that.' });
      expect(world.buildings.get(1).product).toBe('wheat');
    });

    test('needs the player at a world they control', () => {
      const game = createTestGame();
      expect(game.setBuildingProductAtCurrentObject(1, 'cotton').success).toBe(false);
    });
  });

  describe('getBuildableBuildingsForCurrentObject', () => {
    test('lists each building\'s products, the buildings of each type here, and the limits', () => {
      const { game } = landedAtHome();

      const options = game.getBuildableBuildingsForCurrentObject();
      const farm = options.find((option) => option.type === 'Farm');
      const mine = options.find((option) => option.type === 'Mine');

      expect(farm.products.map((product) => product.label)).toEqual(['Wheat', 'Yeast', 'Cotton', 'Wood']);
      expect(farm).toEqual(expect.objectContaining({ count: 1, maxPerWorld: 4, canBuild: true }));
      expect(farm.instances).toEqual([{ id: 1, number: 1, product: 'wheat', built: true, ticksRemaining: 0 }]);
      expect(mine.products).toEqual([
        { goodName: 'metalOre', label: 'Metal Ore' },
        { goodName: 'silica', label: 'Silica' },
        { goodName: 'rareEarths', label: 'Rare Earths' }
      ]);
      expect(mine.instances).toEqual([]);
    });

    test('a full type explains itself in the player\'s language', () => {
      const { game } = landedAtHome();
      for (let i = 0; i < 3; i++) {
        expect(game.buildBuildingAtCurrentObject('Farm').success).toBe(true);
      }

      const farm = game.getBuildableBuildingsForCurrentObject().find((option) => option.type === 'Farm');

      expect(farm).toEqual(expect.objectContaining({
        count: 4,
        canBuild: false,
        refusal: 'This world already has as many Farm buildings as it can hold (4).'
      }));
      expect(game.buildBuildingAtCurrentObject('Farm'))
        .toEqual({ success: false, reason: 'This world already has as many Farm buildings as it can hold (4).' });
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('is empty away from a controlled world', () => {
      expect(createTestGame().getBuildableBuildingsForCurrentObject()).toEqual([]);
    });
  });
});
