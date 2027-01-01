const { loadContent } = require('./contentCache');
const { toPlainData, restoreFields } = require('./serialization');
const { SET_BALANCE } = require('./economy/balance');
const { NOTICE_TYPES } = require('./time/notices');
const { resolveProduct } = require('./economy/production');
const { runWorldDay } = require('./economy/worldDay');
const { loadInternals } = require('./internals');
const { WorldBuildings, getBuildingTuning, worldBuildingLimit } = require('./buildings');

/**
 * Represents a stellar object (planet, station, asteroid) in the universe.
 * Stellar objects are the primary locations for economic activity and player interaction.
 */
class StellarObject {
  /**
   * Create a new stellar object
   * @param {number} id - Unique identifier for this stellar object
   * @param {string} type - Type of object (e.g., "Planet", "Space Station", "Asteroid")
   * @param {string} className - Class within the type (e.g., "Earth-like", "Trading Post")
   * @param {number} location - System ID where this object is located
   * @param {Object} typeDetails - Configuration data from stellarObjects.json for this type
   * @param {string} name - Display name for this object
   * @param {string} dataDir - Data directory path (defaults to data/default/en-us)
   */
  constructor(id, type, className, location, typeDetails, name, dataDir = 'data/default/en-us') {
    this.id = id;
    this.type = type;
    this.className = className;
    this.location = location;
    this.name = name;
    this.landedImage = ''; // Image shown when player is docked/landed
    this.owner = 'Independent'; // Corporation name or "Independent"
    this.value = 0; // What the world is worth without its buildings, in the condition it is in; set by src/worldValue.js
    this.fullValue = null; // The same, were it looked after (M4.1c, src/holdings.js); null in saves from before
    this.condition = 1; // Share of its full value a neglected world still has
    this.ownedSince = null; // Day its company got it; null while nobody owns it
    this.wallet = 0; // The population's money; endowed when a game starts, changed only by money.js
    this.dataDir = dataDir; // Store for later use

    // Load game settings for population growth divisor. Cached: this runs once
    // per stellar object, so a 200-object universe was doing 200 disk reads.
    const gameSettings = loadContent('game_settings', dataDir);
    this.populationGrowthDivisor = gameSettings.population_growth_divisor || 1000000;

    // Get class-specific configuration
    const classDetails = typeDetails.classes[className];
    if (!classDetails) {
      throw new Error(`Unknown class "${className}" for type "${type}"`);
    }

    // Static configuration (capabilities and limits from stellarObjects.json)
    this.description = classDetails.description || '';
    this.buildingCredits = classDetails.buildingCredits || 0;

    // Capabilities (booleans indicating what this object CAN do/have)
    this.capabilities = {
      market: typeDetails.market || false,
      buildings: typeDetails.buildings || false,
      shipyard: typeDetails.shipyard || false,
      shields: typeDetails.shields || false,
      cannons: typeDetails.cannons || false,
      fighters: typeDetails.fighters || false,
      // Resistance is a capability flag. Actual resistance value would be calculated
      // based on population size when needed (future implementation).
      resistance: typeDetails.resistance || false
    };

    // Population tracking
    const populationLimit = classDetails.populationLimit || 0;
    const initialPopulationPercent = classDetails.initialPopulationPercent || [0, 0];
    const percentMin = initialPopulationPercent[0];
    const percentMax = initialPopulationPercent[1];
    const randomPercent = percentMin + Math.random() * (percentMax - percentMin);
    const initialPopulation = Math.floor(populationLimit * randomPercent / 100);

    this.population = {
      current: initialPopulation,
      limit: populationLimit,
      growthRate: classDetails.reproductionRate || 0
    };

    // How many buildings this world may hold, from its maximum population (D-65). Read from the shipped
    // tuning: a world is built before any game exists. Saved, so a loaded world keeps its limit.
    this.buildingLimit = worldBuildingLimit(populationLimit, getBuildingTuning(loadInternals()));

    // Finished building instances and the construction queue (D-60, D-73; src/buildings.js)
    this.buildings = new WorldBuildings();
    // Yesterday's retail at a company world (M2.4, D-119): set by the daily cycle, shown in the retail panel
    this.retailDay = null;

    // Combat/Defense: Counts of military assets (start at 0)
    this.fighters = 0;

    // Market state (if capability enabled)
    // This will track inventory, prices, trade routes, etc.
    this.marketState = this.capabilities.market ? {
      inventory: {}, // { goodName: quantity }
      prices: {}, // { goodName: price }
      tradeRoutes: [] // Array of trade route configurations
    } : null;

    // Shipyard state (if capability enabled)
    // This will track ships being built, upgrade capabilities, etc.
    this.shipyardState = this.capabilities.shipyard ? {
      shipsUnderConstruction: [], // Array of ships being built
      availableShipTypes: [], // Ship types this shipyard can build
      constructionQueue: [] // Queue of ships to build
    } : null;

    // Productivity modifiers (0-10 rating) affect production building effectiveness
    // These modify how well production buildings (mines, farms, factories) work on this object
    // Example: A Mine on Metal World (metal: 10) produces more than on Farm World (metal: 3)
    this.productivityModifiers = { ...classDetails.productivityModifiers };
  }

  /**
   * Calculate the total shield strength from all Shield Generator buildings
   * @param {Object} buildingsData - Building definitions from buildings.json
   * @returns {number} Total maximum shield charge capacity
   * @example
   * const shields = world.getShieldStrength(buildingsData);
   */
  getShieldStrength(buildingsData) {
    const stats = buildingsData?.['Shield Generator'];
    if (!this.capabilities.shields || !stats) {
      return 0;
    }
    return this.buildings.countBuilt('Shield Generator') * (stats.shieldsMaxCharge || 0);
  }

  /**
   * Calculate the total cannon strength from all Cannon buildings
   * @param {Object} buildingsData - Building definitions from buildings.json
   * @returns {number} Total cannon burst output (each cannon's maximum)
   * @example
   * const cannons = world.getCannonStrength(buildingsData);
   */
  getCannonStrength(buildingsData) {
    const stats = buildingsData?.Cannon;
    if (!this.capabilities.cannons || !stats?.cannonBurstOutput) {
      return 0;
    }
    return this.buildings.countBuilt('Cannon') * (stats.cannonBurstOutput[1] || 0);
  }
  /**
   * The world's wallet: the money its population holds, which also pays for what its market buys.
   * @returns {number} Whole credits.
   * @example
   * const wallet = world.getBalance();
   */
  getBalance() {
    return this.wallet;
  }

  /**
   * Set the wallet. Only money.js calls this; everything else moves money with `transfer()`.
   * @param {number} value - New balance.
   * @returns {void}
   */
  [SET_BALANCE](value) {
    this.wallet = value;
  }

  /**
   * The last day's retail at this world (M2.4, D-119): the basket wanted, what each Retail Center sold, and what
   * built-in retail took from the market. Null until a day has run with a company here.
   * @returns {{demand: Object<string, number>, centers: Object[], builtIn: Object<string, number>,
   *   shortages: Object<string, number>}|null} The record.
   * @example
   * world.getRetailDay()?.builtIn.bread; // 35
   */
  getRetailDay() {
    return this.retailDay;
  }

  /**
   * Record the day's retail at this world. Only the daily cycle calls this (src/economy/worldDay.js).
   * @param {{demand: Object<string, number>, centers: Object[], builtIn: Object<string, number>,
   *   shortages: Object<string, number>}} record - What happened.
   * @returns {void}
   * @example
   * world.setRetailDay({ demand: { bread: 58 }, centers: [], builtIn: { bread: 58 }, shortages: {} });
   */
  setRetailDay(record) {
    this.retailDay = record && typeof record === 'object' ? record : null;
  }

  /**
   * How many buildings this world holds (built and under construction) and may hold.
   * @returns {{used: number, limit: number}} Building slots.
   * @example
   * world.getBuildingSlots(); // { used: 2, limit: 36 }
   */
  getBuildingSlots() {
    return { used: this.buildings.total(), limit: this.buildingLimit };
  }

  /**
   * The finished buildings here, for display: one entry per type and product, mothballed ones apart (M3.3), with how many
   * there are.
   * @param {Object} buildingsData - Building definitions from buildings.json.
   * @param {Object} [goodsData={}] - Goods definitions, for product labels.
   * @returns {{type: string, label: string, count: number, mothballed: boolean, product: string|null,
   *   productLabel: string|null}[]}
   *   Entries in the order each type and product was first built.
   * @example
   * homeWorld.describeBuildings(buildingsData, goodsData);
   * // [{ type: 'Farm', label: 'Farm', count: 2, mothballed: false, product: 'wheat', productLabel: 'Wheat' }]
   */
  describeBuildings(buildingsData, goodsData = {}) {
    const groups = new Map();
    for (const instance of this.buildings.list()) {
      const product = resolveProduct(buildingsData?.[instance.type], instance.product);
      const mothballed = Boolean(instance.mothballed);
      const key = `${instance.type}|${product}|${mothballed}`;
      if (!groups.has(key)) {
        groups.set(key, {
          type: instance.type,
          label: buildingsData?.[instance.type]?.label || instance.type,
          count: 0,
          mothballed,
          product,
          productLabel: product ? (goodsData?.[product]?.label || product) : null
        });
      }
      groups.get(key).count += 1;
    }
    return [...groups.values()];
  }

  /**
   * The buildings under construction here, for display, in queue order.
   * @param {Object} buildingsData - Building definitions from buildings.json.
   * @param {Object} [goodsData={}] - Goods definitions, for product labels.
   * @returns {{id: number, type: string, label: string, product: string|null, productLabel: string|null,
   *   ticksRemaining: number}[]} One entry per queued building.
   * @example
   * homeWorld.describeConstruction(buildingsData, goodsData);
   * // [{ id: 2, type: 'Farm', label: 'Farm', product: 'cotton', productLabel: 'Cotton', ticksRemaining: 7 }]
   */
  describeConstruction(buildingsData, goodsData = {}) {
    return this.buildings.queued().map((entry) => {
      const product = resolveProduct(buildingsData?.[entry.type], entry.product);
      return {
        id: entry.id,
        type: entry.type,
        label: buildingsData?.[entry.type]?.label || entry.label || entry.type,
        product,
        productLabel: product ? (goodsData?.[product]?.label || product) : null,
        ticksRemaining: entry.ticksRemaining
      };
    });
  }
  /**
   * Run this world's day: production and its sale, upkeep, consumption, then drift. Called once a day by the
   * daily cycle, never from a tick listener (see `src/economy/worldDay.js`).
   * @param {Object} ctx - Day context from the `worlds` daily step.
   * @returns {Object} The world's day summary.
   * @example
   * const summary = world.runDay(ctx);
   */
  runDay(ctx) {
    return runWorldDay(this, ctx);
  }

  /**
   * Add fighters to this stellar object
   * @param {number} count - Number of fighters to add
   */
  addFighters(count) {
    if (!this.capabilities.fighters) {
      return;
    }
    this.fighters += count;
  }

  /**
   * Remove fighters from this stellar object
   * @param {number} count - Number of fighters to remove
   * @returns {number} Actual number of fighters removed
   */
  removeFighters(count) {
    if (!this.capabilities.fighters) {
      return 0;
    }

    const removed = Math.min(count, this.fighters);
    this.fighters -= removed;
    return removed;
  }

  /**
   * Units of a good in this object's market.
   * @param {string} goodName - Good id.
   * @returns {number} Stock, or 0 when there is no market or none of the good.
   * @example
   * const wheat = world.getMarketStock('wheat');
   */
  getMarketStock(goodName) {
    return this.marketState?.inventory?.[goodName] || 0;
  }

  /**
   * Add units to (positive) or take units from (negative) this object's market stock.
   * A good whose stock reaches 0 is removed from the inventory, as the market stocks it afresh.
   * @param {string} goodName - Good id.
   * @param {number} delta - Whole units to add (or remove, when negative).
   * @returns {number} New stock level.
   * @throws {Error} When there is no market, delta is not an integer, or stock would go below 0.
   * @example
   * world.adjustMarketStock('wheat', -10); // a trader bought 10
   */
  adjustMarketStock(goodName, delta) {
    if (!this.marketState) {
      throw new Error(`Stellar object ${this.id} has no market`);
    }
    if (!Number.isInteger(delta)) {
      throw new Error(`Market stock change must be a whole number, got ${delta}`);
    }

    const next = this.getMarketStock(goodName) + delta;
    if (next < 0) {
      throw new Error(`Market stock of ${goodName} at ${this.id} cannot go below 0`);
    }

    if (next === 0) {
      delete this.marketState.inventory[goodName];
    } else {
      this.marketState.inventory[goodName] = next;
    }
    return next;
  }

  /**
   * Update population based on growth rate
   * @param {number} ticks - Number of ticks that have passed
   */
  updatePopulation(ticks = 1) {
    // Growth rate divisor is configured in game_settings.json
    // Default divisor of 1000000 means a setting of 2 = 0.0002% growth per tick
    const growthFactor = 1 + (this.population.growthRate / this.populationGrowthDivisor);
    const newPopulation = Math.floor(this.population.current * Math.pow(growthFactor, ticks));

    // Cap at population limit
    this.population.current = Math.min(newPopulation, this.population.limit);

    // Handle negative growth (population can't go below 0)
    this.population.current = Math.max(0, this.population.current);
  }

  /**
   * Set what the world itself is worth, without its buildings. `src/worldValue.js` works it out. Neglect takes its part off.
   * @param {number} credits - Its full value: whole credits, 0 or more.
   * @returns {void}
   * @throws {TypeError} For any other value.
   * @example
   * world.setValue(48000);
   */
  setValue(credits) {
    if (!Number.isSafeInteger(credits) || credits < 0) {
      throw new TypeError(`A world's value is whole credits, 0 or more, got ${credits}`);
    }
    this.fullValue = credits;
    this.value = Math.round(credits * this.condition);
  }

  /**
   * What the world would be worth if it weren't neglected, without its buildings.
   * @returns {number} Whole credits.
   * @example
   * world.getFullValue(); // 67000
   */
  getFullValue() {
    return this.fullValue ?? this.value;
  }

  /**
   * Set how much of its full value the world still has, and its value with it (`src/holdings.js`).
   * @param {number} condition - From 0 to 1.
   * @returns {void}
   * @throws {TypeError} For any other value.
   * @example
   * world.setCondition(0.92);
   */
  setCondition(condition) {
    if (!Number.isFinite(condition) || condition < 0 || condition > 1) {
      throw new TypeError(`A world's condition is from 0 to 1, got ${condition}`);
    }
    const full = this.getFullValue();
    this.condition = condition;
    this.setValue(full);
  }

  /**
   * Record the day a company got the world. `transferWorld()` (src/ownership.js) does this.
   * @param {number|null} day - Whole days since the game began, or null when nobody owns it.
   * @returns {void}
   * @example
   * world.setOwnedSince(12);
   */
  setOwnedSince(day) {
    this.ownedSince = day;
  }

  /**
   * Set the owner of this stellar object. Outside setup and renaming, change owners with `transferWorld()`
   * (src/ownership.js), which keeps the companies' own lists in step.
   * @param {string} ownerName - Name of the owning corporation or "Independent"
   */
  setOwner(ownerName) {
    this.owner = ownerName || 'Independent';
  }

  /**
   * Handle tick event for time-based updates
   * This is called automatically each tick by the EventBus subscriber system
   *
   * Uses `data.delta` (ticks elapsed in this event), never `data.ticks`
   * (the cumulative game clock). See Game.advanceTicks for the contract.
   * Finished construction is reported through `data.notify` when the clock provides it.
   * @param {Object} data - Event data as `{ ticks, delta, action, notify }`
   * @param {number} [data.delta=1] - Ticks elapsed since the previous event
   * @param {Function} [data.notify] - Reports a notice for the player (`src/time/clock.js`)
   * @returns {void}
   * @example
   * stellarObject.onTick({ ticks: 42, delta: 1, action: 'jump' });
   */
  onTick(data) {
    const elapsed = data?.delta ?? 1;

    // Update population based on growth rate
    if (this.population.growthRate !== 0) {
      this.updatePopulation(elapsed);
    }

    // Advance the construction queue; finished buildings become instances, keeping their id.
    for (const finished of this.buildings.advance(elapsed)) {
      data?.notify?.({
        type: NOTICE_TYPES.CONSTRUCTION_COMPLETE,
        objectId: this.id,
        objectName: this.name,
        systemId: this.location,
        owner: this.owner,
        buildingType: finished.type,
        buildingLabel: finished.label || finished.type
      });
    }

    // Production, upkeep and consumption run once a day in runDay(), never per tick.
  }

  /**
   * Serialize the stellar object for a save file.
   * Saves every own field except `populationGrowthDivisor`, which is derived from
   * `game_settings.json` and recomputed on load so a settings change applies.
   * @returns {Object} Plain, JSON-safe stellar object data.
   * @example
   * const data = stellarObject.toJSON();
   */
  toJSON() {
    return toPlainData(this, { exclude: ['populationGrowthDivisor'] });
  }

  /**
   * Rebuild a stellar object from saved data.
   * The constructor rebuilds derived values from the class configuration, then
   * every saved field overwrites them, so state that changes in play (building
   * credits, population, market stock) survives a load.
   * @param {Object} data - Data from `toJSON()`.
   * @param {Object} typeDetails - Configuration for `data.type` from stellarObjects.json.
   * @param {string} [dataDir] - Data directory used when the save doesn't record one.
   * @returns {StellarObject} Restored stellar object.
   * @example
   * const obj = StellarObject.fromJSON(data, stellarObjectsData[data.type]);
   */
  static fromJSON(data, typeDetails, dataDir = 'data/default/en-us') {
    const obj = new StellarObject(
      data.id,
      data.type,
      data.className,
      data.location,
      typeDetails,
      data.name,
      data.dataDir || dataDir
    );
    restoreFields(obj, data, { exclude: ['populationGrowthDivisor', 'buildings'] });
    obj.buildings = WorldBuildings.fromJSON(data.buildings);
    return obj;
  }
}

module.exports = {
  StellarObject
};
