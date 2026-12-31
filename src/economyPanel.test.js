const { getEconomyOverview, getWorldEconomy, compareGood, describeGalaxyPrice, estimateBuilding } = require('./economyPanel');
const { estimateNewBuilding, estimateSwitch } = require('./economy/estimates');
const { quote } = require('./pricing');
const { createTestGame, setMarketStock } = require('./testFixtures');

describe('economyPanel (M1.10, D-146)', () => {
  // The player starts in system 1 and has explored it and system 3, their company's; system 2 is unexplored.
  const HOME = 3;
  const UNEXPLORED = 2;

  test('lists only worlds in explored systems, nearest first, and grows as the player explores', () => {
    const game = createTestGame();
    const { worlds, goods } = getEconomyOverview(game);
    // Neither a neutral world (D-165) nor their own has a price.
    expect(worlds.map(({ askingPrice }) => askingPrice)).toEqual([null, null]);
    expect(worlds.map(({ id, distanceTicks, isOwn }) => ({ id, distanceTicks, isOwn }))).toEqual([
      { id: 1, distanceTicks: 0, isOwn: false },
      { id: HOME, distanceTicks: 8, isOwn: true }
    ]);
    expect(goods.map(({ label }) => label)).toEqual(goods.map(({ label }) => label).sort((a, b) => a.localeCompare(b)));

    game.addExploredSystem(2);
    const added = getEconomyOverview(game).worlds.find(({ id }) => id === UNEXPLORED);
    expect(added.askingPrice).toBeGreaterThan(0);
  });

  test('refuses an unexplored or unknown world in every request', () => {
    const game = createTestGame();
    for (const worldId of [UNEXPLORED, 99, undefined]) {
      expect(getWorldEconomy(game, worldId)).toBeNull();
      expect(estimateBuilding(game, { worldId, buildingType: 'Farm', product: 'wheat' })).toBeNull();
    }
    expect(compareGood(game, 'wheat').worlds.map(({ id }) => id)).not.toContain(UNEXPLORED);
    expect(compareGood(game, 'gossip')).toBeNull();
    expect(compareGood(game, 'constructor')).toBeNull();
  });

  test('shows the prices a trade there is quoted, daily use, and a full market', () => {
    const game = createTestGame();
    const world = game.findStellarObject(HOME);
    const good = name => getWorldEconomy(game, HOME).goods.find(({ goodName }) => goodName === name);
    const quoted = side => quote(world, 'bread', 1, side, game.getMarket().getGoodsData(), game.getInternals()).unitPrice;
    expect(good('bread')).toEqual(expect.objectContaining({ buyPrice: quoted('buy'), sellPrice: quoted('sell'),
      stock: world.getMarketStock('bread'), full: false }));
    expect(good('bread').peopleUse).toBeGreaterThan(0);

    setMarketStock(world, 'wheat', 1000000);
    expect(good('wheat').full).toBe(true);
  });

  test('offers only buildings that make or sell something', () => {
    const { buildings } = getWorldEconomy(createTestGame(), HOME);
    const types = buildings.map(({ type }) => type);
    expect(types).toEqual(expect.arrayContaining(['Farm', 'Factory', 'Retail Center']));
    expect(types).not.toContain('Warehouse');
    expect(buildings.find(({ type }) => type === 'Retail Center').products).toEqual([]);
    expect(buildings.find(({ type }) => type === 'Factory').products).toContainEqual({ goodName: 'flour', label: 'Mill wheat into flour' });
  });

  test('compares a good across worlds, best price for a seller first', () => {
    const { worlds } = compareGood(createTestGame(), 'bread');
    expect(worlds).toHaveLength(2);
    expect(worlds[0].good.sellPrice).toBeGreaterThanOrEqual(worlds[1].good.sellPrice);
  });

  test('gives every good its galaxy price, usual price and trend, whatever is explored (M2.5, D-154)', () => {
    const game = createTestGame();
    const usual = game.getMarket().getGoodsData().bread.value;
    expect(describeGalaxyPrice(game, 'bread')).toEqual({ price: usual, usual, changePercent: 0, trend: 'steady', history: [usual] });

    const internals = game.getInternals();
    const sell = made => game.getPriceIndex().advance({ offMap: { bread: 1000 }, flows: { 9: { made: { bread: made }, used: {} } }, internals });
    sell(200);
    const day1 = describeGalaxyPrice(game, 'bread');
    expect(day1).toEqual(expect.objectContaining({ trend: 'falling', usual }));
    expect(day1.price).toBeLessThan(usual);
    expect(day1.history).toHaveLength(2);
    expect(day1.history[0]).toBe(usual);
    expect(compareGood(game, 'bread').galaxy).toEqual(day1);
    expect(getWorldEconomy(game, HOME).goods.find(({ goodName }) => goodName === 'bread').galaxy).toEqual(day1);

    for (let day = 0; day < 60; day++) sell(200);
    expect(describeGalaxyPrice(game, 'bread')).toEqual(expect.objectContaining({ trend: 'steady', changePercent: -30 }));
    expect(describeGalaxyPrice(game, 'bread').history).toHaveLength(30);
    for (let day = 0; day < 7; day++) sell(0);
    expect(describeGalaxyPrice(game, 'bread').trend).toBe('rising');
  });

  test('estimates a new building or a switch, and refuses what could not be built', () => {
    const game = createTestGame();
    const world = game.findStellarObject(HOME);
    const company = game.getPlayer().corporation;
    expect(estimateBuilding(game, { worldId: HOME, buildingType: 'Factory', product: 'flour' }))
      .toEqual({ perDay: estimateNewBuilding(game, world, company, 'Factory', 'flour') });
    expect(estimateBuilding(game, { worldId: HOME, buildingId: 1, product: 'cotton' }))
      .toEqual({ perDay: estimateSwitch(game, world, company, 1, 'cotton') });
    expect(estimateBuilding(game, { worldId: HOME, buildingType: 'Retail Center' })).toEqual({ perDay: expect.any(Number) });
    expect(estimateBuilding(game, { worldId: 1, buildingType: 'Farm', product: 'wheat' })).toEqual({ perDay: expect.any(Number) });
    for (const request of [
      { buildingType: 'Farm', product: 'flour' }, { buildingType: 'Farm' }, { buildingType: 'Warehouse' },
      { buildingType: 'Retail Center', product: 'wheat' }, { buildingId: 99, product: 'cotton' }, {}
    ]) {
      expect(estimateBuilding(game, { worldId: HOME, ...request })).toBeNull();
    }
  });
});
