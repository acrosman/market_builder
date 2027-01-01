const { previewMothballAtCurrentObject, setMothballedAtCurrentObject } = require('./mothballing');
const { runWorldDay } = require('./economy/worldDay');
const { factoryDailyDemand } = require('./economy/demand');
const { storageCapacity } = require('./economy/companyStock');
const { planRetail } = require('./economy/retail');
const { getCompanyDashboard } = require('./companyDashboard');
const { getCompanyStockState } = require('./stockActions');
const { createBuildingPricer } = require('./companyValue');
const { grantBuilding } = require('./construction');
const { transferWorld } = require('./ownership');
const { getSaveData, loadGame } = require('./persistence');
const { createTestGame, createDayContext, giveCredits, productionEntry } = require('./testFixtures');

const HOME_WORLD_ID = 3;
const FARM_ID = 1;

describe('mothballing (M3.3, D-171 to D-174)', () => {
  let game;
  let world;
  let company;

  beforeEach(() => {
    game = createTestGame();
    world = game.findStellarObject(HOME_WORLD_ID);
    company = game.getPlayer().corporation;
    giveCredits(company, 50000, game.getMoney());
  });

  /**
   * Put the player's ship down on the home world.
   * @returns {void}
   * @example
   * land();
   */
  function land() {
    game.getPlayer().moveTo(world.location);
    expect(game.landOnPlanet(world.id).success).toBe(true);
  }

  /**
   * Grant a finished building on the home world, set to a recipe.
   * @param {string} type - Building type.
   * @param {string|null} [product=null] - Recipe or good.
   * @returns {number} Its id.
   * @example
   * const mill = grant('Factory', 'flour');
   */
  function grant(type, product = null) {
    expect(grantBuilding(world, type, game.getBuildingsData(), game.getRecipes())).toBe(true);
    const { id } = world.buildings.list().at(-1);
    if (product) world.buildings.setProduct(id, product);
    return id;
  }

  describe('a day', () => {
    test('a mothballed building makes, uses and costs nothing, and the rest of the world runs on', () => {
      const mill = grant('Factory', 'flour');
      const shop = grant('Retail Center');
      [FARM_ID, mill, shop].forEach(id => world.buildings.setMothballed(id, true));
      const before = company.getBalance();
      const summary = runWorldDay(world, createDayContext(game, world));
      expect(summary).toMatchObject({ revenue: 0, upkeep: 0, inputs: 0, productionSales: 0 });
      for (const id of [FARM_ID, mill, shop]) {
        expect(productionEntry(summary, id)).toMatchObject({ mothballed: true, made: 0, upkeep: 0, inputs: 0, revenue: 0, net: 0 });
      }
      expect(company.getBalance()).toBe(before);
      expect(Object.keys(summary.consumed).length).toBeGreaterThan(0);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('only the mothballed copy stops; reopened, it runs again', () => {
      const second = grant('Farm');
      world.buildings.setMothballed(FARM_ID, true);
      const summary = runWorldDay(world, createDayContext(game, world));
      expect(productionEntry(summary, second).upkeep).toBeGreaterThan(0);
      world.buildings.setMothballed(FARM_ID, false);
      expect(productionEntry(runWorldDay(world, createDayContext(game, world)), FARM_ID).upkeep).toBeGreaterThan(0);
    });

    test('its inputs, output and storage leave the world\'s plans', () => {
      const wheat = game.getMarket().getGoodsData().wheat;
      const mill = grant('Factory', 'flour');
      const shop = grant('Retail Center');
      const demand = () => factoryDailyDemand(world, wheat, game.getInternals());
      const withFarm = demand();
      world.buildings.setMothballed(FARM_ID, true);
      expect(demand()).toBeGreaterThan(withFarm);
      world.buildings.setMothballed(mill, true);
      expect(demand()).toBe(0);
      expect(storageCapacity(world, game.getBuildingsData())).toBe(50); // the Retail Center's
      world.buildings.setMothballed(shop, true);
      expect(planRetail(world, { bread: 50 }, createDayContext(game, world)).centers).toEqual([]);
    });

    test('goods over the storage left go up for sale, held or not (D-173)', () => {
      company.addStock(world.id, 'wheat', 10);
      company.setHeld(world.id, 'wheat', true);
      world.buildings.setMothballed(FARM_ID, true);
      const summary = runWorldDay(world, createDayContext(game, world));
      expect(summary.stockSold.wheat).toBeGreaterThan(0);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('a Factory loses a day of experience for each day off, down to none (D-174)', () => {
      const mill = grant('Factory', 'flour');
      world.buildings.setExperience(mill, { experienceDays: 2, switchedFrom: { product: 'bread', experienceDays: 2 } });
      world.buildings.setMothballed(mill, true);
      const days = [1, 2, 3].map(() => {
        runWorldDay(world, createDayContext(game, world));
        const { experienceDays, switchedFrom } = world.buildings.get(mill);
        return [experienceDays, switchedFrom?.experienceDays ?? null];
      });
      expect(days).toEqual([[1, 1], [0, null], [0, null]]);
    });

    test('the daily cycle counts only running buildings for the day line', () => {
      world.buildings.setMothballed(FARM_ID, true);
      expect(game.advanceTime({ mode: 'days', days: 1 }).days[0].player.buildings).toBe(0);
    });

    test('unknown buildings are left alone', () => {
      expect(world.buildings.setMothballed(99, true)).toBe(false);
      expect(() => world.buildings.fadeExperienceDay(99)).not.toThrow();
    });
  });

  test('keeps its slot and its book value (D-172)', () => {
    const before = { slots: world.getBuildingSlots(), value: createBuildingPricer(game)(world) };
    world.buildings.setMothballed(FARM_ID, true);
    expect({ slots: world.getBuildingSlots(), value: createBuildingPricer(game)(world) }).toEqual(before);
  });

  test('is saved; a save from before M3.3 loads with every building running', () => {
    world.buildings.setMothballed(FARM_ID, true);
    const save = JSON.parse(JSON.stringify(getSaveData(game)));
    const buildingsIn = (data) => loadGame(data).findStellarObject(HOME_WORLD_ID).buildings;
    expect(buildingsIn(save).get(FARM_ID).mothballed).toBe(true);

    const old = JSON.parse(JSON.stringify(save).replaceAll(/,"mothballed":(true|false)/g, ''));
    expect(JSON.stringify(old)).not.toContain('mothballed');
    const loaded = loadGame(old);
    const home = loaded.findStellarObject(HOME_WORLD_ID);
    const summary = runWorldDay(home, createDayContext(loaded, home));
    expect(productionEntry(summary, FARM_ID)).toMatchObject({ mothballed: false });
    expect(summary.upkeep).toBeGreaterThan(0);
  });

  test('the dashboard, the stock panel and the world\'s properties say so', () => {
    land();
    grant('Farm');
    world.buildings.setMothballed(FARM_ID, true);
    expect(getCompanyDashboard(game, company).worlds[0].buildings.map(({ mothballed }) => mothballed)).toEqual([true, false]);
    expect(getCompanyStockState(game).buildings.map(({ mothballed }) => mothballed)).toEqual([true, false]);
    expect(world.describeBuildings(game.getBuildingsData()).map(({ count, mothballed }) => [count, mothballed]))
      .toEqual([[1, true], [1, false]]);
  });

  describe('the player\'s requests', () => {
    const OFF = { buildingId: FARM_ID, mothballed: true };

    test('need the ship at a world the company controls (D-171)', () => {
      for (const ask of [previewMothballAtCurrentObject, setMothballedAtCurrentObject]) {
        expect(ask(game, OFF)).toEqual({ success: false, reason: expect.stringContaining('docked or landed there') });
      }
      land();
      transferWorld(game, world, null);
      expect(setMothballedAtCurrentObject(game, OFF).success).toBe(false);
      expect(world.buildings.get(FARM_ID).mothballed).toBe(false);
    });

    test('refuse an unknown building or a request that doesn\'t say which way', () => {
      land();
      for (const request of [undefined, {}, { ...OFF, buildingId: 99 }, { buildingId: FARM_ID }]) {
        expect(previewMothballAtCurrentObject(game, request).success).toBe(false);
        expect(setMothballedAtCurrentObject(game, request).success).toBe(false);
      }
    });

    test('mothball and reopen, with a message', () => {
      land();
      expect(setMothballedAtCurrentObject(game, OFF))
        .toMatchObject({ success: true, message: `Farm at ${world.name} will be mothballed from tomorrow.` });
      expect(world.buildings.get(FARM_ID).mothballed).toBe(true);
      expect(setMothballedAtCurrentObject(game, { ...OFF, mothballed: false }).message)
        .toBe(`Farm at ${world.name} will run again from tomorrow.`);
      expect(world.buildings.get(FARM_ID).mothballed).toBe(false);
    });

    test('the preview changes nothing; reopening undoes what mothballing would bring', () => {
      land();
      const before = JSON.stringify(world.toJSON());
      const off = previewMothballAtCurrentObject(game, OFF);
      expect(JSON.stringify(world.toJSON())).toBe(before);
      expect(off).toEqual({ success: true, perDay: expect.any(Number), sellsTons: 0, losesExperience: false });
      world.buildings.setMothballed(FARM_ID, true);
      expect(previewMothballAtCurrentObject(game, { ...OFF, mothballed: false }).perDay).toBe(-off.perDay);
    });

    test('the preview warns of stored goods that would go up for sale and of fading experience', () => {
      land();
      company.addStock(world.id, 'wheat', 20);
      const mill = grant('Factory', 'flour');
      world.buildings.setExperience(mill, { experienceDays: 30, switchedFrom: null });
      // The mill keeps the wheat it uses; without it, wheat that isn't held sells
      const preview = previewMothballAtCurrentObject(game, { buildingId: mill, mothballed: true });
      expect(preview.losesExperience).toBe(true);
      expect(preview.sellsTons).toBeGreaterThan(0);

      company.setHeld(world.id, 'wheat', true);
      expect(previewMothballAtCurrentObject(game, { buildingId: mill, mothballed: true }).sellsTons).toBe(0);
      // Unheld goods sell anyway, so they are no reason to warn
      company.setHeld(world.id, 'wheat', false);
      world.buildings.remove(mill);
      expect(previewMothballAtCurrentObject(game, OFF).sellsTons).toBe(0);
    });

    test('a world without a market keeps its goods, so there is nothing to warn about', () => {
      land();
      company.addStock(world.id, 'wheat', 20);
      company.setHeld(world.id, 'wheat', true);
      world.marketState = null;
      expect(previewMothballAtCurrentObject(game, OFF)).toMatchObject({ success: true, sellsTons: 0 });
    });
  });
});
