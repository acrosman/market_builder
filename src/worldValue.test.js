const { classNet, classEarnings, appraiseWorld, getWorldValueTuning, usualPopulation, DEFAULT_WORLD_VALUE_TUNING } = require('./worldValue');
const { loadInternals } = require('./internals');
const { createTestGame } = require('./testFixtures');
const { StellarObject } = require('./stellarObject');
const { loadContent } = require('./contentCache');
const { buildingBookValue } = require('./companyValue');

const DATA = 'data/default/en-us';
const types = loadContent('stellarObjects', DATA);

/** Whole chains by what they sell, raw goods included. */
const CHAINS = {
  bread: ['Farm:wheat', 'Farm:yeast', 'Well:water', 'Factory:flour', 'Factory:bread'],
  clothing: ['Farm:cotton', 'Factory:fabric', 'Factory:clothing'],
  glassware: ['Mine:silica', 'Factory:glass', 'Factory:glassware'],
  furniture: ['Farm:wood', 'Factory:lumber', 'Factory:furniture'],
  preparedMeals: ['Ranch:livestock', 'Farm:wheat', 'Factory:butchery', 'Factory:flour', 'Factory:preparedMeals'],
  jackets: ['Ranch:livestock', 'Farm:cotton', 'Factory:butchery', 'Factory:fabric', 'Factory:jackets'],
  retail: ['Retail Center']
};

/**
 * Everything an appraisal reads, from a real game.
 * @param {Object} [internals] - Tuning to use instead of the game's.
 * @returns {Object} Content for `appraiseWorld()`.
 */
function contentOf(internals) {
  const game = createTestGame();
  return {
    goodsData: game.getMarket().getGoodsData(),
    buildingsData: game.getBuildingsData(),
    recipes: game.getRecipes(),
    internals: internals || game.getInternals(),
    dataDirectory: DATA
  };
}

/**
 * A world of a class with its usual population.
 * @param {string} type - Type in stellarObjects.json.
 * @param {string} className - Class.
 * @returns {StellarObject} The world.
 */
function worldOf(type, className) {
  const world = new StellarObject(1, type, className, 1, types[type], className, DATA);
  world.population.current = usualPopulation(types[type].classes[className]);
  return world;
}

describe('world values (M3.1, D-157 to D-163)', () => {
  const content = contentOf();
  const value = (type, className, using = content) => appraiseWorld(worldOf(type, className), using);

  test('a world is worth a share of what it could earn, and at least its building slots', () => {
    const farm = value('Planet', 'Farm World');
    expect(farm).toBeGreaterThan(44000);
    expect(farm).toBeLessThan(56000);
    expect(value('Planet', 'Earth-like')).toBeGreaterThan(40000);
    const metal = value('Planet', 'Metal World');
    expect(metal).toBeGreaterThan(10000);
    expect(metal).toBeLessThan(farm / 2);
    expect(value('Space Station', 'Trading Post')).toBe(5500);
    expect(value('Space Station', 'Battle Station')).toBe(4000);
    expect(value('Asteroid', 'Ice')).toBe(1500);
    expect(value('Space Station', 'Abandoned Station')).toBe(1000);
  });

  test('values follow galaxy prices (D-162)', () => {
    const cheapBread = { ...content, goodsData: { ...content.goodsData,
      bread: { ...content.goodsData.bread, price: content.goodsData.bread.value * 0.7 } } };
    expect(value('Planet', 'Farm World', cheapBread)).toBeLessThan(value('Planet', 'Farm World') * 0.9);
  });

  test.each([
    ['bread falls', { bread: 0.7 }],
    ['clothing rises and cotton falls', { clothing: 1.25, cotton: 0.8 }],
    ['several goods move', { bread: 0.85, flour: 1.15, glassware: 0.8, preparedMeals: 0.9, clothing: 1.1 }]
  ])('repricing comes close to running the world again: %s', (name, levels) => {
    const goodsData = Object.fromEntries(Object.entries(content.goodsData)
      .map(([goodName, good]) => [goodName, { ...good, price: good.value * (levels[goodName] ?? 1) }]));
    const moved = { ...content, goodsData };
    for (const className of ['Farm World', 'Earth-like']) {
      const rerun = classNet(className, content.internals.worldValue.chains[className], moved).net;
      expect(Math.abs(classEarnings(className, moved) - rerun) / rerun).toBeLessThan(0.15);
    }
  });

  test('more people make a world worth more, and an empty one only its slots', () => {
    const world = worldOf('Planet', 'Farm World');
    const usual = appraiseWorld(world, content);
    world.population.current *= 2;
    expect(appraiseWorld(world, content)).toBeGreaterThan(usual);
    world.population.current = 0;
    expect(appraiseWorld(world, content)).toBe(18000);
  });

  test('the percentage is tuning, and bad values fall back to the defaults', () => {
    const internals = loadInternals();
    const at = share => value('Planet', 'Farm World',
      { ...content, internals: { ...internals, worldValue: { ...internals.worldValue, earningsShare: share } } });
    expect(at(0.8) / at(0.4)).toBeCloseTo(2, 3);

    expect(getWorldValueTuning({})).toEqual(DEFAULT_WORLD_VALUE_TUNING);
    expect(getWorldValueTuning({ worldValue: { earningsShare: 'a', earningsDays: -1, peopleWealth: 0, valuePerSlot: NaN,
      minimumValue: 0.5, chains: [] } })).toEqual(DEFAULT_WORLD_VALUE_TUNING);
    const { comment, ...shipped } = internals.worldValue;
    expect(getWorldValueTuning(internals)).toEqual(shipped);
    expect(Object.keys(comment).sort()).toEqual(['_block', ...Object.keys(shipped)].sort());
  });

  test('an unknown class nets nothing', () => {
    expect(classNet('Dyson Sphere', ['Farm:wheat'], content)).toEqual({ net: 0, byGood: {} });
    expect(classEarnings('Trading Post', content)).toBe(0);
  });

  // The lists are kept by hand so the game needn't search for them. This is the search.
  test.each(Object.keys(loadInternals().worldValue.chains))('the chains listed for a %s are still the best set there', (className) => {
    const { chains } = getWorldValueTuning(content.internals);
    const listed = [...chains[className]];
    const names = Object.keys(CHAINS).filter(name => listed.includes(CHAINS[name].at(-1)));
    expect(names.flatMap(name => CHAINS[name]).sort()).toEqual([...listed].sort());

    const net = set => classNet(className, set.flatMap(name => CHAINS[name]), content).net;
    const best = net(names);
    for (const name of Object.keys(CHAINS)) {
      const other = names.includes(name) ? names.filter(kept => kept !== name) : [...names, name];
      if (other.flatMap(chain => CHAINS[chain]).filter(part => part.startsWith('Factory')).length > 8) continue;
      expect({ change: name, better: net(other) > best * 1.05 }).toEqual({ change: name, better: false });
    }
  });
});

describe('world values in a game', () => {
  test('are set at the start, held all week, and reworked when it ends', () => {
    const game = createTestGame();
    const home = game.findStellarObject(game.getPlayer().corporation.getHomeWorldId());
    const start = home.value;
    expect(start).toBeGreaterThan(40000);

    jest.spyOn(game.getPriceIndex(), 'getLevel').mockImplementation(good => (good === 'bread' ? 0.6 : 1));
    game.advanceTicks(60, 'wait');
    expect(home.value).toBe(start);
    game.advanceTicks(10, 'wait');
    expect(home.value).toBeLessThan(start);
    jest.restoreAllMocks();
  });

  test('are part of company value and the credit limit, and survive a save', () => {
    const { describeCredit } = require('./bank');
    const { Game } = require('./game');
    const game = createTestGame();
    const company = game.getPlayer().corporation;
    const home = game.findStellarObject(company.getHomeWorldId());
    const farm = buildingBookValue(game.getBuildingsData().Farm, game.getMarket().getGoodsData());
    expect(describeCredit(game, company).collateral).toBe(home.value + farm);

    const loaded = Game.loadGame(JSON.parse(JSON.stringify(game.getSaveData())));
    expect(loaded.findStellarObject(home.id).value).toBe(home.value);
  });
});
