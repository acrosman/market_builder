const { Corporation } = require('./corporation');
const { EventBus } = require('./eventBus');
const { Player } = require('./player');
const { NPC } = require('./npc');
const { Market } = require('./market');
const { getLocalizedGameMessage } = require('./gameMessages');
const { createLogger } = require('./logger');
const { loadContent } = require('./contentCache');
const { loadInternals } = require('./internals');
const { loadRecipes } = require('./recipes');
const { loadPassengers, unloadPassengers } = require('./passengers');
const navigation = require('./navigation');
const construction = require('./construction');
const clock = require('./time/clock');
const { applyStartingPackage } = require('./startingPackage');
const { createGameMoney, assertGameMoney, getMoneyHolders, auditMoney } = require('./economy/gameMoney');
const { openBooks } = require('./economy/openBooks');
const { createStockPricer } = require('./economy/companyStock');
const { createBuildingPricer } = require('./companyValue');
const { getHomeWorldSummary } = require('./companyWorlds');
const { openLedgers } = require('./economy/companyReports');

const logger = createLogger('Game');

const DEFAULT_DATA_DIRECTORY = 'data/default/en-us';

/**
 * Throw when a value is not a non-null object.
 * @param {*} value - Value to validate.
 * @param {string} label - Property name used in the error message.
 * @returns {void}
 * @throws {TypeError} When the value is not a non-null object.
 * @example
 * assertObject(universe, 'universe');
 */
function assertObject(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${label} must be a non-null object`);
  }
}

/**
 * Throw when a value is not an array of non-null objects.
 * @param {*} value - Value to validate.
 * @param {string} label - Property name used in the error message.
 * @returns {void}
 * @throws {TypeError} When the value is not an array of objects.
 * @example
 * assertObjectArray(npcs, 'npcs');
 */
function assertObjectArray(value, label) {
  if (!Array.isArray(value)) {
    throw new TypeError(`${label} must be an array`);
  }
  if (value.some(entry => entry === null || typeof entry !== 'object')) {
    throw new TypeError(`${label} must only contain non-null objects`);
  }
}

/**
 * Throw when a value is not an integer greater than or equal to zero.
 * @param {*} value - Value to validate.
 * @param {string} label - Property name used in the error message.
 * @returns {void}
 * @throws {TypeError} When the value is not a non-negative integer.
 * @example
 * assertNonNegativeInteger(ticks, 'ticks');
 */
function assertNonNegativeInteger(value, label) {
  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError(`${label} must be a non-negative integer`);
  }
}

/**
 * Main game state manager.
 *
 * All mutable state is reached through the accessor methods below. Callers
 * should never read or write the backing properties directly so that type and
 * range checks stay in one place.
 */
class Game {

  /**
   * Create a game session.
   * @param {Object} universe - Universe instance holding systems and stellar objects.
   * @param {Object} settings - Resolved game settings.
   * @param {Object} [internals] - Language-independent tuning from
   *   `data/game_internals.json`. Defaults to the shipped file; pass a fixture in tests.
   * @example
   * const game = new Game(universe, gameSettings);
   * const tuned = new Game(universe, gameSettings, { schemaVersion: 1 });
   */
  constructor(universe, settings, internals = loadInternals()) {
    assertObject(universe, 'universe');
    assertObject(settings, 'settings');
    assertObject(internals, 'internals');

    this.universe = universe;
    this.settings = settings;
    this.internals = internals;
    this.player = null;
    this.npcs = [];
    this.corporations = []; // List of all corporations in the game
    this.turn = 0;
    this.ticks = 0; // Track game time in ticks
    this.exploredSystems = []; // List of system ids the player has explored
    this.eventBus = new EventBus(); // Event system for tick events
    this.market = new Market(universe, settings, internals, () => this.getMoney(), () => this.getPriceIndex()); // Market management
    this.economy = createGameMoney(); // Money totals, bank, galaxy and galaxy prices (src/economy/gameMoney.js)
  }

  /**
   * The game's money: the only way balances change. See `src/economy/money.js`.
   * @returns {Money} Money for this game.
   * @example
   * game.getMoney().transfer(player, company, 500, REASONS.OWNER_INVESTMENT);
   */
  getMoney() {
    return this.economy.money;
  }

  /**
   * The bank's reserve: the source of all lending.
   * @returns {Reserve} Bank reserve.
   * @example
   * const reserves = game.getBank().getBalance();
   */
  getBank() {
    return this.economy.bank;
  }

  /**
   * The wider galaxy's reserve: paid for construction imports.
   * @returns {Reserve} Galaxy reserve.
   * @example
   * const galaxy = game.getGalaxy();
   */
  getGalaxy() {
    return this.economy.galaxy;
  }

  /**
   * What each good is worth across the galaxy today (M2.5). See `src/economy/priceIndex.js`.
   * @returns {PriceIndex} The price index.
   * @example
   * game.getPriceIndex().getLevel('bread'); // 0.92
   */
  getPriceIndex() {
    return this.economy.priceIndex;
  }

  /**
   * Adopt a saved money state. Only `loadGame()` calls this. See `src/economy/gameMoney.js`.
   * @param {{money: Money, bank: Reserve, galaxy: Reserve, priceIndex: PriceIndex}} state - From `restoreGameMoney()`.
   * @returns {void}
   * @throws {TypeError} When any part is the wrong type.
   * @example
   * game.restoreMoney(restoreGameMoney(saveData));
   */
  restoreMoney(state) {
    this.economy = assertGameMoney(state);
  }

  /**
   * Every money holder, grouped by kind. See `src/economy/gameMoney.js`.
   * @returns {Object<string, Object[]>} Holders by kind.
   * @example
   * const holders = game.getMoneyHolders();
   */
  getMoneyHolders() {
    return getMoneyHolders(this);
  }

  /**
   * Check money conservation for this game. See `src/economy/gameMoney.js`.
   * @returns {Object} Audit result.
   * @example
   * expect(game.auditMoney().balanced).toBe(true);
   */
  auditMoney() {
    return auditMoney(this);
  }

  /**
   * Get the universe for this game session.
   * Read-only by design: Market caches its own universe reference and stellar
   * objects subscribe to tick events at setup, so swapping the universe on a
   * live Game would leave both out of sync. Build a new Game instead.
   * @returns {Object} Universe instance.
   * @example
   * const systems = game.getUniverse().systems;
   */
  getUniverse() {
    return this.universe;
  }

  /**
   * Get the resolved game settings.
   * @returns {Object} Game settings.
   * @example
   * const startingCredits = game.getSettings().starting_credits;
   */
  getSettings() {
    return this.settings;
  }

  /**
   * Get the language-independent tuning for this game session.
   * Read-only: the shipped file is a shared, frozen object, and internals are
   * never saved, so a loaded game always uses the current file.
   * @returns {Object} Internals from `data/game_internals.json`.
   * @example
   * const version = game.getInternals().schemaVersion;
   */
  getInternals() {
    return this.internals;
  }

  /**
   * Get the configured content data directory, falling back to the default.
   * @returns {string} Relative data directory path.
   * @example
   * const dataDir = game.getDataDirectory();
   */
  getDataDirectory() {
    return this.settings.data_directory || DEFAULT_DATA_DIRECTORY;
  }

  /**
   * Get the event bus used for tick notifications.
   * @returns {Object} EventBus instance.
   * @example
   * game.getEventBus().subscribe('tick', stellarObject);
   */
  getEventBus() {
    return this.eventBus;
  }

  /**
   * Get the market manager for this game session.
   * @returns {Object} Market instance.
   * @example
   * game.getMarket().initializeMarkets();
   */
  getMarket() {
    return this.market;
  }

  /**
   * Get the active player.
   * @returns {Object|null} Player instance, or null before initialization.
   * @example
   * const credits = game.getPlayer().credits;
   */
  getPlayer() {
    return this.player;
  }

  /**
   * Set the active player.
   * @param {Object} player - Player instance.
   * @returns {void}
   * @throws {TypeError} When the value is not a Player instance.
   * @example
   * game.setPlayer(new Player('Captain', settings));
   */
  setPlayer(player) {
    if (!(player instanceof Player)) {
      throw new TypeError('player must be a Player instance');
    }
    this.player = player;
  }

  /**
   * Get the NPC traders in this game session.
   * @returns {Object[]} Shallow copy of the NPC list.
   * @example
   * const localNpcs = game.getNPCs().filter(npc => npc.currentSystem === 1);
   */
  getNPCs() {
    return [...this.npcs];
  }

  /**
   * Replace the NPC trader list.
   * @param {Object[]} npcs - NPC instances or serialized NPC data.
   * @returns {void}
   * @throws {TypeError} When the value is not an array of objects.
   * @example
   * game.setNPCs(saveData.npcs);
   */
  setNPCs(npcs) {
    assertObjectArray(npcs, 'npcs');
    this.npcs = [...npcs];
  }

  /**
   * Add a single NPC trader to the game.
   * @param {Object} npc - NPC instance.
   * @returns {void}
   * @throws {TypeError} When the NPC is not an object.
   * @example
   * game.addNPC(new NPC(2, 'trader', 2));
   */
  addNPC(npc) {
    assertObject(npc, 'npc');
    this.npcs.push(npc);
  }

  /**
   * Get every corporation in this game session.
   * @returns {Object[]} Shallow copy of the corporation list.
   * @example
   * const playerCompanies = player.getOwnedCorporations(game.getCorporations());
   */
  getCorporations() {
    return [...this.corporations];
  }

  /**
   * Replace the corporation list.
   * @param {Object[]} corporations - Corporation instances.
   * @returns {void}
   * @throws {TypeError} When the value is not an array of objects.
   * @example
   * game.setCorporations(rebuiltCorporations);
   */
  setCorporations(corporations) {
    assertObjectArray(corporations, 'corporations');
    this.corporations = [...corporations];
  }

  /**
   * Add a corporation to the game.
   * @param {Object} corporation - Corporation instance.
   * @returns {void}
   * @throws {TypeError} When the corporation is not an object.
   * @example
   * game.addCorporation(new Corporation('Acme', 'A trading company', true, 0));
   */
  addCorporation(corporation) {
    assertObject(corporation, 'corporation');
    this.corporations.push(corporation);
  }

  /**
   * Find a corporation by name.
   * @param {string} name - Corporation name to match.
   * @returns {Object|null} Matching corporation, or null when not found.
   * @example
   * const corporation = game.findCorporation('Acme Corp');
   */
  findCorporation(name) {
    if (typeof name !== 'string' || name.length === 0) {
      return null;
    }
    return this.corporations.find(corporation => corporation.name === name) || null;
  }

  /**
   * Get the current turn counter.
   * @returns {number} Completed turns.
   * @example
   * const turn = game.getTurn();
   */
  getTurn() {
    return this.turn;
  }

  /**
   * Set the turn counter.
   * @param {number} turn - Non-negative turn count.
   * @returns {void}
   * @throws {TypeError} When the turn is not a non-negative integer.
   * @example
   * game.setTurn(saveData.turn);
   */
  setTurn(turn) {
    assertNonNegativeInteger(turn, 'turn');
    this.turn = turn;
  }

  /**
   * Get the elapsed game time in ticks.
   * @returns {number} Total ticks elapsed.
   * @example
   * const elapsed = game.getTicks();
   */
  getTicks() {
    return this.ticks;
  }

  /**
   * Set the elapsed game time in ticks.
   * @param {number} ticks - Non-negative tick count.
   * @returns {void}
   * @throws {TypeError} When the tick count is not a non-negative integer.
   * @example
   * game.setTicks(saveData.ticks);
   */
  setTicks(ticks) {
    assertNonNegativeInteger(ticks, 'ticks');
    this.ticks = ticks;
  }

  /**
   * Get the system ids the player has visited.
   * @returns {number[]} Shallow copy of explored system ids.
   * @example
   * const explored = game.getExploredSystems();
   */
  getExploredSystems() {
    return [...this.exploredSystems];
  }

  /**
   * Replace the explored system list.
   * @param {number[]} systemIds - System ids the player has visited.
   * @returns {void}
   * @throws {TypeError} When the value is not an array.
   * @example
   * game.setExploredSystems(saveData.exploredSystems);
   */
  setExploredSystems(systemIds) {
    if (!Array.isArray(systemIds)) {
      throw new TypeError('exploredSystems must be an array');
    }
    this.exploredSystems = [...systemIds];
  }

  /**
   * Check whether a system has already been explored.
   * @param {number} systemId - System id to check.
   * @returns {boolean} True when the system has been visited.
   * @example
   * const seen = game.hasExploredSystem(3);
   */
  hasExploredSystem(systemId) {
    return this.exploredSystems.includes(systemId);
  }

  /**
   * Record a system as explored, ignoring duplicates.
   * @param {number} systemId - System id to record.
   * @returns {boolean} True when the system was newly recorded.
   * @example
   * game.addExploredSystem(game.getPlayer().location);
   */
  addExploredSystem(systemId) {
    if (this.hasExploredSystem(systemId)) {
      return false;
    }
    this.exploredSystems.push(systemId);
    return true;
  }

  /**
   * Resolve a localized message for results returned to the renderer.
   * @param {string} messageKey - Dot-delimited key from game_messages.json.
   * @param {Object} [vars={}] - Template variables for token replacement.
   * @param {string} [fallback=''] - English fallback when the key is missing.
   * @returns {string} Localized message text.
   * @example
   * const reason = game.getMessage('navigation.reasons.cannot_dock', {}, 'Cannot dock at this object');
   */
  getMessage(messageKey, vars = {}, fallback = '') {
    return getLocalizedGameMessage(this.getDataDirectory(), messageKey, vars, fallback, { logger });
  }

  /**
   * Initialize a new game.
   * @param {Object} playerData - Player information from the creation screen.
   * @returns {void}
   * @example
   * game.initializeGame({ name: 'Captain', pronouns, description, corporation });
   */
  initializeGame(playerData) {
    // Create player with proper starting location (location 1, set in the constructor)
    const player = new Player(playerData.name, this.getSettings());
    player.pronouns = playerData.pronouns;
    player.description = playerData.description;
    this.setPlayer(player);

    // Create player's corporation. Its cash comes from the starting package, never from the renderer.
    const playerCorp = new Corporation(
      playerData.corporation?.name || 'Unknown Corp',
      playerData.corporation?.description || 'A trading company',
      true  // isPlayerOwned
    );
    this.addCorporation(playerCorp);
    player.corporation = playerCorp;

    // Initialize stellar object values and ownership
    this.initializeStellarObjects();

    // Starting cash, and a home Farm World outside the starting system with its Farm built
    applyStartingPackage(this, playerCorp);

    // Create NPCs (one trader per system for now)
    this.getUniverse().systems.forEach((system) => {
      if (system.id === 1) return; // Skip player's starting system
      this.addNPC(new NPC(system.id, 'trader', system.id));
    });

    // Endow every opening balance: traders, world wallets, bank and galaxy (company cash came above)
    openBooks(this);

    // Initialize market prices and quantities
    this.getMarket().initializeMarkets();

    // Mark starting system as explored
    this.addExploredSystem(player.location);

    // Subscribe all stellar objects to tick events for automatic updates
    this.subscribeStellarObjectsToTicks();

    // What the first weekly summary measures change against, now everything has a price
    openLedgers(this);
  }

  /**
   * Subscribe every stellar object to tick events for automatic updates.
   * EventBus listeners are not persisted, so this runs on new games and loads.
   * @returns {void}
   * @example
   * game.subscribeStellarObjectsToTicks();
   */
  subscribeStellarObjectsToTicks() {
    const eventBus = this.getEventBus();
    this.getUniverse().stellarObjects.forEach(obj => {
      eventBus.subscribe('tick', obj);
    });
  }

  /**
   * Initialize stellar object values and ownership.
   * @returns {void}
   * @example
   * game.initializeStellarObjects();
   */
  initializeStellarObjects() {
    // Base values for calculating stellar object worth
    // Note: Population is NOT included in value calculation
    const baseValues = {
      marketValue: 10000,        // Base value for having a market
      shipyardValue: 15000,      // Base value for having a shipyard
      buildingValue: 5000,       // Base value for having buildings
      defenseValue: 1000,        // Value per defense unit (shields, cannons)
      buildingLimitValue: 500    // Value per building slot
    };

    // Calculate value for each stellar object
    this.getUniverse().stellarObjects.forEach(obj => {
      // Calculate the object's value
      obj.value = obj.calculateValue(baseValues);

      // Set initial ownership - all objects start as Independent
      // Players can acquire them through gameplay
      obj.setOwner('Independent');
    });
  }

  /**
   * Advance game time by the specified number of ticks, running the daily cycle at each day boundary.
   * The clock lives in `src/time/clock.js`; see it for the order of operations and the re-entrancy guard.
   *
   * Each `'tick'` event carries `{ ticks, delta, action, notify }`:
   * - `ticks` is the **cumulative** game clock after this tick (1, 2, 3, ...).
   * - `delta` is the number of ticks **elapsed in this event**, always 1 today.
   * - `notify(notice)` reports something the player should hear about (such as construction finishing).
   *
   * Time-based subscribers (population growth, construction, interest accrual)
   * must use `delta`. Using `ticks` as an elapsed amount compounds every update
   * by the whole age of the game.
   *
   * @param {number} [numTicks=1] - Number of ticks to advance.
   * @param {string} [action='unknown'] - The action that triggered this tick.
   * @returns {Object} Final tick data `{ ticks, delta, action }` plus the `notices` and day reports (`days`)
   *   produced along the way.
   * @throws {Error} When called while the clock is already advancing.
   * @example
   * const tickData = game.advanceTicks(3, 'jump');
   * // emits three events; tickData is { ticks: 3, delta: 1, action: 'jump', notices: [], days: [] }
   */
  advanceTicks(numTicks = 1, action = 'unknown') {
    return clock.advanceTicks(this, numTicks, action);
  }

  /**
   * Pass time by days, or until something happens. See `advanceTime` in `src/time/clock.js`.
   * @param {Object} request - `{ mode: 'days', days }` or `{ mode: 'until' }`.
   * @returns {Object} `{ success, reason }` or `{ success, stopReason, daysAdvanced, notices, days, clock }`.
   * @example
   * const result = game.advanceTime({ mode: 'days', days: 1 });
   */
  advanceTime(request) {
    return clock.advanceTime(this, request);
  }

  /**
   * The clock reading: day, week and tick of day.
   * @returns {{ticks: number, day: number, dayOfWeek: number, week: number, tickOfDay: number,
   *   ticksPerDay: number}} Clock.
   * @example
   * const { day, week } = game.getClock();
   */
  getClock() {
    return clock.getClock(this);
  }

  /**
   * Get the current state of the player's location. Each object carries `buildingSummary` (from
   * `describeBuildings()`), `constructionSummary` (`describeConstruction()`) and `buildingSlots`
   * (`getBuildingSlots()`), so the interface can name its buildings, what they make, and the room left.
   * @returns {Object} Location state information.
   * @example
   * const { system, objects } = game.getCurrentLocationState();
   */
  getCurrentLocationState() {
    const universe = this.getUniverse();
    const system = universe.systems.find(s => s.id === this.getPlayer().location);
    const buildingsData = this.getBuildingsData();
    const goodsData = this.getMarket().getGoodsData();
    const objects = universe.stellarObjects
      .filter(obj => obj.location === system.id)
      .map(obj => ({
        ...obj,
        buildingSummary: typeof obj.describeBuildings === 'function' ? obj.describeBuildings(buildingsData, goodsData) : [],
        constructionSummary: typeof obj.describeConstruction === 'function'
          ? obj.describeConstruction(buildingsData, goodsData) : [],
        buildingSlots: typeof obj.getBuildingSlots === 'function'
          ? obj.getBuildingSlots() : { used: 0, limit: obj.buildingLimit || 0 }
      }));

    return {
      system: system,
      objects: objects,
      npcs: this.getNPCs().filter(npc => npc.currentSystem === system.id),
      playerState: this.getPlayerState()
    };
  }

  /**
   * Get the stellar object where the player is currently docked/landed.
   * @returns {Object|null} Current local stellar object, or null in space.
   * @example
   * const localObject = game.getCurrentLocalObject();
   */
  getCurrentLocalObject() {
    const player = this.getPlayer();
    const objectId = player.dockedAt ?? player.landedOn;
    if (objectId === null || objectId === undefined) {
      return null;
    }
    return this.findStellarObject(objectId);
  }

  /**
   * Find a stellar object by id.
   * @param {number} stellarObjectId - Stellar object id.
   * @returns {Object|null} Matching stellar object, or null when not found.
   * @example
   * const station = game.findStellarObject(12);
   */
  findStellarObject(stellarObjectId) {
    return this.getUniverse().stellarObjects.find(obj => obj.id === stellarObjectId) || null;
  }

  /**
   * Load building definitions from configured data directory.
   * @returns {Object} Building definitions keyed by type.
   * @example
   * const buildings = game.getBuildingsData();
   */
  getBuildingsData() {
    return loadContent('buildings', this.getDataDirectory());
  }

  /**
   * Load the recipes Factories run (M2.3) from the configured data directory.
   * @returns {Object} Recipes keyed by id (recipes.json), deep-frozen.
   * @example
   * const flour = game.getRecipes().flour; // { building: 'Factory', inputs: { wheat: 4 }, ... }
   */
  getRecipes() {
    return loadRecipes(this.getDataDirectory());
  }

  /**
   * Get buildings that can be built at the player's current object.
   * @returns {Object[]} List of build options.
   * @example
   * const options = game.getBuildableBuildingsForCurrentObject();
   */
  getBuildableBuildingsForCurrentObject() {
    return construction.getBuildableBuildingsForCurrentObject(this);
  }

  /**
   * Queue construction of a building at the player's current object.
   * @param {string} buildingType - Building type from buildings.json.
   * @param {string} [product] - What a production building will make (D-50).
   * @returns {Object} Build result.
   * @example
   * const result = game.buildBuildingAtCurrentObject('Farm', 'cotton');
   */
  buildBuildingAtCurrentObject(buildingType, product) {
    return construction.buildBuildingAtCurrentObject(this, buildingType, product);
  }

  /**
   * What a build at the player's current world would cost, for the confirmation window. See `src/construction.js`.
   * @param {{buildingType: string, product: (string|undefined)}} request - The build.
   * @returns {Object} The quote, or `{ success: false, reason }`.
   * @example
   * const quote = game.quoteBuildAtCurrentObject({ buildingType: 'Farm', product: 'cotton' });
   */
  quoteBuildAtCurrentObject(request) {
    return construction.quoteBuildAtCurrentObject(this, request);
  }

  /**
   * Build at the player's current world, never above the total they confirmed. See `src/construction.js`.
   * @param {{buildingType: string, product: (string|undefined), agreedTotal: number}} request - The build.
   * @returns {Object} Result, with `priceRisen` and the new `quote` when it now costs more.
   * @example
   * const result = game.confirmBuildAtCurrentObject({ buildingType: 'Farm', product: 'cotton', agreedTotal: 1195 });
   */
  confirmBuildAtCurrentObject(request) {
    return construction.confirmBuildAtCurrentObject(this, request);
  }

  /**
   * Set what one finished building at the player's current object makes, from the next day (D-50, D-72).
   * @param {number} buildingId - The building's instance id at this world.
   * @param {string} product - Good id, one of the building's `products`.
   * @returns {Object} `{ success, message }` or `{ success: false, reason }`, localized.
   * @example
   * const result = game.setBuildingProductAtCurrentObject(1, 'cotton');
   */
  setBuildingProductAtCurrentObject(buildingId, product) {
    return construction.setBuildingProductAtCurrentObject(this, buildingId, product);
  }

  /**
   * Get the current state of the player.
   * @returns {Object} Player state information.
   * @example
   * const playerState = game.getPlayerState();
   */
  getPlayerState() {
    const player = this.getPlayer();

    // Calculate corporation value if player has a corporation
    let corporationValue = 0;
    if (player.corporation && typeof player.corporation.calculateTotalValue === 'function') {
      // TODO: Add ship values when available
      corporationValue = player.corporation.calculateTotalValue(this.getUniverse(), {}, this.getStockPricer(),
        createBuildingPricer(this));
    }

    return {
      name: player.name,
      credits: player.credits,
      location: player.location,
      ship: player.ship,
      shipEnergy: player.shipEnergy,
      shipMaxEnergy: player.shipMaxEnergy,
      cargo: player.cargo,
      companyCargo: player.companyCargo,
      stats: player.stats,
      dockedAt: player.dockedAt,
      landedOn: player.landedOn,
      system: player.location,
      ticks: this.getTicks(),
      clock: this.getClock(),
      corporation: {
        name: player.corporation?.name || this.getMessage('ui.no_corporation', {}, 'None'),
        description: player.corporation?.description || '',
        value: corporationValue,
        stellarObjects: player.corporation?.stellarObjects || [],
        cashReserves: player.corporation?.cashReserves || 0,
        totalCashReserves: player.corporation?.getTotalCashReserves?.() || 0,
        homeWorld: getHomeWorldSummary(this, player.corporation)
      }
    };
  }

  /**
   * Take off from the current docked or landed location. See `src/navigation.js`.
   * @returns {Object} Result object with success status.
   * @example
   * const result = game.takeOff();
   */
  takeOff() {
    return navigation.takeOff(this);
  }

  /**
   * Check whether the player can jump to a system. See `src/navigation.js`.
   * @param {number} targetSystemId - Destination system ID.
   * @returns {Object} Result object with success status.
   * @example
   * const result = game.validateJump(2);
   */
  validateJump(targetSystemId) {
    return navigation.validateJump(this, targetSystemId);
  }

  /**
   * Jump to an adjacent system. See `src/navigation.js`.
   * @param {number} targetSystemId - Destination system ID.
   * @returns {Object} Result object with success status.
   * @example
   * const result = game.jumpToSystem(2);
   */
  jumpToSystem(targetSystemId) {
    return navigation.jumpToSystem(this, targetSystemId);
  }

  /**
   * Dock at a station in the current system. See `src/navigation.js`.
   * @param {number} objectId - Station ID.
   * @returns {Object} Result object with success status.
   * @example
   * const result = game.dockAtStation(4);
   */
  dockAtStation(objectId) {
    return navigation.dockAtStation(this, objectId);
  }

  /**
   * Land on a planet or asteroid in the current system. See `src/navigation.js`.
   * @param {number} objectId - Planet or asteroid ID.
   * @returns {Object} Result object with success status.
   * @example
   * const result = game.landOnPlanet(3);
   */
  landOnPlanet(objectId) {
    return navigation.landOnPlanet(this, objectId);
  }

  /**
   * Price an order at a stellar object without carrying it out. See `quote()` in `src/pricing.js`.
   * @param {number} stellarObjectId - ID of the stellar object.
   * @param {string} goodName - Name of the good.
   * @param {number} quantity - Units (a positive integer).
   * @param {'buy'|'sell'} side - The player's side of the trade.
   * @returns {Object} `{ success: true, total, averagePrice, ... }` or `{ success: false, reason, message }`.
   * @example
   * const q = game.quoteTrade(1, 'wheat', 10, 'buy');
   */
  quoteTrade(stellarObjectId, goodName, quantity, side) {
    return this.getMarket().quoteTrade(stellarObjectId, goodName, quantity, side);
  }

  /**
   * Buy goods from the stellar object the player is docked at or landed on, at the quoted total.
   * @param {number} stellarObjectId - ID of the stellar object.
   * @param {string} goodName - Name of the good to buy.
   * @param {number} quantity - Quantity to buy.
   * @returns {Object} Result object with success status and message.
   * @example
   * const result = game.buyGood(1, 'wheat', 5);
   */
  buyGood(stellarObjectId, goodName, quantity) {
    return this.getMarket().buyGood(this.getPlayer(), stellarObjectId, goodName, quantity);
  }

  /**
   * Sell goods to the stellar object the player is docked at or landed on, at the quoted total.
   * @param {number} stellarObjectId - ID of the stellar object.
   * @param {string} goodName - Name of the good to sell.
   * @param {number} quantity - Quantity to sell.
   * @returns {Object} Result object with success status and message.
   * @example
   * const result = game.sellGood(1, 'wheat', 5);
   */
  sellGood(stellarObjectId, goodName, quantity) {
    return this.getMarket().sellGood(this.getPlayer(), stellarObjectId, goodName, quantity);
  }

  /**
   * Load passengers from a stellar object. See `src/passengers.js`.
   * @param {number} stellarObjectId - ID of the stellar object.
   * @param {number} passengerCount - Number of passengers to load.
   * @returns {Object} Result object with success status and message.
   * @example
   * const result = game.loadPassengers(1, 10);
   */
  loadPassengers(stellarObjectId, passengerCount) {
    return loadPassengers(this, stellarObjectId, passengerCount);
  }

  /**
   * Unload passengers to a stellar object. See `src/passengers.js`.
   * @param {number} stellarObjectId - ID of the stellar object.
   * @param {number} passengerCount - Number of passengers to unload.
   * @returns {Object} Result object with success status and message.
   * @example
   * const result = game.unloadPassengers(1, 10);
   */
  unloadPassengers(stellarObjectId, passengerCount) {
    return unloadPassengers(this, stellarObjectId, passengerCount);
  }

  /**
   * Calculate total cargo space used.
   * @returns {number} Cargo space used in tons.
   * @example
   * const used = game.calculateCargoUsed();
   */
  calculateCargoUsed() {
    return this.getMarket().calculateCargoUsed(this.getPlayer());
  }

  /**
   * Prices company stock for company value (M2.2): each unit at its world's market price.
   * @returns {Function} `(worldId, goodName) => credits per unit`.
   * @example
   * company.calculateTotalValue(game.getUniverse(), {}, game.getStockPricer());
   */
  getStockPricer() {
    return createStockPricer(this.getUniverse(), this.getMarket().getGoodsData(), this.getInternals());
  }

  /**
   * Recharge ship energy (called during turn processing).
   * @returns {void}
   * @example
   * game.rechargeShipEnergy();
   */
  rechargeShipEnergy() {
    const player = this.getPlayer();
    if (player.shipEnergy < player.shipMaxEnergy) {
      player.shipEnergy = Math.min(
        player.shipMaxEnergy,
        player.shipEnergy + player.energyRecharge
      );
    }
  }

  /**
   * Get the current game state as plain save data. See `src/persistence.js`.
   * @returns {Object} Save data, JSON-safe.
   * @example
   * const saveData = game.getSaveData();
   */
  getSaveData() {
    return require('./persistence').getSaveData(this);
  }

  /**
   * Save the game to the repository saves/ directory. See `src/persistence.js`.
   * @param {string} filename - Base filename (without extension).
   * @returns {string} Absolute path to the written save file.
   * @example
   * const savePath = game.saveGame('quicksave');
   */
  saveGame(filename) {
    return require('./persistence').saveGame(this, filename);
  }

  /**
   * Load a saved game. See `src/persistence.js`.
   * @param {Object|string} saveData - Save data, or a save filename without extension.
   * @returns {Game} Loaded game instance.
   * @throws {UnsupportedSaveError} When the save predates the current save format.
   * @example
   * const game = Game.loadGame('quicksave');
   */
  static loadGame(saveData) {
    return require('./persistence').loadGame(saveData);
  }
}

module.exports = {
  Game
};
