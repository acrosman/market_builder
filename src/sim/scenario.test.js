const { applyOverrides, buildUniverse, createScenario, estimateBuildCost, placeBuilds } = require('./scenario');
const { loadInternals } = require('../internals');
const { loadContent } = require('../contentCache');
const { createSeededRandom, withRandom } = require('./random');

describe('harness scenarios (M1.6)', () => {
  test('applyOverrides changes a copy by dotted path and leaves the shipped tuning alone', () => {
    const shipped = loadInternals();
    const changed = applyOverrides(shipped, { 'drift.rate': 0.1, 'moneyGrowth.salesShare': 0 });
    expect(changed.drift.rate).toBe(0.1);
    expect(changed.moneyGrowth.salesShare).toBe(0);
    expect(shipped.drift.rate).toBe(0.25);
    expect(applyOverrides(shipped).drift.rate).toBe(0.25);
  });

  test('applyOverrides refuses an unknown block or a path with no key', () => {
    expect(() => applyOverrides(loadInternals(), { 'nope.rate': 1 })).toThrow('Unknown tuning block');
    expect(() => applyOverrides(loadInternals(), { drift: 1 })).toThrow('names a key inside a block');
    expect(() => applyOverrides(loadInternals(), { 'drift.': 1 })).toThrow('names a key inside a block');
  });

  test('buildUniverse makes the small test universe, the default galaxy, or a galaxy of given counts', () => {
    const internals = loadInternals();
    const settings = loadContent('game_settings', 'data/default/en-us');
    withRandom(createSeededRandom(1), () => {
      expect(buildUniverse('small', internals, settings).stellarObjects).toHaveLength(3);
      const generated = buildUniverse('default', internals, settings);
      expect(generated.systems).toHaveLength(internals.galaxy.systemCount);
      expect(generated.stellarObjects).toHaveLength(internals.galaxy.stellarObjectCount);
      const custom = buildUniverse({ systemCount: 5, connectionCount: 6, stellarObjectCount: 8 }, internals, settings);
      expect(custom.systems).toHaveLength(5);
      expect(custom.stellarObjects).toHaveLength(8);
    });
    expect(() => buildUniverse('huge', internals, settings)).toThrow('Unknown galaxy');
    expect(() => buildUniverse(null, internals, settings)).toThrow('Unknown galaxy');
  });

  test('createScenario starts a game with the home Farm costed, and queues the extra buildings, paid', () => {
    const { game, company, homeWorld, buildings } = createScenario({
      galaxy: 'small',
      builds: [{ type: 'Farm', product: 'cotton' }, { type: 'Farm' }]
    });

    expect(homeWorld.id).toBe(company.getHomeWorldId());
    expect(buildings).toEqual([
      expect.objectContaining({ buildingId: 1, type: 'Farm', product: 'wheat', granted: true }),
      expect.objectContaining({ buildingId: 2, type: 'Farm', product: 'cotton', granted: false }),
      expect.objectContaining({ buildingId: 3, type: 'Farm', product: 'wheat', granted: false })
    ]);
    buildings.forEach((entry) => expect(entry.cost).toBeGreaterThan(0));
    expect(homeWorld.buildings.queued()).toHaveLength(2);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('a building the world cannot take stops the scenario with the game\'s reason', () => {
    expect(() => createScenario({ galaxy: 'small', builds: [{ type: 'Farm', product: 'ironOre' }] }))
      .toThrow("Can't build Farm (ironOre)");
    expect(() => createScenario({ galaxy: 'small', builds: Array.from({ length: 4 }, () => ({ type: 'Farm' })) }))
      .toThrow("Can't build Farm");
  });

  test('estimateBuildCost is null for a type the world does not support', () => {
    const { game, homeWorld } = createScenario({ galaxy: 'small' });
    expect(estimateBuildCost(game, homeWorld, 'No Such Building')).toBeNull();
    expect(placeBuilds(game, game.getPlayer().corporation, homeWorld, [])).toEqual([]);
  });
});
