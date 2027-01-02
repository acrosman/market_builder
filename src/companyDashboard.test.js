const { getCompanyDashboard } = require('./companyDashboard');
const { grantBuilding } = require('./construction');
const { transferWorld } = require('./ownership');
const { createTestGame, giveCredits } = require('./testFixtures');

describe('getCompanyDashboard (M1.10)', () => {
  test('before the first day it shows what the company has, with no averages', () => {
    const game = createTestGame();
    const company = game.getPlayer().corporation;
    const dashboard = getCompanyDashboard(game, company);
    expect(dashboard).toEqual(expect.objectContaining({
      cash: company.getBalance(), debt: 0, week: { cashChange: 0, netWorthChange: 0 }, attention: [],
      average: { days: 0, sales: 0, inputs: 0, upkeep: 0, administration: 0, interest: 0, net: 0 },
      administration: { worlds: 0, weekly: 0 }
    }));
    expect(dashboard.netWorth).toBeGreaterThan(dashboard.cash);
    expect(dashboard.worlds[0].care).toMatchObject({ status: 'grace', running: 1, required: 5, daysLeft: 56 });
    expect(dashboard.worlds[0].buildings[0]).toEqual(expect.objectContaining({
      label: 'Farm', number: 1, productLabel: 'Wheat', days: 0, running: null
    }));
  });

  test('shows what administration costs a week, and counts it in the average (M4.1c)', () => {
    const game = createTestGame();
    const company = game.getPlayer().corporation;
    const world = game.findStellarObject(2);
    transferWorld(game, world, company);
    game.advanceTicks(70, 'wait');
    const { administration, average, worlds } = getCompanyDashboard(game, company);
    expect(worlds.filter(({ isHome }) => isHome).map(({ id }) => id)).toEqual([company.getHomeWorldId()]);
    expect(worlds).toHaveLength(2);
    expect(administration).toEqual({ worlds: 1, weekly: Math.round(world.getFullValue() * 0.005) });
    expect(average.administration).toBe(Math.round(administration.weekly / 7));
  });

  test('averages the days recorded, by company, world and building, and the parts agree', () => {
    const game = createTestGame();
    const company = game.getPlayer().corporation;
    const world = game.findStellarObject(3);
    for (const product of ['flour', 'flour']) {
      grantBuilding(world, 'Factory', game.getBuildingsData(), game.getRecipes());
      world.buildings.setProduct(world.buildings.list().at(-1).id, product);
    }
    grantBuilding(world, 'Warehouse', game.getBuildingsData(), game.getRecipes());
    giveCredits(company, 20000, game.getMoney());
    const start = company.getBalance();
    const { days } = game.advanceTime({ mode: 'days', days: 3 });

    const dashboard = getCompanyDashboard(game, company);
    const net = days.reduce((sum, { player }) => sum + player.net, 0);
    expect(dashboard.average).toEqual(expect.objectContaining({ days: 3, net: Math.round(net / 3) }));
    const [home] = dashboard.worlds;
    expect(home.net).toBe(dashboard.average.net);
    expect(dashboard.cash - start).toBe(net);

    expect(home.buildings.map(({ label, number }) => `${label} ${number}`))
      .toEqual(['Farm 1', 'Factory 1', 'Factory 2', 'Warehouse 1']);
    expect(home.buildings[1].productLabel).toBe('Mill wheat into flour');
    expect(home.buildings[3]).toEqual(expect.objectContaining({ productLabel: null, running: null }));
    const buildingNets = home.buildings.reduce((sum, building) => sum + building.net, 0);
    expect(Math.abs(buildingNets + home.stockSales - home.net)).toBeLessThanOrEqual(home.buildings.length);
  });
});
