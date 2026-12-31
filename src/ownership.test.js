const { transferWorld, isUnowned, isNeutral, isForSale } = require('./ownership');
const { Corporation } = require('./corporation');
const { createTestGame } = require('./testFixtures');

describe('world ownership (M3.1)', () => {
  let game;
  let company;
  let rival;
  let home;

  beforeEach(() => {
    game = createTestGame();
    company = game.getPlayer().corporation;
    home = game.findStellarObject(company.getHomeWorldId());
    rival = new Corporation('Rival Co', 'Competition');
    game.addCorporation(rival);
  });

  test('the owner\'s name and the companies\' lists change together', () => {
    const world = game.getUniverse().stellarObjects.find(isForSale);
    transferWorld(game, world, rival);
    expect(world.owner).toBe('Rival Co');
    expect(rival.stellarObjects).toEqual([world.id]);

    transferWorld(game, world, company);
    expect(world.owner).toBe(company.name);
    expect(rival.stellarObjects).toEqual([]);
    expect(company.stellarObjects).toEqual([home.id, world.id]);
  });

  test('buildings stay, and stock goes to the new owner without its hold settings', () => {
    company.addStock(home.id, 'wheat', 40);
    company.setHeld(home.id, 'wheat', true);
    home.buildings.enqueue('Mine', { label: 'Mine', ticks: 20, product: 'metalOre' });
    const buildings = home.buildings.toJSON();

    transferWorld(game, home, rival);
    expect(home.buildings.toJSON()).toEqual(buildings);
    expect(rival.getStockAt(home.id)).toEqual({ wheat: 40 });
    expect(rival.isHeld(home.id, 'wheat')).toBe(false);
    expect(company.getStockWorldIds()).toEqual([]);
    expect(company.getHomeWorldId()).toBeNull();
  });

  test('a world given up belongs to nobody, and its stock is gone', () => {
    company.addStock(home.id, 'wheat', 40);
    transferWorld(game, home, null);
    expect(isUnowned(home)).toBe(true);
    expect(company.stellarObjects).toEqual([]);
    expect(company.getStockAt(home.id)).toEqual({});
  });

  test('nobody can own a world in the starting system (D-165)', () => {
    const terra = game.findStellarObject(1);
    expect([isNeutral(terra), isUnowned(terra), isForSale(terra)]).toEqual([true, true, false]);
    expect([isNeutral(home), isForSale(home)]).toEqual([false, false]);
    for (const buyer of [company, rival]) {
      expect(() => transferWorld(game, terra, buyer)).toThrow('neutral territory');
    }
    expect(terra.owner).toBe('Independent');
    expect(company.stellarObjects).toEqual([home.id]);
  });

  test('giving a world to its owner changes nothing', () => {
    company.addStock(home.id, 'wheat', 40);
    company.setHeld(home.id, 'wheat', true);
    transferWorld(game, home, company);
    expect(company.getStockAt(home.id)).toEqual({ wheat: 40 });
    expect(company.isHeld(home.id, 'wheat')).toBe(true);
    expect(company.stellarObjects).toEqual([home.id]);
    expect(company.getHomeWorldId()).toBe(home.id);
  });
});
