const fs = require('fs');
const path = require('path');
const { Game } = require('./game');
const { Player } = require('./player');
const { NPC } = require('./npc');
const { Corporation } = require('./corporation');
const { System } = require('./universe');
const { StellarObject } = require('./stellarObject');
const {
  SAVE_VERSION,
  UnsupportedSaveError,
  getSaveData,
  saveGame,
  loadGame
} = require('./persistence');
const {
  createTestPlayerData,
  createTestSettings,
  createTestUniverse,
  giveCredits
} = require('./testFixtures');
const { REASONS } = require('./economy/money');
const { borrow } = require('./bank');

/**
 * Build an initialized game on the shared real-object fixture.
 * @returns {Game} Game with a player and company.
 */
function createSavedGameFixture() {
  const game = new Game(createTestUniverse(), createTestSettings());
  game.initializeGame(createTestPlayerData());
  return game;
}

/**
 * Save and load through JSON, as a real save file does.
 * @param {Game} game - Game to round-trip.
 * @returns {Game} Loaded game.
 */
function roundTrip(game) {
  return loadGame(JSON.parse(JSON.stringify(getSaveData(game))));
}

describe('persistence', () => {
  describe('getSaveData', () => {
    test('stamps the save-file format version', () => {
      expect(getSaveData(createSavedGameFixture()).saveVersion).toBe(SAVE_VERSION);
    });

    test('never writes internals', () => {
      expect(getSaveData(createSavedGameFixture())).not.toHaveProperty('internals');
    });

    test('saves the player\'s company by name, not as a nested copy', () => {
      const saveData = getSaveData(createSavedGameFixture());
      expect(saveData.player.corporationName).toBe('Test Corp');
      expect(saveData.player).not.toHaveProperty('corporation');
    });

    test('does not save the population growth divisor derived from settings', () => {
      const saveData = getSaveData(createSavedGameFixture());
      saveData.universe.stellarObjects.forEach((obj) => {
        expect(obj).not.toHaveProperty('populationGrowthDivisor');
      });
    });

    test('saves a game with no player yet', () => {
      const game = new Game(createTestUniverse(), createTestSettings());
      expect(getSaveData(game).player).toBeNull();
    });
  });

  describe('round trip', () => {
    test('a mid-game save loads back identical (#39)', () => {
      const game = createSavedGameFixture();
      game.advanceTicks(12, 'test');

      const world = game.findStellarObject(1);
      world.buildings.add('Mine', { product: 'metalOre' });
      world.buildings.add('Mine', { product: 'metalOre' });
      world.buildings.setCarries(2, { outputCarry: 0.5, upkeepCarry: { bread: 0.25 } });
      world.buildings.enqueue('Farm', { label: 'Farm', ticks: 4, product: 'cotton' });
      world.fighters = 3;
      world.population.current = 123456;
      world.marketState.inventory.wheat = 77;

      const player = game.getPlayer();
      giveCredits(player, 250, game.getMoney());
      player.addCargo('wheat', 9);
      player.stats.jumps = 4;
      player.landedOn = 1;

      const corporation = player.corporation;
      giveCredits(corporation, 5000, game.getMoney());
      expect(borrow(game, corporation, 1500).success).toBe(true);
      game.advanceTicks(10, 'test');
      expect(corporation.debtDays).toBe(1500);

      const npc = game.getNPCs()[0];
      npc.moveTo(1);
      npc.addCargo('water', 5);

      game.addExploredSystem(2);

      const before = getSaveData(game);
      const after = getSaveData(roundTrip(game));
      expect(after).toEqual(before);
    });

    test('money survives a save and load: every balance, the bank, the galaxy and the endowed total (M1.2)', () => {
      const game = createSavedGameFixture();
      const world = game.findStellarObject(1);
      giveCredits(world, 1234, game.getMoney());

      const loaded = roundTrip(game);

      expect(loaded.getMoney().getTotalEndowed()).toBe(game.getMoney().getTotalEndowed());
      expect(loaded.getBank().getBalance()).toBe(game.getBank().getBalance());
      expect(loaded.getGalaxy().getBalance()).toBe(game.getGalaxy().getBalance());
      expect(loaded.findStellarObject(1).getBalance()).toBe(world.getBalance());
      expect(loaded.auditMoney()).toEqual(expect.objectContaining({ balanced: true }));
    });

    test('loans in a save from before M1.9 become the credit line\'s debt', () => {
      const game = createSavedGameFixture();
      const saveData = JSON.parse(JSON.stringify(getSaveData(game)));
      const saved = saveData.corporations[0];
      delete saved.debt;
      delete saved.debtDays;
      saved.nextLoanId = 3;
      saved.loans = [
        { id: 1, principal: 5000, remainingBalance: 4000, interestRate: 5, repaymentRate: 2 },
        { id: 2, principal: 300, remainingBalance: 300, interestRate: 4, repaymentRate: 0 }
      ];

      const company = loadGame(saveData).getCorporations()[0];

      expect(company.getOutstandingDebt()).toBe(4300);
      expect(company.debtDays).toBe(0);
      expect(company).not.toHaveProperty('loans');
      expect(company).not.toHaveProperty('nextLoanId');
    });

    test('an overdraft survives a save and load (signed company cash)', () => {
      const game = createSavedGameFixture();
      const company = game.getPlayer().corporation;
      const cash = company.getBalance();
      game.getMoney().transfer(company, game.getBank(), cash + 300, REASONS.LOAN_REPAYMENT, { allowOverdraft: true });
      expect(company.getBalance()).toBe(-300);

      const loaded = roundTrip(game);

      expect(loaded.getPlayer().corporation.getBalance()).toBe(-300);
      expect(loaded.auditMoney().balanced).toBe(true);
    });

    test("the company's home world and its granted Farm survive a save and load (M1.1)", () => {
      const game = createSavedGameFixture();
      const homeWorldId = game.getPlayer().corporation.getHomeWorldId();

      const loaded = roundTrip(game);

      expect(homeWorldId).not.toBeNull();
      expect(loaded.getPlayer().corporation.getHomeWorldId()).toBe(homeWorldId);
      expect(loaded.findStellarObject(homeWorldId).buildings.list()).toEqual([
        { id: 1, type: 'Farm', product: 'wheat', outputCarry: 0, upkeepCarry: {},
        experienceDays: 0, switchedFrom: null, mothballed: false }
      ]);
    });

    test('a field added to a class later round-trips without being listed (#39)', () => {
      const game = createSavedGameFixture();
      game.getPlayer().corporation.futureField = { reputation: 7 };
      game.findStellarObject(2).futureField = ['note'];

      const loaded = roundTrip(game);

      expect(loaded.getPlayer().corporation.futureField).toEqual({ reputation: 7 });
      expect(loaded.findStellarObject(2).futureField).toEqual(['note']);
    });

    test('company stock, hold settings and the company\'s cargo round-trip (M2.2, SAVE_VERSION 4)', () => {
      const game = createSavedGameFixture();
      const company = game.getPlayer().corporation;
      const worldId = company.getHomeWorldId();
      company.addStock(worldId, 'wheat', 120);
      company.setHeld(worldId, 'wheat', true);
      game.getPlayer().addCompanyCargo('cotton', 15);

      const loaded = roundTrip(game);
      const loadedCompany = loaded.getPlayer().corporation;

      expect(SAVE_VERSION).toBe(4);
      expect(loadedCompany.getStock(worldId, 'wheat')).toBe(120);
      expect(loadedCompany.isHeld(worldId, 'wheat')).toBe(true);
      expect(loaded.getPlayer().getCompanyCargoQuantity('cotton')).toBe(15);
      expect(getSaveData(loaded)).toEqual(getSaveData(game));
    });

    test('a world\'s last retail day round-trips, and a save without one loads with none (M2.4, D-119)', () => {
      const game = createSavedGameFixture();
      const world = game.findStellarObject(game.getPlayer().corporation.getHomeWorldId());
      const record = { demand: { bread: 58 }, centers: [{ buildingId: 2, sold: { bread: 23 }, fromStock: { bread: 23 },
        fromMarket: {}, revenue: 1380, cost: 0 }], builtIn: { bread: 35 }, shortages: {} };
      world.setRetailDay(record);

      const loaded = roundTrip(game);
      expect(loaded.findStellarObject(world.id).getRetailDay()).toEqual(record);

      const data = getSaveData(game);
      const saved = data.universe.stellarObjects.find(object => object.id === world.id);
      delete saved.retailDay;
      expect(loadGame(data).findStellarObject(world.id).getRetailDay()).toBeNull();
    });

    test('building credits a world has spent stay spent after a load', () => {
      const game = createSavedGameFixture();
      const station = game.findStellarObject(2);
      const shipped = station.buildingCredits;
      station.buildingCredits = Math.max(0, shipped - 10);

      const loaded = roundTrip(game);

      expect(loaded.findStellarObject(2).buildingCredits).toBe(Math.max(0, shipped - 10));
    });

    test('recomputes the population growth divisor from current settings', () => {
      const loaded = roundTrip(createSavedGameFixture());
      expect(loaded.findStellarObject(1).populationGrowthDivisor).toBeGreaterThan(0);
    });
  });

  describe('restored types', () => {
    test('rebuilds real class instances with working methods', () => {
      const loaded = roundTrip(createSavedGameFixture());

      expect(loaded.getUniverse().systems[0]).toBeInstanceOf(System);
      expect(loaded.findStellarObject(1)).toBeInstanceOf(StellarObject);
      expect(loaded.getPlayer()).toBeInstanceOf(Player);
      expect(loaded.getCorporations()[0]).toBeInstanceOf(Corporation);
      expect(typeof loaded.getCorporations()[0].calculateTotalValue).toBe('function');
    });

    test('restores NPCs as NPC instances that keep their behaviour (#40)', () => {
      const game = createSavedGameFixture();
      expect(game.getNPCs().length).toBeGreaterThan(0);

      const npc = roundTrip(game).getNPCs()[0];

      expect(npc).toBeInstanceOf(NPC);
      npc.moveTo(3);
      expect(npc.location).toBe(3);
      expect(npc.currentSystem).toBe(3);
      npc.addCargo('wheat', 2);
      expect(npc.getCargoQuantity('wheat')).toBe(2);
    });

    test('re-links the player to the same company instance the game holds', () => {
      const loaded = roundTrip(createSavedGameFixture());
      expect(loaded.getPlayer().corporation).toBe(loaded.findCorporation('Test Corp'));
      expect(loaded.getPlayer().corporation.stellarObjects).toEqual([3]);
    });

    test('leaves the player without a company when the save names none', () => {
      const saveData = getSaveData(createSavedGameFixture());
      saveData.player.corporationName = null;
      expect(loadGame(saveData).getPlayer().corporation).toBeUndefined();
    });
  });

  describe('time after loading', () => {
    test('restores the tick count', () => {
      const game = createSavedGameFixture();
      game.advanceTicks(10, 'test');
      expect(roundTrip(game).getTicks()).toBe(10);
    });

    test('treats a missing tick count as zero', () => {
      const saveData = getSaveData(createSavedGameFixture());
      delete saveData.ticks;
      expect(loadGame(saveData).getTicks()).toBe(0);
    });

    test('gives the loaded game its own event bus with worlds subscribed', () => {
      const game = createSavedGameFixture();
      const oldListener = jest.fn();
      game.getEventBus().on('tick', oldListener);
      game.findStellarObject(1).buildings.enqueue('Farm', { ticks: 2, product: 'wheat' });

      const loaded = roundTrip(game);
      loaded.advanceTicks(2, 'test');

      expect(oldListener).not.toHaveBeenCalled();
      expect(loaded.findStellarObject(1).buildings.countBuilt('Farm')).toBe(1);
    });

    test('lets the player jump after loading', () => {
      const loaded = roundTrip(createSavedGameFixture());
      const result = loaded.jumpToSystem(2);
      expect(result.success).toBe(true);
      expect(loaded.getPlayer().location).toBe(2);
    });
  });

  describe('refusing saves it cannot read', () => {
    test('refuses a save without a format version', () => {
      const saveData = getSaveData(createSavedGameFixture());
      delete saveData.saveVersion;

      expect(() => loadGame(saveData)).toThrow(UnsupportedSaveError);
      try {
        loadGame(saveData);
      } catch (error) {
        expect(error.code).toBe('UNSUPPORTED_SAVE_VERSION');
        expect(error.foundVersion).toBeUndefined();
      }
    });

    test('refuses a save from a different format version', () => {
      const saveData = getSaveData(createSavedGameFixture());
      saveData.saveVersion = SAVE_VERSION + 1;
      expect(() => loadGame(saveData)).toThrow(UnsupportedSaveError);
    });

    test('refuses an empty save', () => {
      expect(() => loadGame(null)).toThrow(UnsupportedSaveError);
    });

    test('fails clearly on an unknown stellar object type', () => {
      const saveData = getSaveData(createSavedGameFixture());
      saveData.universe.stellarObjects[0].type = 'Dyson Sphere';
      expect(() => loadGame(saveData)).toThrow('unknown stellar object type "Dyson Sphere"');
    });
  });

  describe('save files', () => {
    const filename = 'persistence-test-save';
    const savePath = path.join(__dirname, '..', 'saves', `${filename}.json`);

    afterEach(() => {
      if (fs.existsSync(savePath)) fs.unlinkSync(savePath);
    });

    test('writes a save file and loads it back by name', () => {
      const game = createSavedGameFixture();

      expect(saveGame(game, filename)).toBe(savePath);
      expect(fs.existsSync(savePath)).toBe(true);

      const loaded = loadGame(filename);
      expect(loaded.getPlayer().name).toBe('TestPlayer');
      expect(getSaveData(loaded)).toEqual(getSaveData(game));
    });

    test('Game delegates save and load to this module', () => {
      const game = createSavedGameFixture();
      game.saveGame(filename);
      expect(Game.loadGame(filename).getSaveData()).toEqual(game.getSaveData());
    });

    test('throws when a named save file does not exist', () => {
      expect(() => loadGame('no-such-save')).toThrow('Save file not found');
    });
  });
});
