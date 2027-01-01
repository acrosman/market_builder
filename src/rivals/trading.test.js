const { loadForTrip, unloadAt } = require('./trading');
const actions = require('./actions');
const { getRivalState } = require('./state');
const { createRivalGame, giveCredits, setMarketStock } = require('../testFixtures');

describe('rival trading (M4.1b, D-187)', () => {
  let game;
  let rival;
  let company;
  let home;
  let haven;
  let view;

  beforeEach(() => {
    game = createRivalGame();
    [rival] = getRivalState(game).rivals;
    company = game.findCorporation(rival.companyName);
    home = game.findStellarObject(company.getHomeWorldId());
    haven = game.findStellarObject(5);
    view = { game, rival, company };
    // Nothing to gain anywhere, until a test says so.
    for (const world of [home, haven]) {
      Object.keys(game.getMarket().getGoodsData()).forEach(goodName => setMarketStock(world, goodName, 0));
    }
    landAt(home);
  });

  /** Put the rival's ship at a world. */
  const landAt = (world) => {
    rival.location = world.location;
    rival.at = world.id;
  };

  test('buys what sells for more where it is going, and sells it there for the company', () => {
    setMarketStock(home, 'clothing', 400);
    const cash = company.getBalance();
    const [bought, ...others] = loadForTrip(view, home, haven, 4000);
    expect(others).toEqual([]);
    expect(bought).toEqual(expect.objectContaining({ type: 'bought_goods', goodName: 'clothing' }));
    expect(-bought.cashChange).toBeLessThanOrEqual(4000);
    expect(rival.getCompanyCargoQuantity('clothing')).toBe(bought.units);

    landAt(haven);
    const [sold] = unloadAt(view, haven);
    expect(sold).toEqual(expect.objectContaining({ type: 'sold_goods', units: bought.units }));
    expect(sold.cashChange).toBeGreaterThan(-bought.cashChange);
    expect(company.getBalance()).toBe(cash + bought.cashChange + sold.cashChange);
    expect(rival.companyCargo).toEqual({});
    expect(rival.getBalance()).toBe(0);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('buys nothing without cash to spare or a margin', () => {
    setMarketStock(home, 'clothing', 400);
    expect(loadForTrip(view, home, haven, 0)).toEqual([]);
    setMarketStock(haven, 'clothing', 400);
    expect(loadForTrip(view, home, haven, 4000)).toEqual([]);
  });

  test('takes its own spare stock without paying, but not what its factories there use', () => {
    setMarketStock(home, 'clothing', 100000); // a full market pays little
    company.addStock(home.id, 'clothing', 20);
    company.addStock(home.id, 'fabric', 20);
    home.buildings.add('Factory', { product: 'clothing' });
    const events = loadForTrip(view, home, haven, 0);
    expect(events).toEqual([expect.objectContaining({ type: 'loaded', goodName: 'clothing', cashChange: 0 })]);
    expect(company.getStock(home.id, 'fabric')).toBe(20);
    expect(company.getStock(home.id, 'clothing') + rival.getCompanyCargoQuantity('clothing')).toBe(20);
  });

  test('leaves inputs in stock where its own factories buy them in', () => {
    home.buildings.add('Factory', { product: 'clothing' });
    game.getPriceIndex().flows = { [home.id]: { made: {}, used: { fabric: 5 } } };
    rival.addCompanyCargo('fabric', 80);
    const events = unloadAt(view, home);
    expect(events[0]).toEqual(expect.objectContaining({ type: 'unloaded', goodName: 'fabric', units: 50 }));
    expect(company.getStock(home.id, 'fabric')).toBe(50);
  });

  test('keeps aboard what nobody takes', () => {
    setMarketStock(haven, 'bread', 1000000);
    landAt(haven);
    rival.addCompanyCargo('bread', 30);
    expect(unloadAt(view, haven)).toEqual([]);
    expect(rival.getCompanyCargoQuantity('bread')).toBe(30);
  });

  test('carries no more than the hold takes', () => {
    setMarketStock(home, 'wheat', 100000);
    giveCredits(company, 1000000, game.getMoney());
    const bought = actions.buyGoods(view, home, 'wheat', 5000);
    expect(bought.units).toBeLessThanOrEqual(1000);
    expect(game.getMarket().calculateCargoUsed(rival)).toBeLessThanOrEqual(1000);
    expect(actions.buyGoods(view, home, 'wheat', 5000 - bought.units)?.units ?? 0).toBeLessThanOrEqual(1000 - bought.units);
  });

  test('every action needs the ship there, and storing needs the world to be its own (D-136)', () => {
    setMarketStock(haven, 'clothing', 50);
    expect(actions.buyGoods(view, haven, 'clothing', 5)).toBeNull();
    expect(actions.setMothballed(view, haven, 1, true)).toBeNull();
    landAt(haven);
    rival.addCompanyCargo('clothing', 5);
    expect(actions.unloadStock(view, haven, 'clothing', 5)).toBeNull();
    expect(actions.loadStock(view, home, 'clothing', 5)).toBeNull();
    expect(actions.sellGoods(view, home, 'clothing', 5)).toBeNull();
    landAt(home);
    expect(actions.setMothballed(view, home, 1, true)).toEqual(expect.objectContaining({ type: 'mothballed' }));
    expect(actions.setMothballed(view, home, 1, true)).toBeNull();
    expect(actions.setMothballed(view, home, 1, false)).toEqual(expect.objectContaining({ type: 'reopened' }));
  });
});
