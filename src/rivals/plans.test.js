const { makerOf, candidatesAt, planWorld, losingBuildings } = require('./plans');
const { getRivalState } = require('./state');
const { loadInternals } = require('../internals');
const { createRivalGame } = require('../testFixtures');

describe('rival plans (M4.1b)', () => {
  let game;
  let home;
  let company;
  let view;

  const start = (overrides) => {
    game = createRivalGame(overrides);
    const [rival] = getRivalState(game).rivals;
    company = game.findCorporation(rival.companyName);
    home = game.findStellarObject(company.getHomeWorldId());
    view = { game, rival, company };
  };

  beforeEach(() => start());

  const parts = builds => builds.map(({ type, product }) => (product ? `${type}:${product}` : type));
  const chainsFor = product => candidatesAt(game, home).filter(entry => entry.product === product && entry.kind === 'chain');

  test('finds the best maker of a good, or none where nothing can make it', () => {
    expect(makerOf(game, home, 'flour')).toEqual(expect.objectContaining({ type: 'Factory', product: 'flour' }));
    expect(makerOf(game, home, 'wheat')).toEqual(expect.objectContaining({ type: 'Farm', product: 'wheat', inputs: {} }));
    home.productivityModifiers.food = 0;
    expect(makerOf(game, home, 'wheat')).toBeNull();
  });

  test('a chain lists what the world lacks, raw goods first, in a small size and one that feeds it fully', () => {
    const [small, full] = chainsFor('bread');
    expect(parts(small.builds)).toEqual(['Factory:flour', 'Well:water', 'Farm:yeast', 'Factory:bread']); // the wheat Farm stands
    expect(parts(full.builds).filter(part => part === 'Factory:flour').length).toBeGreaterThan(1);
    expect(full.cost).toBeGreaterThan(small.cost);
  });

  test('what is being built counts as standing', () => {
    home.buildings.enqueue('Farm', { product: 'yeast', ticks: 50 });
    expect(parts(chainsFor('bread')[0].builds)).not.toContain('Farm:yeast');
  });

  test('a mothballed building is reopened, for nothing, before another is built', () => {
    home.buildings.setMothballed(1, true);
    const wheat = chainsFor('bread')[0].builds.find(({ product }) => product === 'wheat');
    expect(wheat).toEqual({ type: 'Farm', product: 'wheat', reopen: 1 });
  });

  test('a factory short of an input suggests another maker of it', () => {
    home.buildings.add('Factory', { product: 'clothing' });
    expect(candidatesAt(game, home).filter(({ kind }) => kind === 'feed').map(({ builds }) => parts(builds)))
      .toEqual([['Factory:fabric']]);
  });

  test('nothing is suggested without room or a market', () => {
    home.buildingLimit = 1;
    expect(candidatesAt(game, home)).toEqual([]);
    expect(planWorld(view, home)).toBeNull();
    home.buildingLimit = 20;
    home.marketState = null;
    expect(candidatesAt(game, home)).toEqual([]);
  });

  test('plans the set that pays back soonest, and changes nothing', () => {
    const before = JSON.stringify(home.toJSON());
    const plan = planWorld(view, home);
    expect(plan).toEqual(expect.objectContaining({ builds: expect.any(Array), product: expect.any(String) }));
    expect(plan.gain).toBeGreaterThan(0);
    expect(JSON.stringify(home.toJSON())).toBe(before);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('never adds to a good whose price it would push below lowestLevel', () => {
    const fresh = planWorld(view, home, { bread: 1000, 'Retail Center': 0.001 });
    expect(fresh.product).toBe('bread');
    // Another world already makes more bread than the galaxy wants.
    game.getPriceIndex().flows = { 99: { made: { bread: 2000 }, used: {} } };
    game.getPriceIndex().levels.bread = 0.5;
    expect(planWorld(view, home, { bread: 1000, 'Retail Center': 0.001 })?.product).not.toBe('bread');
  });

  test('counts what a plan does to the prices of the company\'s own goods elsewhere', () => {
    start({ rivals: { ...loadInternals().rivals, lowestLevel: 0 } }); // or it would leave bread alone
    const liking = { bread: 1000, 'Retail Center': 0.001 };
    company.stellarObjects.push(5);
    game.getPriceIndex().flows = { 5: { made: { bread: 60 }, used: {} } };
    const own = planWorld(view, home, liking);
    company.stellarObjects.pop();
    const others = planWorld(view, home, liking);
    expect([own.product, others.product]).toEqual(['bread', 'bread']);
    expect(own.gain).toBeLessThan(others.gain);
  });

  test('a losing building is closed only when the company is better off without it', () => {
    const record = net => {
      for (let day = 1; day <= 7; day++) {
        company.ledger.recordDay({ day, cash: 0, netWorth: 0, interest: 0, worlds: { [home.id]: { buildings: { 1: { net } } } } });
      }
    };
    expect(losingBuildings(view, home)).toEqual([]); // no books yet
    record(20);
    expect(losingBuildings(view, home)).toEqual([]);
    record(-35);
    home.buildings.enqueue('Factory', { product: 'flour', ticks: 50 });
    expect(losingBuildings(view, home)).toEqual([]); // its chain is still going up
    home.buildings.cancel(2);
    expect(losingBuildings(view, home)).toEqual([1]);
  });
});
