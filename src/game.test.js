const fs = require('fs');
const path = require('path');
const { Game } = require('./game');
const { Player } = require('./player');
const { NPC } = require('./npc');
const { createTestPlayerData, createTestSettings, createTestUniverse, giveCredits, createTestGame } = require('./testFixtures');
const { REASONS } = require('./economy/money');
const { Reserve } = require('./economy/reserve');
const { Corporation } = require('./corporation');

/**
 * Set a money holder's balance to an exact amount through the game's Money, so its audit stays balanced:
 * credits are endowed to raise a balance, and paid to the bank to lower one.
 * @param {Game} game - Initialized game.
 * @param {Object} holder - Player, company or other money holder in the game.
 * @param {number} amount - Balance the holder should have.
 * @returns {void}
 * @example
 * setBalance(game, game.getPlayer(), 400);
 */
function setBalance(game, holder, amount) {
  const current = holder.getBalance();
  if (amount > current) {
    giveCredits(holder, amount - current, game.getMoney());
  } else if (amount < current) {
    game.getMoney().transfer(holder, game.getBank(), current - amount, REASONS.LOAN_REPAYMENT);
  }
}

/**
 * Set the player company's cash to an exact amount, replacing the starting package's cash.
 * @param {Game} game - Initialized game.
 * @param {number} amount - Cash the company should hold.
 * @returns {void}
 * @example
 * setCompanyCash(game, 700);
 */
function setCompanyCash(game, amount) {
  setBalance(game, game.getPlayer().corporation, amount);
}

describe('Game Module', () => {
  let mockUniverse;
  let mockSettings;
  let savesDir;

  beforeEach(() => {
    // Setup mock universe
    mockUniverse = {
      systems: [
        { id: 0, name: 'Alpha' },
        { id: 1, name: 'Beta' },
        { id: 2, name: 'Gamma' }
      ],
      stellarObjects: [
        {
          id: 0,
          type: 'Planet',
          className: 'Earth-like',
          location: 0,
          value: 0,
          owner: 'Independent',
          calculateValue: function (_baseValues) {
            this.value = 10000;
            return this.value;
          },
          setOwner: function (ownerName) {
            this.owner = ownerName || 'Independent';
          },
          onTick: function (_data) {
            // Mock tick handler for tests
          }
        },
        {
          id: 1,
          type: 'Station',
          className: 'Trading Post',
          location: 1,
          value: 0,
          owner: 'Independent',
          calculateValue: function (_baseValues) {
            this.value = 5000;
            return this.value;
          },
          setOwner: function (ownerName) {
            this.owner = ownerName || 'Independent';
          },
          onTick: function (_data) {
            // Mock tick handler for tests
          }
        },
        {
          id: 2,
          type: 'Planet',
          className: 'Farm World',
          location: 2,
          value: 0,
          owner: 'Independent',
          calculateValue: function (_baseValues) {
            this.value = 15000;
            return this.value;
          },
          setOwner: function (ownerName) {
            this.owner = ownerName || 'Independent';
          },
          onTick: function (_data) {
            // Mock tick handler for tests
          }
        }
      ]
    };

    // Setup mock settings
    mockSettings = {
      initial_ship: 'Cargo Hauler',
      food_per_person: 1,
      starting_credits: 1000,
      data_directory: 'data/default/en-us'
    };

    // Create saves directory if it doesn't exist
    savesDir = path.join(__dirname, '../saves');
    if (!fs.existsSync(savesDir)) {
      fs.mkdirSync(savesDir);
    }
  });

  afterEach(() => {
    // Clean up test save files
    const testSavePath = path.join(savesDir, 'test-save.json');
    if (fs.existsSync(testSavePath)) {
      fs.unlinkSync(testSavePath);
    }
  });

  describe('Game Class', () => {
    let game;

    beforeEach(() => {
      game = new Game(mockUniverse, mockSettings);
    });

    test('initializes with correct default values', () => {
      expect(game.getUniverse()).toBe(mockUniverse);
      expect(game.getSettings()).toBe(mockSettings);
      expect(game.getPlayer()).toBeNull();
      expect(game.getNPCs()).toEqual([]);
      expect(game.getTurn()).toBe(0);
    });

    test('initializes game with player and NPCs', () => {
      const playerData = createTestPlayerData();

      game.initializeGame(playerData);

      expect(game.getPlayer()).toBeTruthy();
      expect(game.getPlayer().name).toBe('TestPlayer');
      expect(game.getPlayer().pronouns).toEqual(playerData.pronouns);
      expect(game.getPlayer().description).toBe(playerData.description);
      expect(game.getPlayer().corporation).toBeTruthy();
      expect(game.getPlayer().corporation.name).toBe('Test Corp');
      expect(game.getPlayer().corporation.description).toBe('A test corporation');
      expect(game.getPlayer().corporation.isPlayerOwned).toBe(true);
      expect(game.getNPCs().length).toBe(2); // One for each system except starting system
    });

    test('initializes game with fallback corporation data when not provided', () => {
      const playerData = {
        name: 'TestPlayer',
        pronouns: { subject: 'they', object: 'them', possessive: 'their', reflexive: 'themself' },
        description: 'Test player description'
        // No corporation data
      };

      game.initializeGame(playerData);

      expect(game.getPlayer().corporation).toBeDefined();
      expect(game.getPlayer().corporation.name).toBe('Unknown Corp');
      expect(game.getPlayer().corporation.description).toBe('A trading company');
    });

    test('gives the player company its starting package: cash, a home Farm World and its Farm', () => {
      const testGame = new Game(createTestUniverse(), createTestSettings());
      testGame.initializeGame(createTestPlayerData());

      const corporation = testGame.getPlayer().corporation;
      const homeWorld = testGame.findStellarObject(3); // Harvest, the fixture's Farm World in system 3

      expect(corporation.getTotalCashReserves()).toBe(testGame.getInternals().start.companyCash);
      expect(corporation.getHomeWorldId()).toBe(3);
      expect(corporation.stellarObjects).toEqual([3]);
      expect(homeWorld.owner).toBe(corporation.name);
      expect(homeWorld.buildings).toEqual({ Farm: { count: 1, product: 'wheat' } });
      expect(homeWorld.buildingsUnderConstruction).toEqual([]);
    });

    test('starts the player in System 1, away from the home world, with both systems explored', () => {
      const testGame = new Game(createTestUniverse(), createTestSettings());
      testGame.initializeGame(createTestPlayerData());

      expect(testGame.getPlayer().location).toBe(1);
      expect(testGame.getPlayer().landedOn).toBeNull();
      expect(testGame.getExploredSystems().sort()).toEqual([1, 3]);
      expect(testGame.findStellarObject(1).owner).toBe('Independent');
    });

    test('player state names the home world and its system for the interface', () => {
      const testGame = new Game(createTestUniverse(), createTestSettings());
      testGame.initializeGame(createTestPlayerData());

      expect(testGame.getPlayerState().corporation.homeWorld).toEqual({
        id: 3,
        name: 'Harvest',
        systemId: 3,
        systemName: 'Gamma'
      });
      expect(testGame.getHomeWorldSummary(null)).toBeNull();
      expect(testGame.getHomeWorldSummary({ getHomeWorldId: () => 99 })).toBeNull();
    });

    test('ignores company cash sent by the renderer', () => {
      const testGame = new Game(createTestUniverse(), createTestSettings());
      const playerData = createTestPlayerData();
      playerData.corporation.cashReserves = 999999;
      testGame.initializeGame(playerData);

      expect(testGame.getPlayer().corporation.getTotalCashReserves())
        .toBe(testGame.getInternals().start.companyCash);
    });

    test('does not assign Farm World if none exists outside system 1', () => {
      // Create a universe with no Farm World outside system 1
      const limitedUniverse = {
        systems: mockUniverse.systems,
        stellarObjects: [
          {
            id: 0,
            type: 'Planet',
            className: 'Earth-like',
            location: 1,
            value: 0,
            owner: 'Independent',
            calculateValue: function (_baseValues) {
              this.value = 10000;
              return this.value;
            },
            setOwner: function (ownerName) {
              this.owner = ownerName || 'Independent';
            },
            onTick: function (_data) {
              // Mock tick handler for tests
            }
          }
        ]
      };

      const limitedGame = new Game(limitedUniverse, mockSettings);
      const playerData = createTestPlayerData();

      limitedGame.initializeGame(playerData);

      // Corporation should exist but have no stellar objects
      expect(limitedGame.getPlayer().corporation.stellarObjects.length).toBe(0);
    });


    test('gets current location state', () => {
      game.initializeGame('TestPlayer');
      const state = game.getCurrentLocationState();

      expect(state.system).toBe(mockUniverse.systems[1]);
      expect(state.objects).toEqual([{ ...mockUniverse.stellarObjects[1], buildingSummary: [] }]);
      expect(Array.isArray(state.npcs)).toBe(true);
    });

    test('location state names each building and what it makes (D-52)', () => {
      const realGame = createTestGame();
      const homeWorld = realGame.findStellarObject(realGame.getPlayer().corporation.getHomeWorldId());
      realGame.getPlayer().moveTo(homeWorld.location);

      const listed = realGame.getCurrentLocationState().objects.find(obj => obj.id === homeWorld.id);

      expect(listed.buildingSummary).toEqual([
        { type: 'Farm', label: 'Farm', count: 1, product: 'wheat', productLabel: 'Wheat' }
      ]);
      expect(listed.population).toEqual(homeWorld.population);
    });

    test('gets player state', () => {
      const playerData = createTestPlayerData();

      game.initializeGame(playerData);
      const state = game.getPlayerState();

      expect(state.name).toBe('TestPlayer');
      expect(state.credits).toBe(mockSettings.starting_credits);
      expect(state.ship).toBe(mockSettings.initial_ship);
      expect(state.cargo).toEqual({});
      expect(state.stats).toBeTruthy();
      expect(state.corporation).toBeTruthy();
      expect(state.corporation.name).toBe('Test Corp');
      expect(state.corporation.description).toBe('A test corporation');
      expect(typeof state.corporation.value).toBe('number');
      expect(state.corporation.value).toBeGreaterThanOrEqual(0);
      expect(state.corporation.cashReserves).toBe(game.getInternals().start.companyCash);
      expect(state.corporation.totalCashReserves).toBe(game.getInternals().start.companyCash);
    });

    test('player state names a missing corporation with the localized label', () => {
      game.initializeGame(createTestPlayerData());
      game.getPlayer().corporation = null;

      expect(game.getPlayerState().corporation.name).toBe('None');
    });


    describe('Docking', () => {
      test('dockAtStation returns success when docking at valid station', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0; // Set player location to system 0

        // Update mock data to have a station
        game.getUniverse().stellarObjects = [
          { id: 100, type: 'Space Station', name: 'Trading Post', location: 0, className: 'Trading Post' }
        ];

        const result = game.dockAtStation(100);

        expect(result.success).toBe(true);
        expect(result.dockedObject.name).toBe('Trading Post');
        expect(game.getPlayer().dockedAt).toBe(100);
        expect(game.getPlayer().landedOn).toBeNull();
        expect(game.getPlayer().stats.trades).toBe(1);
      });

      test('dockAtStation returns error when station does not exist', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getUniverse().stellarObjects = [];

        const result = game.dockAtStation(999);

        expect(result.success).toBe(false);
        expect(result.reason).toBe('Station does not exist');
      });

      test('dockAtStation returns error when station is not in current system', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        game.getUniverse().stellarObjects = [
          { id: 100, type: 'Space Station', name: 'Trading Post', location: 1 }
        ];

        const result = game.dockAtStation(100);

        expect(result.success).toBe(false);
        expect(result.reason).toBe('Station is not in your current system');
      });

      test('dockAtStation returns error when trying to dock at non-station', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        game.getUniverse().stellarObjects = [
          { id: 100, type: 'Planet', name: 'Earth', location: 0, className: 'Earth-like' }
        ];

        const result = game.dockAtStation(100);

        expect(result.success).toBe(false);
        expect(result.reason).toBe('Cannot dock at this object');
      });
    });

    describe('Landing', () => {
      test('landOnPlanet returns success when landing on valid planet', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        game.getUniverse().stellarObjects = [
          { id: 100, type: 'Planet', name: 'Earth', location: 0, className: 'Earth-like' }
        ];

        const result = game.landOnPlanet(100);

        expect(result.success).toBe(true);
        expect(result.landedObject.name).toBe('Earth');
        expect(game.getPlayer().landedOn).toBe(100);
        expect(game.getPlayer().dockedAt).toBeNull();
        expect(game.getPlayer().stats.trades).toBe(1);
      });

      test('landOnPlanet returns success when landing on valid asteroid', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        game.getUniverse().stellarObjects = [
          { id: 100, type: 'Asteroid', name: 'IceAsteroid', location: 0, className: 'Ice' }
        ];

        const result = game.landOnPlanet(100);

        expect(result.success).toBe(true);
        expect(result.landedObject.name).toBe('IceAsteroid');
        expect(game.getPlayer().landedOn).toBe(100);
      });

      test('landing on the home world returns it with its buildings and what they make (#73 hand test)', () => {
        const game = createTestGame();
        const homeWorld = game.findStellarObject(game.getPlayer().corporation.getHomeWorldId());
        game.getPlayer().location = homeWorld.location;

        const result = game.landOnPlanet(homeWorld.id);

        expect(result.success).toBe(true);
        expect(result.landedObject.id).toBe(homeWorld.id);
        expect(result.landedObject.buildingSummary).toEqual([
          expect.objectContaining({ type: 'Farm', count: 1, product: 'wheat', productLabel: 'Wheat' })
        ]);
      });

      test('docking returns the station with a building summary', () => {
        const game = createTestGame();
        const station = game.getUniverse().stellarObjects.find(obj => obj.type === 'Space Station');
        game.getPlayer().location = station.location;

        const result = game.dockAtStation(station.id);

        expect(result.success).toBe(true);
        expect(result.dockedObject.id).toBe(station.id);
        expect(result.dockedObject.buildingSummary).toEqual([]);
      });

      test('landOnPlanet returns error when planet does not exist', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getUniverse().stellarObjects = [];

        const result = game.landOnPlanet(999);

        expect(result.success).toBe(false);
        expect(result.reason).toBe('Planet does not exist');
      });

      test('landOnPlanet returns error when planet is not in current system', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        game.getUniverse().stellarObjects = [
          { id: 100, type: 'Planet', name: 'Earth', location: 1 }
        ];

        const result = game.landOnPlanet(100);

        expect(result.success).toBe(false);
        expect(result.reason).toBe('Planet is not in your current system');
      });

      test('landOnPlanet returns error when trying to land on non-planet/asteroid', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        game.getUniverse().stellarObjects = [
          { id: 100, type: 'Space Station', name: 'Station', location: 0 }
        ];

        const result = game.landOnPlanet(100);

        expect(result.success).toBe(false);
        expect(result.reason).toBe('Can only land on planets or asteroids');
      });

      test('landing clears previous docked status', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;
        game.getPlayer().dockedAt = 50; // Previously docked

        game.getUniverse().stellarObjects = [
          { id: 100, type: 'Planet', name: 'Earth', location: 0 }
        ];

        const result = game.landOnPlanet(100);

        expect(result.success).toBe(true);
        expect(game.getPlayer().landedOn).toBe(100);
        expect(game.getPlayer().dockedAt).toBeNull();
      });

      test('docking clears previous landed status', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;
        game.getPlayer().landedOn = 50; // Previously landed

        game.getUniverse().stellarObjects = [
          { id: 100, type: 'Space Station', name: 'Station', location: 0 }
        ];

        const result = game.dockAtStation(100);

        expect(result.success).toBe(true);
        expect(game.getPlayer().dockedAt).toBe(100);
        expect(game.getPlayer().landedOn).toBeNull();
      });

      test('docking at station fully recharges ship energy', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        // Deplete ship energy to simulate having traveled
        const maxEnergy = game.getPlayer().shipMaxEnergy;
        game.getPlayer().shipEnergy = maxEnergy * 0.3; // 30% energy remaining

        game.getUniverse().stellarObjects = [
          { id: 100, type: 'Space Station', name: 'Station', location: 0 }
        ];

        const result = game.dockAtStation(100);

        expect(result.success).toBe(true);
        expect(game.getPlayer().shipEnergy).toBe(maxEnergy);
        expect(game.getPlayer().shipEnergy).toBe(game.getPlayer().shipMaxEnergy);
      });

      test('landing on planet fully recharges ship energy', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        // Deplete ship energy to simulate having traveled
        const maxEnergy = game.getPlayer().shipMaxEnergy;
        game.getPlayer().shipEnergy = maxEnergy * 0.5; // 50% energy remaining

        game.getUniverse().stellarObjects = [
          { id: 100, type: 'Planet', name: 'Earth', location: 0, className: 'Earth-like' }
        ];

        const result = game.landOnPlanet(100);

        expect(result.success).toBe(true);
        expect(game.getPlayer().shipEnergy).toBe(maxEnergy);
        expect(game.getPlayer().shipEnergy).toBe(game.getPlayer().shipMaxEnergy);
      });

      test('landing on asteroid fully recharges ship energy', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        // Deplete ship energy significantly
        const maxEnergy = game.getPlayer().shipMaxEnergy;
        game.getPlayer().shipEnergy = 100; // Very low energy

        game.getUniverse().stellarObjects = [
          { id: 100, type: 'Asteroid', name: 'Mining Base', location: 0, className: 'Metal' }
        ];

        const result = game.landOnPlanet(100);

        expect(result.success).toBe(true);
        expect(game.getPlayer().shipEnergy).toBe(maxEnergy);
        expect(game.getPlayer().shipEnergy).toBe(game.getPlayer().shipMaxEnergy);
      });
    });

    describe('Building Construction', () => {
      function createBuildableObject(overrides = {}) {
        const baseObject = {
          id: 100,
          type: 'Planet',
          className: 'Earth-like',
          name: 'Build World',
          location: 0,
          owner: 'Test Corp',
          capabilities: { buildings: true, market: true, shields: true, cannons: true },
          buildingLimit: 10,
          buildingCredits: 5000,
          marketState: { inventory: { metal: 200 } },
          findControllingCorporation(player, corporations) {
            const ownedCorporations = player?.getOwnedCorporations(corporations) || [];

            return ownedCorporations.find((corporation) =>
              corporation?.name && corporation.name === this.owner
            ) ||
            ownedCorporations.find((corporation) =>
              Array.isArray(corporation?.stellarObjects) &&
              corporation.stellarObjects.some(
                (assetId) => Number(assetId) === Number(this.id)
              )
            ) ||
            null;
          },
          getBuildableBuildingOptions: jest.fn((buildingsData) => {
            if (!buildingsData || !buildingsData.Mine) {
              return [];
            }

            return [{ type: 'Mine', buildCost: buildingsData.Mine.buildCost }];
          }),
          constructBuilding: jest.fn((buildingType) => {
            if (buildingType !== 'Mine') {
              return { success: false, reason: 'Unknown building type' };
            }

            return { success: true, buildingType: 'Mine', ticksRemaining: 10 };
          })
        };
        return {
          ...baseObject,
          ...overrides,
          capabilities: { ...baseObject.capabilities, ...(overrides.capabilities || {}) }
        };
      }

      test('returns buildable buildings when docked at controlled object with resources', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        const object = createBuildableObject();
        game.getUniverse().stellarObjects = [object];
        game.getPlayer().dockedAt = object.id;

        const options = game.getBuildableBuildingsForCurrentObject();

        expect(options.length).toBeGreaterThan(0);
        expect(options.some(opt => opt.type === 'Mine')).toBe(true);
      });

      test('returns no build options when building data cannot be loaded', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        const object = createBuildableObject();
        game.getUniverse().stellarObjects = [object];
        game.getPlayer().dockedAt = object.id;
        jest.spyOn(game, 'getBuildingsData').mockReturnValue(null);

        const options = game.getBuildableBuildingsForCurrentObject();

        expect(options).toEqual([]);
        expect(object.getBuildableBuildingOptions).toHaveBeenCalledWith(null, expect.any(Object), expect.any(Object));
      });

      test('lists build options even when local credits are insufficient', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        const object = createBuildableObject({ buildingCredits: 0 });
        game.getUniverse().stellarObjects = [object];
        game.getPlayer().landedOn = object.id;

        const options = game.getBuildableBuildingsForCurrentObject();

        expect(options.length).toBeGreaterThan(0);
        expect(options.some(opt => opt.type === 'Mine')).toBe(true);
        expect(object.getBuildableBuildingOptions).toHaveBeenCalledWith(
          expect.any(Object),
          expect.objectContaining({ refinedMetal: expect.any(Object) }),
          expect.objectContaining({ pricing: expect.any(Object) })
        );
      });

      test('returns buildable buildings when landed at corporation asset even if owner label is stale', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        const object = createBuildableObject({ owner: 'Independent' });
        game.getUniverse().stellarObjects = [object];
        game.getPlayer().corporation.stellarObjects = [object.id];
        game.getPlayer().landedOn = object.id;

        const options = game.getBuildableBuildingsForCurrentObject();

        expect(options.length).toBeGreaterThan(0);
        expect(options.some(opt => opt.type === 'Mine')).toBe(true);
      });

      test('returns buildable buildings when player corporation reference is missing but corp is marked player-owned', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        const object = createBuildableObject({ owner: 'Test Corp' });
        game.getUniverse().stellarObjects = [object];
        game.getPlayer().corporation = null;
        game.setCorporations([{
          name: 'Test Corp',
          isPlayerOwned: true,
          stellarObjects: [object.id]
        }]);
        game.getPlayer().landedOn = object.id;

        const options = game.getBuildableBuildingsForCurrentObject();

        expect(options.length).toBeGreaterThan(0);
        expect(options.some(opt => opt.type === 'Mine')).toBe(true);
      });

      test('buildBuildingAtCurrentObject rejects when player does not control object', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        const object = createBuildableObject({ owner: 'Rival Corp' });
        game.getUniverse().stellarObjects = [object];
        game.getPlayer().landedOn = object.id;

        const result = game.buildBuildingAtCurrentObject('Mine');

        expect(result.success).toBe(false);
        expect(result.reason).toBe('You do not control this stellar object');
      });

      test('buildBuildingAtCurrentObject queues construction on the current object', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;

        const object = createBuildableObject();
        game.getUniverse().stellarObjects = [object];
        game.getPlayer().landedOn = object.id;

        const result = game.buildBuildingAtCurrentObject('Mine');

        expect(result.success).toBe(true);
        expect(result.ticksRemaining).toBe(10);
        expect(result.objectId).toBe(object.id);
        expect(object.constructBuilding).toHaveBeenCalledWith(
          'Mine',
          expect.any(Object),
          expect.objectContaining({
            availableCredits: expect.any(Number),
            pay: expect.any(Function)
          }),
          {
            goodsData: expect.objectContaining({ refinedMetal: expect.any(Object) }),
            internals: expect.objectContaining({ pricing: expect.any(Object) })
          },
          {}
        );
        expect(object.constructBuilding.mock.calls[0][1]).toEqual(expect.objectContaining({ Mine: expect.any(Object) }));
      });

      test('buildBuildingAtCurrentObject pays from the controlling company first', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        setCompanyCash(game, 700);
        setBalance(game, game.getPlayer(), 0);
        game.getPlayer().location = 0;

        const object = createBuildableObject();
        game.getUniverse().stellarObjects = [object];
        game.getPlayer().landedOn = object.id;

        game.buildBuildingAtCurrentObject('Mine');

        const payment = object.constructBuilding.mock.calls[0][2];
        const world = new Reserve('stand-in world');
        expect(payment.availableCredits).toBe(700);
        expect(payment.pay({ world, toWorld: 500 })).toBe(true);
        expect(game.getPlayer().corporation.getBalance()).toBe(200);
        expect(world.getBalance()).toBe(500);
      });

      test("buildBuildingAtCurrentObject tops the company up from the player's credits", () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        setCompanyCash(game, 200);
        setBalance(game, game.getPlayer(), 400);
        game.getPlayer().location = 0;

        const object = createBuildableObject();
        game.getUniverse().stellarObjects = [object];
        game.getPlayer().landedOn = object.id;

        game.buildBuildingAtCurrentObject('Mine');

        const payment = object.constructBuilding.mock.calls[0][2];
        expect(payment.availableCredits).toBe(600);
        expect(payment.pay({ world: new Reserve('stand-in world'), toWorld: 450, toGalaxy: 50 })).toBe(true);
        expect(game.getPlayer().corporation.getBalance()).toBe(0);
        expect(game.getPlayer().getBalance()).toBe(100);
        expect(game.getGalaxy().getBalance()).toBe(game.getInternals().money.galaxyReserves + 50);
      });

      test('buildBuildingAtCurrentObject moves nothing when the company and player together fall short', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        setCompanyCash(game, 200);
        setBalance(game, game.getPlayer(), 100);
        game.getPlayer().location = 0;

        const object = createBuildableObject();
        game.getUniverse().stellarObjects = [object];
        game.getPlayer().landedOn = object.id;

        game.buildBuildingAtCurrentObject('Mine');

        const payment = object.constructBuilding.mock.calls[0][2];
        expect(payment.pay({ world: new Reserve('stand-in world'), toWorld: 500 })).toBe(false);
        expect(game.getPlayer().corporation.getBalance()).toBe(200);
        expect(game.getPlayer().getBalance()).toBe(100);
      });

      test('buildBuildingAtCurrentObject charges the exact owner-name match over an earlier corporation with a stale asset match', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData({
          corporation: {
            name: 'Stale Asset Corp',
            description: 'Owns a stale asset reference to the object'
          }
        }));
        setCompanyCash(game, 900);
        setBalance(game, game.getPlayer(), 0);
        game.getPlayer().location = 0;

        const object = createBuildableObject({ owner: 'Real Owner Corp' });
        game.getUniverse().stellarObjects = [object];
        game.getPlayer().landedOn = object.id;

        // The player's primary corporation (first in owned-corporation order) has a
        // stale asset reference to this object but is not its actual owner. A second,
        // later corporation is the object's exact owner and must be the one charged.
        game.getPlayer().corporation.stellarObjects = [object.id];
        const realOwner = new Corporation('Real Owner Corp', '', true);
        giveCredits(realOwner, 300, game.getMoney());
        game.setCorporations([game.getPlayer().corporation, realOwner]);

        game.buildBuildingAtCurrentObject('Mine');

        const payment = object.constructBuilding.mock.calls[0][2];
        expect(payment.availableCredits).toBe(300);
        expect(payment.pay({ world: new Reserve('stand-in world'), toWorld: 200 })).toBe(true);
        expect(realOwner.getBalance()).toBe(100);
        expect(game.getPlayer().corporation.getBalance()).toBe(900);
      });
    });
  });

  describe('Time Tick System', () => {
    describe('advanceTicks', () => {
      test('should increment ticks counter', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());

        expect(game.getTicks()).toBe(0);

        game.advanceTicks(1, 'test');
        expect(game.getTicks()).toBe(1);

        game.advanceTicks(5, 'test');
        expect(game.getTicks()).toBe(6);
      });

      test('should emit tick event with correct data', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());

        const listener = jest.fn();
        game.getEventBus().on('tick', listener);

        const result = game.advanceTicks(1, 'jump');

        expect(listener).toHaveBeenCalledTimes(1);
        expect(listener).toHaveBeenCalledWith(
          expect.objectContaining({
            ticks: 1,
            delta: 1,
            action: 'jump'
          })
        );
        expect(result).toEqual({ ticks: 1, delta: 1, action: 'jump', notices: [], days: [] });
      });

      test('should emit multiple tick events for multiple advances', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());

        const listener = jest.fn();
        game.getEventBus().on('tick', listener);

        game.advanceTicks(1, 'jump');
        game.advanceTicks(1, 'dock');
        game.advanceTicks(1, 'land');

        expect(listener).toHaveBeenCalledTimes(3);
        expect(game.getTicks()).toBe(3);
      });

      test('should emit one event per tick when advancing multiple ticks', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());

        const listener = jest.fn();
        game.getEventBus().on('tick', listener);

        game.advanceTicks(5, 'test');

        // Should emit 5 separate events, one for each tick
        expect(listener).toHaveBeenCalledTimes(5);
        expect(game.getTicks()).toBe(5);

        // Verify each call had incrementing tick counts
        expect(listener).toHaveBeenNthCalledWith(1, expect.objectContaining({ ticks: 1 }));
        expect(listener).toHaveBeenNthCalledWith(2, expect.objectContaining({ ticks: 2 }));
        expect(listener).toHaveBeenNthCalledWith(3, expect.objectContaining({ ticks: 3 }));
        expect(listener).toHaveBeenNthCalledWith(4, expect.objectContaining({ ticks: 4 }));
        expect(listener).toHaveBeenNthCalledWith(5, expect.objectContaining({ ticks: 5 }));
      });

      test('should emit delta of 1 on every tick regardless of the clock', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());

        const listener = jest.fn();
        game.getEventBus().on('tick', listener);

        game.advanceTicks(3, 'test');

        // delta is elapsed time per event; ticks is the cumulative clock
        expect(listener).toHaveBeenNthCalledWith(1, { ticks: 1, delta: 1, action: 'test', notify: expect.any(Function) });
        expect(listener).toHaveBeenNthCalledWith(2, { ticks: 2, delta: 1, action: 'test', notify: expect.any(Function) });
        expect(listener).toHaveBeenNthCalledWith(3, { ticks: 3, delta: 1, action: 'test', notify: expect.any(Function) });
      });
    });

    // Regression coverage for the cumulative-vs-delta tick bug. The mock stellar
    // objects above use no-op onTick handlers, so only a real StellarObject wired
    // to a real Game exercises the contract end to end.
    describe('real StellarObject subscribed to a real Game', () => {
      const buildRealUniverse = () => {
        const { StellarObject } = require('./stellarObject');
        const typeDetails = {
          market: true,
          buildings: true,
          shipyard: false,
          shields: false,
          cannons: false,
          fighters: false,
          resistance: false,
          classes: {
            'Earth-like': {
              description: 'Integration test planet',
              populationLimit: 8000000000,
              initialPopulationPercent: [30, 30],
              reproductionRate: 5,
              buildingCredits: 0,
              buildingLimit: 150,
              productivityModifiers: { metal: 5, food: 7, chemicals: 6, energy: 8 }
            }
          }
        };

        const obj = new StellarObject(0, 'Planet', 'Earth-like', 0, typeDetails, 'Test Planet');

        return {
          universe: {
            systems: [{ id: 0, name: 'Alpha' }],
            stellarObjects: [obj]
          },
          obj
        };
      };

      test('should advance construction by elapsed time, not by the game clock', () => {
        const { universe, obj } = buildRealUniverse();
        const game = new Game(universe, mockSettings);
        game.initializeGame(createTestPlayerData());

        obj.buildingsUnderConstruction = [{ type: 'Warehouse', ticksRemaining: 10 }];

        // Nine ticks of elapsed time must not finish a ten-tick build
        game.advanceTicks(9, 'test');
        expect(obj.buildingsUnderConstruction).toHaveLength(1);
        expect(obj.buildingsUnderConstruction[0].ticksRemaining).toBe(1);
        expect(obj.buildings.Warehouse).toBeUndefined();

        // The tenth completes it exactly once
        game.advanceTicks(1, 'test');
        expect(obj.buildingsUnderConstruction).toHaveLength(0);
        expect(obj.buildings.Warehouse.count).toBe(1);
      });

      test('should not compound construction progress as the clock grows', () => {
        const { universe, obj } = buildRealUniverse();
        const game = new Game(universe, mockSettings);
        game.initializeGame(createTestPlayerData());

        // Run the clock well past any build cost before queueing work
        game.advanceTicks(100, 'test');
        obj.buildingsUnderConstruction = [{ type: 'Warehouse', ticksRemaining: 5 }];

        // At tick 100 the old code subtracted 100 per tick and finished instantly
        game.advanceTicks(1, 'test');
        expect(obj.buildingsUnderConstruction[0].ticksRemaining).toBe(4);
        expect(obj.buildings.Warehouse).toBeUndefined();
      });

      test('a funded company builds a Farm on a world it controls, paying for credits and goods (M0.6 exit check)', () => {
        const { universe, obj } = buildRealUniverse();
        const game = new Game(universe, mockSettings);
        game.initializeGame(createTestPlayerData());
        const company = game.findCorporation('Test Corp');
        obj.owner = company.name;
        obj.buildingCredits = 0;
        obj.marketState = { inventory: { refinedMetal: 100, lumber: 140 } };
        setCompanyCash(game, 5000);
        game.getPlayer().location = 0;
        game.getPlayer().landedOn = obj.id;

        const option = game.getBuildableBuildingsForCurrentObject().find(entry => entry.type === 'Farm');
        expect(option.goodsCost.map(entry => entry.label)).toEqual(['Refined Metal', 'Lumber']);
        const goodsTotal = option.goodsTotal;
        expect(goodsTotal).toBeGreaterThan(0);

        const result = game.buildBuildingAtCurrentObject('Farm');

        expect(result).toEqual(expect.objectContaining({ success: true, buildingType: 'Farm', goodsCost: goodsTotal }));
        expect(company.getTotalCashReserves()).toBe(5000 - 500 - goodsTotal);
        expect(obj.marketState.inventory).toEqual({ refinedMetal: 95, lumber: 135 });

        // One Farm per world: a second is refused and costs nothing.
        const again = game.buildBuildingAtCurrentObject('Farm');
        expect(again.success).toBe(false);
        expect(company.getTotalCashReserves()).toBe(5000 - 500 - goodsTotal);

        game.advanceTicks(2, 'test');
        expect(obj.buildings.Farm.count).toBe(1);
      });

      test('should grow population by elapsed ticks, not by the triangular sum', () => {
        const { universe, obj } = buildRealUniverse();
        const game = new Game(universe, mockSettings);
        game.initializeGame(createTestPlayerData());

        const start = obj.population.current;
        const growthFactor = 1 + (obj.population.growthRate / obj.populationGrowthDivisor);

        game.advanceTicks(10, 'test');

        // Ten ticks of compounding, not growthFactor ** 55
        const expected = Math.min(
          Math.floor(start * Math.pow(growthFactor, 10)),
          obj.population.limit
        );
        expect(obj.population.current).toBeLessThanOrEqual(expected);
        expect(obj.population.current).toBeLessThan(
          Math.floor(start * Math.pow(growthFactor, 55))
        );
      });
    });

    describe('tick events on player actions', () => {
      test('jumpToSystem should advance ticks by 1', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;
        game.getUniverse().systems = [
          { id: 0, name: 'Alpha', connections: { 1: 5 } }, // 5 tick cost to jump to system 1
          { id: 1, name: 'Beta', connections: { 0: 5 } }
        ];

        const listener = jest.fn();
        game.getEventBus().on('tick', listener);

        game.jumpToSystem(1);

        expect(game.getTicks()).toBe(5); // Should advance by connection cost
        expect(listener).toHaveBeenCalledTimes(5); // Should emit 5 tick events
        expect(listener).toHaveBeenCalledWith(
          expect.objectContaining({ action: 'jump' })
        );
      });

      test('dockAtStation should advance ticks by 1', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;
        game.getUniverse().stellarObjects = [
          { id: 100, type: 'Space Station', name: 'Station Alpha', location: 0 }
        ];

        const listener = jest.fn();
        game.getEventBus().on('tick', listener);

        game.dockAtStation(100);

        expect(game.getTicks()).toBe(1);
        expect(listener).toHaveBeenCalledWith(
          expect.objectContaining({ action: 'dock' })
        );
      });

      test('landOnPlanet should advance ticks by 1', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;
        game.getUniverse().stellarObjects = [
          { id: 100, type: 'Planet', name: 'Earth', location: 0, className: 'Earth-like' }
        ];

        const listener = jest.fn();
        game.getEventBus().on('tick', listener);

        game.landOnPlanet(100);

        expect(game.getTicks()).toBe(1);
        expect(listener).toHaveBeenCalledWith(
          expect.objectContaining({ action: 'land' })
        );
      });

      test('takeOff should advance ticks by 1', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;
        game.getPlayer().landedOn = 100;

        const listener = jest.fn();
        game.getEventBus().on('tick', listener);

        game.takeOff();

        expect(game.getTicks()).toBe(1);
        expect(listener).toHaveBeenCalledWith(
          expect.objectContaining({ action: 'takeoff' })
        );
      });

      test('multiple actions should accumulate ticks', () => {
        const game = new Game(mockUniverse, mockSettings);
        game.initializeGame(createTestPlayerData());
        game.getPlayer().location = 0;
        game.getUniverse().systems = [
          { id: 0, name: 'Alpha', connections: { 1: 3 } }, // 3 tick cost
          { id: 1, name: 'Beta', connections: { 0: 3 } }
        ];
        game.getUniverse().stellarObjects = [
          { id: 100, type: 'Planet', name: 'Earth', location: 1, className: 'Earth-like' }
        ];

        const listener = jest.fn();
        game.getEventBus().on('tick', listener);

        game.jumpToSystem(1);
        expect(game.getTicks()).toBe(3); // Jump costs 3 ticks

        game.landOnPlanet(100);
        expect(game.getTicks()).toBe(4); // Land costs 1 tick

        game.takeOff();
        expect(game.getTicks()).toBe(5); // Takeoff costs 1 tick

        expect(listener).toHaveBeenCalledTimes(5); // 3 + 1 + 1 = 5 total tick events
      });
    });

  });

  describe('TakeOff', () => {
    test('takeOff returns error when not docked or landed', () => {
      const game = new Game(mockUniverse, mockSettings);
      game.initializeGame(createTestPlayerData());
      game.getPlayer().dockedAt = null;
      game.getPlayer().landedOn = null;

      const result = game.takeOff();

      expect(result.success).toBe(false);
      expect(result.reason).toBe('Not docked or landed');
    });
  });

  describe('ValidateJump', () => {
    test('validateJump returns invalid when target system does not exist', () => {
      const game = new Game(mockUniverse, mockSettings);
      game.initializeGame(createTestPlayerData());

      const result = game.validateJump(9999);

      expect(result.valid).toBe(false);
      expect(result.reason).toBe('Target system does not exist');
    });

    test('validateJump returns invalid when no connection to target', () => {
      const game = new Game(mockUniverse, mockSettings);
      game.initializeGame(createTestPlayerData());
      game.getPlayer().location = 0;
      game.getUniverse().systems = [
        { id: 0, name: 'Alpha', connections: {} },
        { id: 1, name: 'Beta', connections: {} }
      ];

      const result = game.validateJump(1);

      expect(result.valid).toBe(false);
      expect(result.reason).toBe('No direct connection to target system');
    });

    test('validateJump returns invalid when not enough energy', () => {
      const game = new Game(mockUniverse, mockSettings);
      game.initializeGame(createTestPlayerData());
      game.getPlayer().location = 0;
      game.getUniverse().systems = [
        { id: 0, name: 'Alpha', connections: { 1: 5 } },
        { id: 1, name: 'Beta', connections: { 0: 5 } }
      ];
      game.getPlayer().shipEnergy = 0;
      game.getPlayer().energyPerJump = 10;

      const result = game.validateJump(1);

      expect(result.valid).toBe(false);
      expect(result.reason).toBe('Not enough energy for jump');
    });

    test('jumpToSystem returns error when jump is invalid', () => {
      const game = new Game(mockUniverse, mockSettings);
      game.initializeGame(createTestPlayerData());

      const result = game.jumpToSystem(9999);

      expect(result.success).toBe(false);
    });
  });

  describe('BuyGood and SellGood', () => {
    let game;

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

      const stellarObject = new StellarObject(
        1, 'Planet', 'Earth-like', 1, stellarObjectsData.Planet, 'Test Planet', dataDir
      );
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
      game.getMarket().initializeMarkets();

      // Set up controlled inventory
      stellarObject.marketState.inventory = { wheat: 100 };
    });

    test('buyGood delegates to market and succeeds', () => {
      const result = game.buyGood(1, 'wheat', 5);
      expect(result.success).toBe(true);
    });

    test('buyGood delegates to market and fails when not available', () => {
      const result = game.buyGood(1, 'wheat', 999);
      expect(result.success).toBe(false);
    });

    test('sellGood delegates to market and succeeds', () => {
      game.getPlayer().cargo.wheat = 10;
      const result = game.sellGood(1, 'wheat', 5);
      expect(result.success).toBe(true);
    });

    test('sellGood delegates to market and fails when no cargo', () => {
      const result = game.sellGood(1, 'wheat', 5);
      expect(result.success).toBe(false);
    });

    test('a buy charges exactly the quoted total and moves the stock', () => {
      const player = game.getPlayer();
      const creditsBefore = player.credits;
      const quoted = game.quoteTrade(1, 'wheat', 5, 'buy');

      const result = game.buyGood(1, 'wheat', 5);

      expect(result).toEqual(expect.objectContaining({ success: true, total: quoted.total }));
      expect(player.credits).toBe(creditsBefore - quoted.total);
      expect(game.findStellarObject(1).getMarketStock('wheat')).toBe(95);
    });

    test('trading is refused when the player has taken off', () => {
      game.getPlayer().landedOn = null;
      const result = game.buyGood(1, 'wheat', 5);
      expect(result).toEqual(expect.objectContaining({ success: false, reason: 'not_at_location' }));
    });
  });


  describe('CalculateCargoUsed and RechargeShipEnergy', () => {
    test('calculateCargoUsed delegates to market', () => {
      const game = new Game(mockUniverse, mockSettings);
      game.initializeGame(createTestPlayerData());

      const result = game.calculateCargoUsed();
      expect(typeof result).toBe('number');
    });

    test('rechargeShipEnergy adds energy up to max', () => {
      const game = new Game(mockUniverse, mockSettings);
      game.initializeGame(createTestPlayerData());
      game.getPlayer().shipMaxEnergy = 100;
      game.getPlayer().shipEnergy = 50;
      game.getPlayer().energyRecharge = 10;

      game.rechargeShipEnergy();

      expect(game.getPlayer().shipEnergy).toBe(60);
    });

    test('rechargeShipEnergy does not exceed max energy', () => {
      const game = new Game(mockUniverse, mockSettings);
      game.initializeGame(createTestPlayerData());
      game.getPlayer().shipMaxEnergy = 100;
      game.getPlayer().shipEnergy = 95;
      game.getPlayer().energyRecharge = 10;

      game.rechargeShipEnergy();

      expect(game.getPlayer().shipEnergy).toBe(100);
    });

    test('rechargeShipEnergy does nothing when at max energy', () => {
      const game = new Game(mockUniverse, mockSettings);
      game.initializeGame(createTestPlayerData());
      game.getPlayer().shipMaxEnergy = 100;
      game.getPlayer().shipEnergy = 100;
      game.getPlayer().energyRecharge = 10;

      game.rechargeShipEnergy();

      expect(game.getPlayer().shipEnergy).toBe(100);
    });
  });

  describe('Accessors', () => {
    let game;

    beforeEach(() => {
      game = new Game(mockUniverse, mockSettings);
    });

    describe('constructor validation', () => {
      test('rejects a missing or non-object universe', () => {
        expect(() => new Game(null, mockSettings)).toThrow(TypeError);
        expect(() => new Game([], mockSettings)).toThrow(TypeError);
      });

      test('rejects a missing or non-object settings value', () => {
        expect(() => new Game(mockUniverse, null)).toThrow(TypeError);
        expect(() => new Game(mockUniverse, 'settings')).toThrow(TypeError);
      });

      test('rejects a non-object internals value', () => {
        expect(() => new Game(mockUniverse, mockSettings, null)).toThrow(TypeError);
        expect(() => new Game(mockUniverse, mockSettings, 'internals')).toThrow(TypeError);
      });
    });

    describe('internals', () => {
      test('defaults to the shipped data/game_internals.json', () => {
        expect(game.getInternals().schemaVersion).toBe(1);
      });

      test('uses the internals passed to the constructor', () => {
        const fixture = { schemaVersion: 1, testValue: 42 };
        const tuned = new Game(mockUniverse, mockSettings, fixture);
        expect(tuned.getInternals()).toBe(fixture);
      });

    });

    describe('universe and settings', () => {
      test('getUniverse returns the configured universe', () => {
        expect(game.getUniverse()).toBe(mockUniverse);
      });

      test('exposes no universe setter, because Market caches its own reference', () => {
        expect(game.setUniverse).toBeUndefined();
        expect(game.getMarket().universe).toBe(game.getUniverse());
      });

      test('getSettings returns the configured settings', () => {
        expect(game.getSettings()).toBe(mockSettings);
      });

      test('getDataDirectory returns the configured directory', () => {
        expect(game.getDataDirectory()).toBe('data/default/en-us');
      });

      test('getDataDirectory falls back to the default directory', () => {
        const gameWithoutDataDir = new Game(mockUniverse, { initial_ship: 'Cargo Hauler' });
        expect(gameWithoutDataDir.getDataDirectory()).toBe('data/default/en-us');
      });

      test('getEventBus and getMarket return the session collaborators', () => {
        expect(typeof game.getEventBus().emit).toBe('function');
        expect(typeof game.getMarket().initializeMarkets).toBe('function');
      });
    });

    describe('player', () => {
      test('getPlayer returns null before initialization', () => {
        expect(game.getPlayer()).toBeNull();
      });

      test('setPlayer accepts a Player instance', () => {
        const player = new Player('Accessor Captain', mockSettings);
        game.setPlayer(player);
        expect(game.getPlayer()).toBe(player);
      });

      test('setPlayer rejects values that are not Player instances', () => {
        expect(() => game.setPlayer({ name: 'Not a player' })).toThrow(TypeError);
        expect(() => game.setPlayer(null)).toThrow(TypeError);
        expect(game.getPlayer()).toBeNull();
      });
    });

    describe('npcs', () => {
      test('addNPC appends to the NPC list', () => {
        const npc = new NPC(5, 'trader', 5);
        game.addNPC(npc);
        expect(game.getNPCs()).toEqual([npc]);
      });

      test('addNPC rejects non-object values', () => {
        expect(() => game.addNPC('npc')).toThrow(TypeError);
        expect(game.getNPCs()).toEqual([]);
      });

      test('getNPCs returns a copy that cannot mutate game state', () => {
        game.addNPC(new NPC(5, 'trader', 5));
        const npcs = game.getNPCs();
        npcs.push(new NPC(6, 'trader', 6));
        expect(game.getNPCs().length).toBe(1);
      });

      test('setNPCs accepts serialized NPC data', () => {
        game.setNPCs([{ id: 1, type: 'trader' }]);
        expect(game.getNPCs()).toEqual([{ id: 1, type: 'trader' }]);
      });

      test('setNPCs rejects non-arrays and arrays holding non-objects', () => {
        expect(() => game.setNPCs('npcs')).toThrow(TypeError);
        expect(() => game.setNPCs([null])).toThrow(TypeError);
        expect(game.getNPCs()).toEqual([]);
      });
    });

    describe('corporations', () => {
      test('addCorporation appends to the corporation list', () => {
        const corporation = { name: 'Accessor Corp' };
        game.addCorporation(corporation);
        expect(game.getCorporations()).toEqual([corporation]);
      });

      test('addCorporation rejects non-object values', () => {
        expect(() => game.addCorporation('Accessor Corp')).toThrow(TypeError);
        expect(game.getCorporations()).toEqual([]);
      });

      test('getCorporations returns a copy that cannot mutate game state', () => {
        game.addCorporation({ name: 'Accessor Corp' });
        game.getCorporations().push({ name: 'Sneaky Corp' });
        expect(game.getCorporations().length).toBe(1);
      });

      test('setCorporations rejects non-arrays and arrays holding non-objects', () => {
        expect(() => game.setCorporations({})).toThrow(TypeError);
        expect(() => game.setCorporations([undefined])).toThrow(TypeError);
        expect(game.getCorporations()).toEqual([]);
      });

      test('findCorporation matches by name', () => {
        const corporation = { name: 'Accessor Corp' };
        game.addCorporation(corporation);
        expect(game.findCorporation('Accessor Corp')).toBe(corporation);
      });

      test('findCorporation returns null for unknown or invalid names', () => {
        expect(game.findCorporation('Missing Corp')).toBeNull();
        expect(game.findCorporation('')).toBeNull();
        expect(game.findCorporation(null)).toBeNull();
      });
    });

    describe('turn and tick counters', () => {
      test('setTurn and setTicks store non-negative integers', () => {
        game.setTurn(4);
        game.setTicks(12);
        expect(game.getTurn()).toBe(4);
        expect(game.getTicks()).toBe(12);
      });

      test('setTurn rejects negative, fractional, and non-numeric values', () => {
        expect(() => game.setTurn(-1)).toThrow(TypeError);
        expect(() => game.setTurn(1.5)).toThrow(TypeError);
        expect(() => game.setTurn('3')).toThrow(TypeError);
        expect(game.getTurn()).toBe(0);
      });

      test('setTicks rejects negative, fractional, and non-numeric values', () => {
        expect(() => game.setTicks(-1)).toThrow(TypeError);
        expect(() => game.setTicks(1.5)).toThrow(TypeError);
        expect(() => game.setTicks(NaN)).toThrow(TypeError);
        expect(game.getTicks()).toBe(0);
      });
    });

    describe('explored systems', () => {
      test('addExploredSystem records a new system once', () => {
        expect(game.addExploredSystem(3)).toBe(true);
        expect(game.addExploredSystem(3)).toBe(false);
        expect(game.getExploredSystems()).toEqual([3]);
      });

      test('hasExploredSystem reports visited systems', () => {
        game.addExploredSystem(3);
        expect(game.hasExploredSystem(3)).toBe(true);
        expect(game.hasExploredSystem(4)).toBe(false);
      });

      test('getExploredSystems returns a copy that cannot mutate game state', () => {
        game.addExploredSystem(3);
        game.getExploredSystems().push(99);
        expect(game.getExploredSystems()).toEqual([3]);
      });

      test('setExploredSystems replaces the list and rejects non-arrays', () => {
        game.setExploredSystems([1, 2]);
        expect(game.getExploredSystems()).toEqual([1, 2]);
        expect(() => game.setExploredSystems('1,2')).toThrow(TypeError);
        expect(game.getExploredSystems()).toEqual([1, 2]);
      });
    });

    describe('getMessage', () => {
      test('resolves a localized message from game_messages.json', () => {
        expect(game.getMessage('navigation.reasons.cannot_dock', {}, 'fallback'))
          .toBe('Cannot dock at this object');
      });

      test('replaces message tokens', () => {
        expect(game.getMessage('passengers.insufficient_available', { availablePassengers: 7 }, 'fallback'))
          .toBe('Only 7 passengers available');
      });

      test('returns the fallback when the key is missing', () => {
        expect(game.getMessage('navigation.reasons.does_not_exist', {}, 'fallback text'))
          .toBe('fallback text');
      });
    });

    describe('quoteTrade', () => {
      test('delegates to the market manager', () => {
        const quoted = { success: true, total: 42 };
        const marketSpy = jest.spyOn(game.getMarket(), 'quoteTrade').mockReturnValue(quoted);

        expect(game.quoteTrade(1, 'wheat', 3, 'sell')).toBe(quoted);
        expect(marketSpy).toHaveBeenCalledWith(1, 'wheat', 3, 'sell');

        marketSpy.mockRestore();
      });
    });
  });
});
