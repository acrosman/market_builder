const { loadContent } = require('./contentCache');
const { Game } = require('./game');
const { Corporation } = require('./corporation');
const { createUniverse } = require('./universe');
const { DEFAULT_GALAXY_TUNING } = require('./galaxy');
const {
  DEFAULT_START_TUNING,
  getStartTuning,
  findHomeWorld,
  applyStartingPackage
} = require('./startingPackage');
const { createTestPlayerData, createTestSettings, createTestUniverse } = require('./testFixtures');

/**
 * Build a game on the shared test universe, optionally with replacement internals.
 * @param {Object} [internals] - Parsed game_internals.json to use instead of the shipped file.
 * @param {Object} [universe] - Universe to use instead of the test fixture.
 * @returns {Game} A game ready for `initializeGame()`.
 * @example
 * const game = createGame({ start: { companyCash: 500 } });
 */
function createGame(internals, universe = createTestUniverse()) {
  return internals === undefined
    ? new Game(universe, createTestSettings())
    : new Game(universe, createTestSettings(), internals);
}

describe('start tuning', () => {
  test('the shipped game_internals.json matches the code defaults and documents every key', () => {
    const internals = loadContent('game_internals', 'data');
    expect(getStartTuning(internals)).toEqual({ ...DEFAULT_START_TUNING, homeWorldBuildings: ['Farm'] });
    expect(internals.start.comment).toEqual(expect.objectContaining({
      companyCash: expect.any(String),
      homeWorldBuildings: expect.any(String)
    }));
  });

  test('falls back to the defaults key by key for missing or invalid values', () => {
    expect(getStartTuning()).toEqual({ companyCash: 10000, homeWorldBuildings: ['Farm'] });
    expect(getStartTuning({ start: { companyCash: -5, homeWorldBuildings: 'Farm' } }))
      .toEqual({ companyCash: 10000, homeWorldBuildings: ['Farm'] });
    expect(getStartTuning({ start: { companyCash: 12.5, homeWorldBuildings: ['Farm', 3] } }))
      .toEqual({ companyCash: 10000, homeWorldBuildings: ['Farm'] });
  });

  test('keeps valid values, including no cash and no buildings', () => {
    expect(getStartTuning({ start: { companyCash: 0, homeWorldBuildings: [] } }))
      .toEqual({ companyCash: 0, homeWorldBuildings: [] });
  });

  test('returns a copy of the building list, so callers cannot change the defaults', () => {
    getStartTuning().homeWorldBuildings.push('Mine');
    expect(DEFAULT_START_TUNING.homeWorldBuildings).toEqual(['Farm']);
  });
});

describe('findHomeWorld', () => {
  test('picks an unowned Farm World with a market outside the starting system', () => {
    const universe = createTestUniverse();
    expect(findHomeWorld(universe).name).toBe('Harvest');
  });

  test('never hands out a world without a market', () => {
    const universe = createTestUniverse();
    universe.stellarObjects.find(obj => obj.name === 'Harvest').capabilities.market = false;
    expect(findHomeWorld(universe)).toBeNull();
  });

  test('skips owned worlds and worlds in the starting system', () => {
    const universe = createTestUniverse();
    const harvest = universe.stellarObjects.find(obj => obj.name === 'Harvest');
    harvest.setOwner('Someone Else');
    expect(findHomeWorld(universe)).toBeNull();

    harvest.setOwner('Independent');
    expect(findHomeWorld(universe, harvest.location)).toBeNull();
  });

  test('a default galaxy always has a home world to hand out', () => {
    for (let i = 0; i < 10; i++) {
      const universe = createUniverse(
        DEFAULT_GALAXY_TUNING.systemCount,
        DEFAULT_GALAXY_TUNING.connectionCount,
        DEFAULT_GALAXY_TUNING.stellarObjectCount
      );
      const homeWorld = findHomeWorld(universe);
      expect(homeWorld).not.toBeNull();
      expect(homeWorld.capabilities.market).toBe(true);
      expect(homeWorld.location).not.toBe(1);
    }
  });
});

describe('applyStartingPackage', () => {
  test('a new company can afford its first building at the start (M1.1 exit check)', () => {
    const game = createGame();
    game.initializeGame(createTestPlayerData());
    const company = game.getPlayer().corporation;
    const homeWorld = game.findStellarObject(company.getHomeWorldId());

    // About 1,500 for a Farm with its goods; the company holds 10,000 and the player 1,000.
    const farmCredits = game.getBuildingsData().Farm.buildCost.credits;
    expect(company.getTotalCashReserves()).toBeGreaterThan(farmCredits * 3);
    expect(homeWorld.buildings.countBuilt('Farm')).toBe(1);
  });

  test('skips starting buildings that are unknown or unsupported, and places copies up to the type limit', () => {
    const internals = { start: { companyCash: 500, homeWorldBuildings: ['Farm', 'Bogus', 'Cannon', 'Farm'] } };
    const game = createGame(internals);
    game.initializeGame(createTestPlayerData());
    const company = game.getPlayer().corporation;
    const homeWorld = game.findStellarObject(company.getHomeWorldId());

    // Two Farms fit under the Farm's limit of 4 (D-60, D-71); the unknown and unsupported types are skipped.
    expect(homeWorld.buildings.list().map(({ type, product }) => ({ type, product }))).toEqual([
      { type: 'Farm', product: 'wheat' },
      { type: 'Farm', product: 'wheat' }
    ]);
    expect(company.getTotalCashReserves()).toBe(500);
  });

  test('without a suitable world the company still gets its cash, and nothing else changes', () => {
    const universe = createTestUniverse();
    universe.stellarObjects = universe.stellarObjects.filter(obj => obj.className !== 'Farm World');
    const game = createGame(undefined, universe);
    game.initializeGame(createTestPlayerData());
    const company = game.getPlayer().corporation;

    expect(company.getTotalCashReserves()).toBe(10000);
    expect(company.getHomeWorldId()).toBeNull();
    expect(company.stellarObjects).toEqual([]);
    expect(game.getExploredSystems()).toEqual([1]);
  });

  test('returns what it handed out', () => {
    const game = createGame();
    game.initializeGame(createTestPlayerData());
    const rival = new Corporation('Rival Co', 'Second company', false);
    game.addCorporation(rival);

    // The fixture's only Farm World is taken, so a second company gets cash only.
    expect(applyStartingPackage(game, rival)).toEqual({ homeWorld: null, buildings: [], companyCash: 10000 });
  });
});
