const { createTestGame, landPlayerAt, giveCredits } = require('./testFixtures');
const { grantBuilding } = require('./construction');

/** The test universe's Farm World, in System 3, owned by the player's company with one Farm (id 1). */
const HOME_WORLD_ID = 3;

/**
 * A started game with the player landed on their company's home world.
 * @returns {{game: Object, world: Object}} The game and the home world.
 */
function landedAtHome() {
  const game = createTestGame();
  return { game, world: landPlayerAt(game, HOME_WORLD_ID) };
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

    test('without a choice a production building gets its first product, a Factory its first recipe; others get none', () => {
      const { game } = landedAtHome();
      giveCredits(game.getPlayer().corporation, 20000, game.getMoney());

      expect(game.buildBuildingAtCurrentObject('Farm').product).toBe('wheat');
      expect(game.buildBuildingAtCurrentObject('Mine').product).toBe('metalOre');
      expect(game.buildBuildingAtCurrentObject('Warehouse')).toEqual(expect.objectContaining({ product: null }));
      expect(game.buildBuildingAtCurrentObject('Factory')).toEqual(expect.objectContaining({ product: 'flour' }));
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

  describe('confirming a build (#70, D-139)', () => {
    const request = { buildingType: 'Farm', product: 'cotton' };

    test('the quote shows every cost and who pays, and changes nothing', () => {
      const { game, world } = landedAtHome();
      const company = game.getPlayer().corporation;
      const before = { stock: world.getMarketStock('refinedMetal'), cash: company.getBalance() };
      const quote = game.quoteBuildAtCurrentObject(request);

      expect(quote).toEqual(expect.objectContaining({
        success: true, worldName: world.name, buildingLabel: 'Farm', product: 'cotton', productLabel: 'Cotton',
        companyName: company.name, affordable: true, reason: null
      }));
      expect(quote.goods.length).toBeGreaterThan(0);
      quote.goods.forEach(good => expect(good.localQuantity + good.importedQuantity).toBe(good.quantity));
      expect(quote.total).toBe(quote.buildCredits + quote.goods.reduce((sum, good) => sum + good.total, 0));
      expect(quote.companyPays + quote.playerPays).toBe(quote.total);
      expect(world.getMarketStock('refinedMetal')).toBe(before.stock);
      expect(company.getBalance()).toBe(before.cash);
      expect(world.buildings.queued()).toEqual([]);
    });

    test('names a Factory\'s recipe, and nothing for a building that makes nothing', () => {
      const { game } = landedAtHome();
      expect(game.quoteBuildAtCurrentObject({ buildingType: 'Factory', product: 'flour' }).productLabel)
        .toBe(game.getRecipes().flour.label);
      expect(game.quoteBuildAtCurrentObject({ buildingType: 'Warehouse' }).productLabel).toBeNull();
    });

    test('building at the agreed total pays exactly the quote', () => {
      const { game, world } = landedAtHome();
      const { total } = game.quoteBuildAtCurrentObject(request);
      expect(game.confirmBuildAtCurrentObject({ ...request, agreedTotal: total }))
        .toEqual(expect.objectContaining({ success: true, totalCost: total, product: 'cotton', objectId: world.id }));
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('a price that has risen buys nothing and returns the new quote', () => {
      const { game, world } = landedAtHome();
      const company = game.getPlayer().corporation;
      const { total } = game.quoteBuildAtCurrentObject(request);
      const cash = company.getBalance();
      const result = game.confirmBuildAtCurrentObject({ ...request, agreedTotal: total - 1 });
      expect(result).toEqual(expect.objectContaining({ success: false, priceRisen: true }));
      expect(result.quote.total).toBe(total);
      expect(result.reason).toContain('The price rose');
      expect(company.getBalance()).toBe(cash);
      expect(world.buildings.queued()).toEqual([]);
    });

    test('a price that has fallen charges the lower one', () => {
      const { game } = landedAtHome();
      const { total } = game.quoteBuildAtCurrentObject(request);
      expect(game.confirmBuildAtCurrentObject({ ...request, agreedTotal: total + 500 }).totalCost).toBe(total);
    });

    test('needs a confirmed total', () => {
      const { game, world } = landedAtHome();
      expect(game.confirmBuildAtCurrentObject(request)).toEqual({ success: false, reason: 'Confirm the cost before building.' });
      expect(game.confirmBuildAtCurrentObject().success).toBe(false);
      expect(world.buildings.queued()).toEqual([]);
    });

    test('building and switching need the player in port at the world (D-136)', () => {
      const { game, world } = landedAtHome();
      const { total } = game.quoteBuildAtCurrentObject(request);
      game.takeOff();

      const refusal = { success: false, reason: 'You must be docked or landed to build' };
      expect(game.quoteBuildAtCurrentObject(request)).toEqual(refusal);
      expect(game.confirmBuildAtCurrentObject({ ...request, agreedTotal: total })).toEqual(refusal);
      expect(game.setBuildingProductAtCurrentObject(1, 'cotton')).toEqual(refusal);
      expect(world.buildings.queued()).toEqual([]);
    });

    test('says when the company and player together can\'t afford it', () => {
      const { game } = landedAtHome();
      const company = game.getPlayer().corporation;
      const { total } = game.quoteBuildAtCurrentObject(request);
      [company, game.getPlayer()].forEach(holder => {
        game.getMoney().transfer(holder, game.getGalaxy(), holder.getBalance(), 'drift');
      });
      const quote = game.quoteBuildAtCurrentObject(request);
      expect(quote).toEqual(expect.objectContaining({ success: true, affordable: false }));
      expect(quote.reason).toContain('Not enough credits');
      expect(game.confirmBuildAtCurrentObject({ ...request, agreedTotal: total * 2 }).success).toBe(false);
    });
  });

  describe('the factory reserve warning in a quote (M1.10, D-110)', () => {
    /**
     * Quote a build with the company's cash left at an amount after paying.
     * @param {Object} parts - From `landedAtHome()`.
     * @param {Object} request - The build.
     * @param {number} cashAfter - Cash wanted after it.
     * @returns {Object|null} The warning.
     */
    function warningFor({ game }, request, cashAfter) {
      const company = game.getPlayer().corporation;
      const { total } = game.quoteBuildAtCurrentObject(request);
      giveCredits(company, 50000, game.getMoney());
      game.getMoney().transfer(company, game.getGalaxy(), company.getBalance() - total - cashAfter, 'recirculation');
      return game.quoteBuildAtCurrentObject(request).reserveWarning;
    }
    const factory = { buildingType: 'Factory', product: 'flour' };

    test('names the reserve and what is left when a Factory would be stopped, and nothing at the reserve', () => {
      expect(warningFor(landedAtHome(), factory, 999)).toEqual({ reserve: 1000, cashAfter: 999 });
      expect(warningFor(landedAtHome(), factory, 1000)).toBeNull();
    });

    test('says nothing where no building buys goods, unless one already there does', () => {
      const farm = { buildingType: 'Farm', product: 'cotton' };
      expect(warningFor(landedAtHome(), farm, 10)).toBeNull();
      const parts = landedAtHome();
      grantBuilding(parts.world, 'Retail Center', parts.game.getBuildingsData(), parts.game.getRecipes());
      expect(warningFor(parts, farm, 10)).toEqual({ reserve: 1000, cashAfter: 10 });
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
      expect(farm.instances).toEqual([{ id: 1, number: 1, product: 'wheat', built: true, mothballed: false, ticksRemaining: 0 }]);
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

  describe('Factory recipes (M2.3)', () => {
    test('a Factory is built with the chosen recipe; a good or another building\'s recipe is refused', () => {
      const { game, world } = landedAtHome();
      giveCredits(game.getPlayer().corporation, 20000, game.getMoney());

      expect(game.buildBuildingAtCurrentObject('Factory', 'bread')).toEqual(
        expect.objectContaining({ success: true, product: 'bread' }));
      expect(game.buildBuildingAtCurrentObject('Factory', 'wheat')).toEqual(expect.objectContaining({ success: false }));
      expect(game.buildBuildingAtCurrentObject('Farm', 'flour')).toEqual(expect.objectContaining({ success: false }));
      expect(world.buildings.queued()).toHaveLength(1);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('the build menu offers a Factory\'s recipes with what they use and make here', () => {
      const { game } = landedAtHome();
      const factory = game.getBuildableBuildingsForCurrentObject().find((option) => option.type === 'Factory');

      expect(factory.products.map(({ goodName }) => goodName)).toEqual(Object.keys(game.getRecipes()));
      const flour = factory.products.find(({ goodName }) => goodName === 'flour');
      expect(flour).toEqual({
        goodName: 'flour',
        label: 'Mill wheat into flour',
        recipe: {
          inputs: [{ goodName: 'wheat', label: 'Wheat', quantity: 4 }],
          outputs: [{ goodName: 'flour', label: 'Flour', quantity: 4 }],
          runsPerDay: 6
        }
      });
    });

    test('switching a Factory\'s recipe says it will run the new one from tomorrow (D-50)', () => {
      const { game, world } = landedAtHome();
      grantBuilding(world, 'Factory', game.getBuildingsData(), game.getRecipes());
      const id = world.buildings.list().at(-1).id;

      const result = game.setBuildingProductAtCurrentObject(id, 'lumber');

      expect(result).toEqual(expect.objectContaining({ success: true, product: 'lumber',
        message: expect.stringContaining('Saw wood into lumber') }));
      expect(world.buildings.get(id).product).toBe('lumber');
      expect(game.setBuildingProductAtCurrentObject(id, 'wheat')).toEqual(expect.objectContaining({ success: false }));
    });

    test('a Factory built before M2.3 shows no recipe in the menu until one is set', () => {
      const { game, world } = landedAtHome();
      grantBuilding(world, 'Factory', game.getBuildingsData(), game.getRecipes());
      const id = world.buildings.list().at(-1).id;
      world.buildings.setProduct(id, null);

      const factory = game.getBuildableBuildingsForCurrentObject().find((option) => option.type === 'Factory');

      expect(factory.instances).toEqual([expect.objectContaining({ id, product: null, built: true })]);
      expect(game.setBuildingProductAtCurrentObject(id, 'flour').success).toBe(true);
    });
  });
});

