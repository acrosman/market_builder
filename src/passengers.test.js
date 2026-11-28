const { Game } = require('./game');
const { createTestPlayerData } = require('./testFixtures');

// Tests for src/passengers.js, exercised through the Game.loadPassengers /
// Game.unloadPassengers delegates the renderer calls.
describe('Passengers', () => {
  describe('LoadPassengers and UnloadPassengers', () => {
    let game;
    let stellarObject;

    beforeEach(() => {
      const { Universe, System } = require('./universe');
      const { StellarObject } = require('./stellarObject');
      const fs = require('fs');
      const path = require('path');

      const universe = new Universe();
      const system1 = new System(1, 'Test System');
      universe.systems.push(system1);

      const dataDir = 'data/default/en-us';
      const stellarObjectsData = JSON.parse(
        fs.readFileSync(path.join(__dirname, '..', dataDir, 'stellarObjects.json'), 'utf-8')
      );

      stellarObject = new StellarObject(
        1, 'Planet', 'Earth-like', 1, stellarObjectsData.Planet, 'Test Planet', dataDir
      );
      stellarObject.population = { current: 500000, limit: 1000000, growthRate: 2 };
      universe.stellarObjects.push(stellarObject);

      const settings = {
        starting_credits: 10000,
        initial_ship: 'Cargo Hauler',
        data_directory: dataDir
      };

      game = new Game(universe, settings);
      game.initializeGame(createTestPlayerData());
      game.getPlayer().location = 1;
      game.getPlayer().landedOn = 1;
    });

    test('loadPassengers rejects a NaN passenger count without corrupting state', () => {
      const result = game.loadPassengers(1, parseInt('', 10));

      expect(result.success).toBe(false);
      expect(result.message).toBe('Invalid passenger count');
      expect(stellarObject.population.current).toBe(500000);
      expect(game.getPlayer().cargo.passengers).toBeUndefined();
      expect(game.calculateCargoUsed()).not.toBeNaN();
    });

    test('loadPassengers rejects a zero or negative passenger count', () => {
      expect(game.loadPassengers(1, 0).message).toBe('Invalid passenger count');
      expect(game.loadPassengers(1, -5).message).toBe('Invalid passenger count');
      expect(stellarObject.population.current).toBe(500000);
    });

    test('loadPassengers fails when the location has no population limit', () => {
      stellarObject.population = { current: 0, limit: 0, growthRate: -100 };

      const result = game.loadPassengers(1, 50);

      expect(result.success).toBe(false);
      expect(result.message).toContain('too low');
      expect(stellarObject.population.current).toBe(0);
    });

    test('loadPassengers fails when the player is not docked or landed there', () => {
      game.getPlayer().landedOn = null;
      game.getPlayer().dockedAt = null;

      const result = game.loadPassengers(1, 10);

      expect(result.success).toBe(false);
      expect(result.message).toContain('docked or landed');
      expect(stellarObject.population.current).toBe(500000);
    });

    test('loadPassengers fails when stellar object not found', () => {
      const result = game.loadPassengers(999, 10);
      expect(result.success).toBe(false);
      expect(result.message).toBe('Stellar object not found');
    });

    test('loadPassengers fails when population is too low', () => {
      stellarObject.population = { current: 100, limit: 1000000, growthRate: 2 };
      const result = game.loadPassengers(1, 10);
      expect(result.success).toBe(false);
      expect(result.message).toContain('too low');
    });

    test('loadPassengers fails when requesting more than available', () => {
      const result = game.loadPassengers(1, 999999);
      expect(result.success).toBe(false);
      expect(result.message).toContain('passengers available');
    });

    test('loadPassengers succeeds with valid conditions', () => {
      const result = game.loadPassengers(1, 10);
      expect(result.success).toBe(true);
      expect(game.getPlayer().cargo.passengers).toBe(10);
    });

    test('loadPassengers fails when insufficient cargo space', () => {
      game.getPlayer().cargo.wheat = 10000; // Fill cargo
      const result = game.loadPassengers(1, 10);
      expect(result.success).toBe(false);
      expect(result.message).toContain('cargo space');
    });

    test('unloadPassengers fails when not at correct location', () => {
      game.getPlayer().cargo.passengers = 10;
      game.getPlayer().dockedAt = null;
      game.getPlayer().landedOn = null;

      const result = game.unloadPassengers(1, 10);
      expect(result.success).toBe(false);
      expect(result.message).toContain('docked or landed');
    });

    test('unloadPassengers fails when stellar object not found', () => {
      game.getPlayer().cargo.passengers = 10;
      game.getPlayer().landedOn = 999; // Set player at location 999 (which doesn't exist)
      const result = game.unloadPassengers(999, 10);
      expect(result.success).toBe(false);
      expect(result.message).toBe('Stellar object not found');
    });

    test('unloadPassengers fails when no passengers on board', () => {
      const result = game.unloadPassengers(1, 5);
      expect(result.success).toBe(false);
      expect(result.message).toBe('No passengers in cargo');
    });

    test('unloadPassengers fails with invalid count', () => {
      game.getPlayer().cargo.passengers = 10;
      const result = game.unloadPassengers(1, 0);
      expect(result.success).toBe(false);
      expect(result.message).toBe('Invalid passenger count');
    });

    test('unloadPassengers fails when trying to unload more than carrying', () => {
      game.getPlayer().cargo.passengers = 5;
      const result = game.unloadPassengers(1, 10);
      expect(result.success).toBe(false);
      expect(result.message).toContain('only have 5');
    });

    test('unloadPassengers fails when population limit reached', () => {
      stellarObject.population = { current: 999990, limit: 1000000, growthRate: 2 };
      game.getPlayer().cargo.passengers = 20;
      const result = game.unloadPassengers(1, 20);
      expect(result.success).toBe(false);
      expect(result.message).toContain('only accept');
    });

    test('unloadPassengers succeeds and removes passengers entry when count reaches 0', () => {
      game.getPlayer().cargo.passengers = 10;
      const result = game.unloadPassengers(1, 10);
      expect(result.success).toBe(true);
      expect(game.getPlayer().cargo.passengers).toBeUndefined();
    });

    test('unloadPassengers succeeds partially', () => {
      game.getPlayer().cargo.passengers = 20;
      const result = game.unloadPassengers(1, 10);
      expect(result.success).toBe(true);
      expect(game.getPlayer().cargo.passengers).toBe(10);
    });
  });
});
