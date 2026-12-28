const {
  experienceDays,
  experienceStage,
  experienceFactor,
  makesSameGoods,
  switchedExperience,
  describeExperience
} = require('./factoryExperience');
const { DEFAULT_FACTORY_TUNING, getFactoryTuning } = require('./factoryTuning');
const { planFactories, factoryRunsPerDay } = require('./factories');
const { factoryDailyUse, ownDailyCapacity } = require('./demand');
const { runWorldDay } = require('./worldDay');
const { grantBuilding, setBuildingProduct, getBuildOptions } = require('../construction');
const { loadGame, getSaveData } = require('../persistence');
const { createTestGame, createDayContext, giveCredits, landPlayerAt, productionEntry, switchHere } = require('../testFixtures');

/** The test universe's Farm World (food 10), owned by the player's company with one wheat Farm (id 1). */
const HOME_WORLD_ID = 3;
const FACTORY_ID = 2;

const recipes = {
  chemicals: { building: 'Factory', inputs: { crudeOil: 2 }, outputs: { chemicals: 2 } },
  chemicalsFromGas: { building: 'Factory', inputs: { naturalGas: 3 }, outputs: { chemicals: 2 } },
  glass: { building: 'Factory', inputs: { silica: 4 }, outputs: { glass: 4 } }
};

/**
 * A started game with a Factory (id 2) on the home world, with days run toward its recipe.
 * @param {string} recipeId - Its recipe.
 * @param {number} [days=0] - Days already run.
 * @returns {{game: Object, world: Object, ctx: Object}} The game, home world and day context.
 * @example
 * const { world, ctx } = withFactory('flour', 50);
 */
function withFactory(recipeId, days = 0) {
  const game = createTestGame();
  const world = game.findStellarObject(HOME_WORLD_ID);
  expect(grantBuilding(world, 'Factory', game.getBuildingsData(), game.getRecipes())).toBe(true);
  world.buildings.setProduct(FACTORY_ID, recipeId);
  world.buildings.setExperience(FACTORY_ID, { experienceDays: days, switchedFrom: null });
  giveCredits(game.findCorporation(world.owner), 20000, game.getMoney());
  return { game, world, ctx: createDayContext(game, world) };
}

describe('factory experience (M2.6, D-123, D-124)', () => {
  test('bad tuning falls back key by key; no stages turns experience off', () => {
    const tuned = (experience) => getFactoryTuning({ factories: { experience } }).experience;
    expect(tuned({ stageDays: [50, 20], stageBonus: -1 })).toEqual(DEFAULT_FACTORY_TUNING.experience);
    expect(tuned({ stageDays: [0, 20], stageBonus: 0.1 })).toEqual({ ...DEFAULT_FACTORY_TUNING.experience, stageBonus: 0.1 });
    expect(experienceFactor({ experienceDays: 900 }, { factories: { experience: { stageDays: [] } } })).toBe(1);
  });

  test.each([[0, 0, 1], [19, 0, 1], [20, 1, 1.05], [50, 2, 1.1], [120, 3, 1.15], [300, 4, 1.2], [729, 4, 1.2],
    [730, 5, 1.25], [5000, 5, 1.25]])('%i days run is stage %i, runs × %f', (days, stage, factor) => {
    expect(experienceStage(days)).toBe(stage);
    expect(experienceFactor({ experienceDays: days })).toBeCloseTo(factor, 10);
  });

  test('a building saved before M2.6 has no experience', () => {
    expect(experienceDays({ id: 1, type: 'Factory' })).toBe(0);
    expect(experienceFactor(null)).toBe(1);
  });

  test('describeExperience names the next stage, and none at the last', () => {
    expect(describeExperience(63)).toEqual({ days: 63, stage: 2, stages: 5, bonusPercent: 10, nextStageAt: 120 });
    expect(describeExperience(730)).toEqual({ days: 730, stage: 5, stages: 5, bonusPercent: 25, nextStageAt: null });
  });

  describe('switching', () => {
    const at = (days, product = 'chemicals') => ({ product, experienceDays: days, switchedFrom: null });

    test('recipes make the same goods whatever they use', () => {
      expect(makesSameGoods(recipes.chemicals, recipes.chemicalsFromGas)).toBe(true);
      expect(makesSameGoods(recipes.chemicals, recipes.glass)).toBe(false);
      expect(makesSameGoods(recipes.chemicals, undefined)).toBe(false);
    });

    test.each([[130, 50], [800, 300], [25, 0], [15, 0]])('to the same good, %i days run drops one stage, to %i', (days, after) => {
      expect(switchedExperience(at(days), 'chemicalsFromGas', recipes)).toEqual(
        { experienceDays: after, switchedFrom: { product: 'chemicals', experienceDays: days } });
    });

    test('to another good, everything is lost', () => {
      expect(switchedExperience(at(800), 'glass', recipes).experienceDays).toBe(0);
    });

    test('switching back before it runs costs nothing, and trying recipes on the way adds no cost', () => {
      const toGlass = { product: 'glass', ...switchedExperience(at(800), 'glass', recipes) };
      expect(switchedExperience(toGlass, 'chemicals', recipes)).toEqual({ experienceDays: 800, switchedFrom: null });
      expect(switchedExperience(toGlass, 'chemicalsFromGas', recipes).experienceDays).toBe(300);
    });
  });

  describe('in a world\'s day', () => {
    test('experience adds runs, to the plan and to demand for its inputs, and money balances', () => {
      const { game, world, ctx } = withFactory('flour', 730);
      const factory = world.buildings.get(FACTORY_ID);
      expect(factoryRunsPerDay(world, ctx.buildingsData.Factory, ctx.recipes.flour, ctx.internals, factory)).toBeCloseTo(7.5);
      expect(factoryDailyUse(world, ctx.goodsData.wheat, ctx.internals)).toBeCloseTo(30);
      expect(ownDailyCapacity(world, ctx.goodsData.flour, ctx.internals)).toBeCloseTo(30);

      // 7.5 runs a day: 7, then 8 with the carried half.
      expect(productionEntry(runWorldDay(world, ctx), FACTORY_ID).made).toBe(7);
      expect(planFactories(world, ctx).factories[0].capacity).toBe(8);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('only days it ran count (D-123), and a day run settles a switch', () => {
      const { world, ctx } = withFactory('flour', 19);
      world.buildings.setExperience(FACTORY_ID, { experienceDays: 19, switchedFrom: { product: 'bread', experienceDays: 60 } });
      runWorldDay(world, ctx);
      expect(world.buildings.get(FACTORY_ID)).toEqual(expect.objectContaining({ experienceDays: 20, switchedFrom: null }));

      // No crude oil anywhere: the Factory stands idle.
      world.buildings.setProduct(FACTORY_ID, 'chemicals');
      world.adjustMarketStock('crudeOil', -world.getMarketStock('crudeOil'));
      expect(productionEntry(runWorldDay(world, ctx), FACTORY_ID).made).toBe(0);
      expect(world.buildings.get(FACTORY_ID).experienceDays).toBe(20);
    });
  });

  test('setBuildingProduct applies the cost; setting the same recipe again costs nothing', () => {
    const { game, world } = withFactory('chemicals', 130);
    const switchTo = (recipeId) => setBuildingProduct(world, FACTORY_ID, recipeId, game.getBuildingsData(),
      game.getRecipes(), game.getInternals());
    switchTo('chemicals');
    expect(world.buildings.get(FACTORY_ID).experienceDays).toBe(130);
    switchTo('chemicalsFromGas');
    expect(world.buildings.get(FACTORY_ID)).toEqual(expect.objectContaining({ product: 'chemicalsFromGas', experienceDays: 50 }));
    switchTo('chemicals');
    expect(world.buildings.get(FACTORY_ID)).toEqual(expect.objectContaining({ experienceDays: 130, switchedFrom: null }));
  });

  test('the player is told when a switch drops a stage', () => {
    const { game } = withFactory('chemicals', 130);
    landPlayerAt(game, HOME_WORLD_ID);
    const result = switchHere(game, FACTORY_ID, 'chemicalsFromGas');
    expect(result.message).toContain('drops from stage 3 to stage 2');
    // Fetched again the same day, the build menu shows the new recipe and what is left of its experience.
    const [factory] = game.getBuildableBuildingsForCurrentObject().find(({ type }) => type === 'Factory').instances;
    expect(factory).toEqual(expect.objectContaining({ product: 'chemicalsFromGas',
      experience: expect.objectContaining({ stage: 2 }) }));
    expect(switchHere(game, FACTORY_ID, 'chemicals').message).not.toContain('experience');
  });

  test('the build menu shows a Factory\'s experience and what each recipe would keep', () => {
    const { game, world } = withFactory('chemicals', 130);
    const option = getBuildOptions(world, game.getBuildingsData(), game.getMarket().getGoodsData(), game.getInternals(),
      undefined, game.getRecipes()).find(({ type }) => type === 'Factory');
    const [factory] = option.instances;
    expect(factory.experience).toEqual(expect.objectContaining({ stage: 3, bonusPercent: 15, nextStageAt: 300 }));
    expect(factory.outlook.chemicals.stage).toBe(3);
    expect(factory.outlook.chemicalsFromGas.stage).toBe(2);
    expect(factory.outlook.flour).toEqual(expect.objectContaining({ stage: 0, runsPerDay: 6 }));
  });

  test('a save keeps experience, and one from before it existed loads with none', () => {
    const { game } = withFactory('flour', 63);
    const buildingsOf = (data) => loadGame(data).findStellarObject(HOME_WORLD_ID).buildings;
    const data = JSON.parse(JSON.stringify(getSaveData(game)));
    expect(buildingsOf(data).get(FACTORY_ID).experienceDays).toBe(63);

    const older = JSON.parse(JSON.stringify(data).replace(/"experienceDays":\d+,"switchedFrom":null/g, '"old":true'));
    expect(JSON.stringify(older)).not.toContain('experienceDays');
    expect(experienceDays(buildingsOf(older).get(FACTORY_ID))).toBe(0);
  });
});
