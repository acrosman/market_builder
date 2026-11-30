const { loadContent } = require('./contentCache');
const { toPlainData, restoreFields } = require('./serialization');
const { quotePurchase } = require('./pricing');

/**
 * Normalize a credit amount, rejecting non-finite or non-positive values.
 * @param {*} amount - Raw amount to validate.
 * @returns {number|null} The normalized positive amount, or null if invalid.
 */
function normalizePositiveAmount(amount) {
  const normalizedAmount = Number(amount);
  return Number.isFinite(normalizedAmount) && normalizedAmount > 0 ? normalizedAmount : null;
}

/**
 * Create external credit support for construction at a controlled object.
 * Uses player-owned corporation reserves first, then falls back to player credits.
 * @param {Object} stellarObject - Controlled local object.
 * @param {Object} player - Active player state.
 * @param {Object[]} corporations - All game corporations.
 * @param {Function} getMessage - Construction message resolver.
 * @returns {Object} External credit support for construction.
 * @example
 * const creditSupport = createConstructionCreditSupport(object, player, corporations, getMessage);
 */
function createConstructionCreditSupport(stellarObject, player, corporations, getMessage) {
  const controlledCorporation = stellarObject?.findControllingCorporation(player, corporations) || null;
  const getCorporationCredits = () => Number(
    controlledCorporation?.getTotalCashReserves?.() ??
    controlledCorporation?.cashReserves ??
    0
  );
  const getPlayerCredits = () => Number(player?.credits || 0);
  const creditSources = [];

  if (controlledCorporation) {
    creditSources.push({
      getAvailableCredits: getCorporationCredits,
      spendCredits: (amount) => {
        const normalizedAmount = normalizePositiveAmount(amount);
        if (normalizedAmount === null) {
          return true;
        }

        const availableCorporationCredits = getCorporationCredits();
        if (typeof controlledCorporation.spendCashReserve === 'function') {
          return controlledCorporation.spendCashReserve(normalizedAmount);
        }

        if (availableCorporationCredits < normalizedAmount) {
          return false;
        }

        controlledCorporation.cashReserves = availableCorporationCredits - normalizedAmount;
        return true;
      },
      refundCredits: (amount) => {
        const normalizedAmount = normalizePositiveAmount(amount);
        if (normalizedAmount === null) {
          return true;
        }

        if (typeof controlledCorporation.addCashReserve === 'function') {
          return controlledCorporation.addCashReserve(normalizedAmount);
        }

        controlledCorporation.cashReserves = getCorporationCredits() + normalizedAmount;
        return true;
      }
    });
  }

  if (player && typeof player.removeCredits === 'function') {
    creditSources.push({
      getAvailableCredits: getPlayerCredits,
      spendCredits: (amount) => {
        const normalizedAmount = normalizePositiveAmount(amount);
        if (normalizedAmount === null) {
          return true;
        }
        return player.removeCredits(normalizedAmount);
      },
      refundCredits: (amount) => {
        const normalizedAmount = normalizePositiveAmount(amount);
        if (normalizedAmount === null) {
          return true;
        }

        if (typeof player.addCredits === 'function') {
          player.addCredits(normalizedAmount);
          return true;
        }

        return false;
      }
    });
  }

  return {
    getMessage: (messageKey, vars = {}, fallback = '') => {
      if (typeof getMessage === 'function') {
        return getMessage(messageKey, vars, fallback);
      }
      return fallback;
    },
    get availableCredits() {
      return creditSources.reduce(
        (totalCredits, source) => totalCredits + Number(source.getAvailableCredits() || 0),
        0
      );
    },
    spendCredits: (amount) => {
      const normalizedAmount = normalizePositiveAmount(amount);
      if (normalizedAmount === null) {
        return true;
      }

      let remainingCredits = normalizedAmount;
      const withdrawals = [];

      for (const source of creditSources) {
        const availableCredits = Number(source.getAvailableCredits() || 0);
        const spendAmount = Math.min(remainingCredits, availableCredits);

        if (spendAmount <= 0) {
          continue;
        }

        if (!source.spendCredits(spendAmount)) {
          for (let i = withdrawals.length - 1; i >= 0; i -= 1) {
            withdrawals[i].source.refundCredits(withdrawals[i].amount);
          }
          return false;
        }

        withdrawals.push({ source, amount: spendAmount });
        remainingCredits -= spendAmount;
        if (remainingCredits <= 0) {
          return true;
        }
      }

      return remainingCredits <= 0;
    }
  };
}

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
    this.value = 0; // Calculated economic value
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
    this.buildingLimit = classDetails.buildingLimit || 0;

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

    // Buildings: Object tracking built buildings by type
    // Format: { "Warehouse": { count: 2 }, "Mine": { count: 1 }, ... }
    this.buildings = {};

    // Construction queue: Buildings being constructed
    // Format: [{ type: "Mine", ticksRemaining: 5 }, ...]
    this.buildingsUnderConstruction = [];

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
   */
  getShieldStrength(buildingsData) {
    if (!this.capabilities.shields || !this.buildings['Shield Generator']) {
      return 0;
    }

    const shieldGeneratorCount = this.buildings['Shield Generator'].count || 0;
    const shieldGeneratorStats = buildingsData['Shield Generator'];
    if (!shieldGeneratorStats) {
      return 0;
    }

    return shieldGeneratorCount * (shieldGeneratorStats.shieldsMaxCharge || 0);
  }

  /**
   * Calculate the total cannon strength from all Cannon buildings
   * @param {Object} buildingsData - Building definitions from buildings.json
   * @returns {number} Total cannon burst output
   */
  getCannonStrength(buildingsData) {
    if (!this.capabilities.cannons || !this.buildings['Cannon']) {
      return 0;
    }

    const cannonCount = this.buildings['Cannon'].count || 0;
    const cannonStats = buildingsData['Cannon'];
    if (!cannonStats || !cannonStats.cannonBurstOutput) {
      return 0;
    }

    // Assuming cannonBurstOutput is [min, max] and we want total max output
    const maxOutput = cannonStats.cannonBurstOutput[1] || 0;
    return cannonCount * maxOutput;
  }

  /**
   * Add a building to this stellar object (queues construction)
   * @param {string} buildingType - Type of building from buildings.json
   * @param {Object} buildingsData - Building definitions from buildings.json
   * @returns {boolean} True if building was queued, false if at limit
   */
  addBuilding(buildingType, buildingsData) {
    if (!this.capabilities.buildings) {
      return false;
    }

    // Count total buildings (built + under construction)
    const builtCount = Object.values(this.buildings).reduce(
      (sum, building) => sum + (building.count || 0),
      0
    );
    const queuedCount = this.buildingsUnderConstruction.length;
    const totalBuildings = builtCount + queuedCount;

    if (totalBuildings >= this.buildingLimit) {
      return false;
    }

    // Get build time from buildings data
    const buildingInfo = buildingsData[buildingType];
    if (!buildingInfo || !buildingInfo.buildCost || !buildingInfo.buildCost.ticks) {
      return false; // Invalid building type
    }

    // Queue the building for construction
    this.buildingsUnderConstruction.push({
      type: buildingType,
      ticksRemaining: buildingInfo.buildCost.ticks
    });

    return true;
  }

  /**
   * Check whether this object can support a building type.
   * @param {Object} buildingData - Building definition from buildings.json
   * @returns {boolean} True when this object supports the building
   * Uses explicit type flags (`isShieldGenerator`, `isCannon`) in building data. Buildings marked
   * `"buildable": false` (those with no effect yet) are never supported.
   * @example
   * const canBuild = obj.supportsBuilding(buildingsData['Mine']);
   */
  supportsBuilding(buildingData) {
    if (!this.capabilities?.buildings || !buildingData || buildingData.buildable === false) {
      return false;
    }

    if (buildingData.isShieldGenerator && !this.capabilities.shields) {
      return false;
    }

    if (buildingData.isCannon && !this.capabilities.cannons) {
      return false;
    }

    return true;
  }

  /**
   * Whether this object already has a building of this type, built or under construction. Each type is
   * built at most once per object.
   * @param {string} buildingType - Building type from buildings.json.
   * @returns {boolean} True when one is built or queued.
   * @example
   * if (obj.hasBuildingOrConstruction('Farm')) { ... }
   */
  hasBuildingOrConstruction(buildingType) {
    return (this.buildings?.[buildingType]?.count || 0) > 0 ||
      this.buildingsUnderConstruction.some(entry => entry.type === buildingType);
  }

  /**
   * Get building options this object supports.
   * @param {Object} buildingsData - Building definitions from buildings.json
   * @param {Object} [goodsData={}] - Goods definitions, for build-cost labels and prices.
   * @param {Object} [internals={}] - Parsed game_internals.json, for pricing.
   * @returns {Object[]} List of supported build options. `goodsCost` lists each build-cost good with its
   *   label; `goodsTotal` is what those goods cost here now, or null when the market can't supply them.
   * @example
   * const options = obj.getBuildableBuildingOptions(buildingsData, goodsData, internals);
   */
  getBuildableBuildingOptions(buildingsData, goodsData = {}, internals = {}) {
    if (!buildingsData || !this.capabilities?.buildings) {
      return [];
    }

    return Object.entries(buildingsData)
      .filter(([, buildingData]) => this.supportsBuilding(buildingData))
      .map(([buildingType, buildingData]) => {
        const requiredGoods = buildingData.buildCost?.goods || {};
        const purchase = quotePurchase(this, requiredGoods, goodsData, internals);
        return {
          type: buildingType,
          label: buildingData.label || buildingType,
          buildCost: buildingData.buildCost,
          goodsCost: Object.entries(requiredGoods).map(([goodName, quantity]) => ({
            goodName,
            label: goodsData?.[goodName]?.label || goodName,
            quantity
          })),
          goodsTotal: purchase.success ? purchase.total : null,
          image: buildingData.image || '',
          data: buildingData,
          builtCount: this.buildings?.[buildingType]?.count || 0,
          isBuilt: (this.buildings?.[buildingType]?.count || 0) > 0,
          isUnderConstruction: this.buildingsUnderConstruction.some(entry => entry.type === buildingType)
        };
      });
  }

  /**
   * Find the player-controlled corporation that should fund construction here.
   * Prefers a direct owner-name match, then falls back to the asset list.
   * @param {Object} player - Active player state.
   * @param {Object[]} corporations - All game corporations.
   * @returns {Object|null} Matching corporation or null.
   * @example
   * const corporation = stellarObject.findControllingCorporation(player, corporations);
   */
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
  }

  /**
   * Queue construction and pay for it: the build credits plus the build-cost goods, bought from this
   * object's own market through `quotePurchase()` at the current price. Each type is built at most once.
   * @param {string} buildingType - Type of building to construct
   * @param {Object} buildingsData - Building definitions from buildings.json
   * @param {Object} [externalCreditSupport={}] - External credits available to fund construction
   * @param {Object} [pricing={}] - `{ goodsData, internals }` for pricing the build-cost goods.
   * @returns {Object} Construction result: `{ success: true, buildingType, buildingLabel, ticksRemaining,
   *   goodsCost, totalCost }` (totalCost is build credits plus goods), or `{ success: false, reason }`.
   * @example
   * const result = obj.constructBuilding('Mine', buildingsData, { availableCredits: 1500, spendCredits: () => true }, { goodsData, internals });
   */
  constructBuilding(buildingType, buildingsData, externalCreditSupport = {}, pricing = {}) {
    const buildingData = buildingsData?.[buildingType];
    if (!buildingData) {
      return {
        success: false,
        reason: this.resolveConstructionMessage(
          externalCreditSupport,
          'construction.reasons.unknown_building_type',
          {},
          'Unknown building type'
        )
      };
    }

    if (!this.supportsBuilding(buildingData)) {
      return {
        success: false,
        reason: this.resolveConstructionMessage(
          externalCreditSupport,
          'construction.reasons.unsupported_building',
          { buildingType },
          `${buildingType} is not supported here`
        )
      };
    }

    if (this.hasBuildingOrConstruction(buildingType)) {
      return {
        success: false,
        reason: this.resolveConstructionMessage(
          externalCreditSupport,
          'construction.reasons.already_built',
          { buildingType: buildingData.label || buildingType },
          `${buildingType} is already built here`
        )
      };
    }

    const buildCost = buildingData.buildCost || {};
    const requiredGoods = buildCost.goods || {};
    const purchase = quotePurchase(this, requiredGoods, pricing.goodsData, pricing.internals);
    if (!purchase.success) {
      return { success: false, reason: this.describePurchaseFailure(purchase, pricing.goodsData, externalCreditSupport) };
    }

    const requiredCredits = Number(buildCost.credits || 0) + purchase.total;
    const localCredits = Number(this.buildingCredits || 0);
    const externalCredits = Number(externalCreditSupport?.availableCredits || 0);

    if (localCredits + externalCredits < requiredCredits) {
      return {
        success: false,
        reason: this.resolveConstructionMessage(
          externalCreditSupport,
          'construction.reasons.insufficient_building_credits',
          { requiredCredits, availableCredits: localCredits + externalCredits },
          `Not enough credits to build here. Need ${requiredCredits} cr, have ${localCredits + externalCredits} cr`
        )
      };
    }

    const queuedConstructionIndex = this.buildingsUnderConstruction.length;
    const queued = this.addBuilding(buildingType, buildingsData);
    if (!queued) {
      return {
        success: false,
        reason: this.resolveConstructionMessage(
          externalCreditSupport,
          'construction.reasons.building_limit_reached',
          {},
          'Building limit reached or cannot construct building'
        )
      };
    }

    const localCreditsToSpend = Math.min(localCredits, requiredCredits);
    const externalCreditsToSpend = requiredCredits - localCreditsToSpend;

    if (
      externalCreditsToSpend > 0 &&
      (typeof externalCreditSupport?.spendCredits !== 'function' ||
      !externalCreditSupport.spendCredits(externalCreditsToSpend))
    ) {
      this.buildingsUnderConstruction.splice(queuedConstructionIndex, 1);
      return {
        success: false,
        reason: this.resolveConstructionMessage(
          externalCreditSupport,
          'construction.reasons.insufficient_building_credits',
          { requiredCredits, availableCredits: localCredits + externalCredits },
          `Not enough credits to build here. Need ${requiredCredits} cr, have ${localCredits + externalCredits} cr`
        )
      };
    }

    this.buildingCredits = localCredits - localCreditsToSpend;
    // TODO(M1.2): the goods payment (purchase.total) and the build credits go to nobody. Pay the goods to
    // this world's wallet once worlds hold money.
    purchase.purchases.forEach(({ goodName, quantity }) => {
      this.adjustMarketStock(goodName, -quantity);
    });

    return {
      success: true,
      buildingType,
      buildingLabel: buildingData.label || buildingType,
      ticksRemaining: buildingData.buildCost?.ticks || 0,
      goodsCost: purchase.total,
      totalCost: requiredCredits
    };
  }

  /**
   * Turn a failed build-cost purchase into a localized construction message.
   * @param {{reason: string, vars: Object}} failure - From `quotePurchase()`.
   * @param {Object} [goodsData={}] - Goods definitions, for labels.
   * @param {Object} [externalCreditSupport={}] - External construction helpers (message resolver).
   * @returns {string} Localized reason.
   * @example
   * const reason = obj.describePurchaseFailure({ reason: 'insufficient_stock', vars: { goodName: 'lumber', available: 2, required: 5 } }, goodsData);
   */
  describePurchaseFailure(failure, goodsData = {}, externalCreditSupport = {}) {
    const goodName = goodsData?.[failure.vars?.goodName]?.label || failure.vars?.goodName || '';
    if (failure.reason === 'insufficient_stock') {
      const { required: requiredQuantity, available: availableQuantity } = failure.vars;
      return this.resolveConstructionMessage(
        externalCreditSupport,
        'construction.reasons.insufficient_good',
        { goodName, requiredQuantity, availableQuantity },
        `Insufficient ${goodName} at this location. Need ${requiredQuantity}, have ${availableQuantity}`
      );
    }
    if (failure.reason === 'no_market') {
      return this.resolveConstructionMessage(
        externalCreditSupport,
        'construction.reasons.no_market',
        {},
        'This location has no market to buy building materials from'
      );
    }
    return this.resolveConstructionMessage(
      externalCreditSupport,
      'construction.reasons.unknown_good',
      { goodName },
      `Unknown building material: ${goodName}`
    );
  }

  /**
   * Resolve a localized construction failure message from external support.
   * Falls back to the provided English message when no resolver is supplied.
   * @param {Object} [externalCreditSupport={}] - External construction helpers
   * @param {string} messageKey - Dot-delimited message key from game_messages.json
   * @param {Object} [vars={}] - Template variables for replacement
   * @param {string} fallback - Fallback English message when lookup fails
   * @returns {string} Localized message text
   * @example
   * const reason = obj.resolveConstructionMessage({ getMessage: () => 'Localized text' }, 'construction.reasons.insufficient_building_credits', {}, 'Insufficient building credits at this location');
   */
  resolveConstructionMessage(externalCreditSupport = {}, messageKey, vars = {}, fallback = '') {
    if (typeof externalCreditSupport?.getMessage === 'function') {
      return externalCreditSupport.getMessage(messageKey, vars, fallback);
    }
    return fallback;
  }

  /**
   * Remove a building from this stellar object
   * @param {string} buildingType - Type of building to remove
   * @returns {boolean} True if building was removed, false if none exist
   */
  removeBuilding(buildingType) {
    if (!this.buildings[buildingType] || this.buildings[buildingType].count === 0) {
      return false;
    }

    this.buildings[buildingType].count--;
    if (this.buildings[buildingType].count === 0) {
      delete this.buildings[buildingType];
    }

    return true;
  }

  /**
   * Record one finished building of a type. The single place a building is added to `buildings`, used when
   * construction completes and when a building is granted.
   * @param {string} buildingType - Building type from buildings.json.
   * @returns {void}
   * @example
   * obj.completeBuilding('Farm');
   */
  completeBuilding(buildingType) {
    if (!this.buildings[buildingType]) {
      this.buildings[buildingType] = { count: 0 };
    }
    this.buildings[buildingType].count++;
  }

  /**
   * Give this object a finished building at no cost and with no construction time, as in a new company's
   * starting package. Follows the same rules as construction: the type must exist and be supported here,
   * there must be room under the building limit, and each type is built at most once per object.
   * @param {string} buildingType - Building type from buildings.json.
   * @param {Object} buildingsData - Building definitions from buildings.json.
   * @returns {boolean} True if the building was added.
   * @example
   * homeWorld.grantBuilding('Farm', buildingsData); // true
   */
  grantBuilding(buildingType, buildingsData) {
    const buildingData = buildingsData?.[buildingType];
    if (!buildingData || !this.supportsBuilding(buildingData)) {
      return false;
    }
    if (this.hasBuildingOrConstruction(buildingType)) {
      return false;
    }
    if (this.getBuildingCount() + this.buildingsUnderConstruction.length >= this.buildingLimit) {
      return false;
    }
    this.completeBuilding(buildingType);
    return true;
  }

  /**
   * Get the total number of buildings on this object
   * @returns {number} Total building count
   */
  getBuildingCount() {
    return Object.values(this.buildings).reduce(
      (sum, building) => sum + (building.count || 0),
      0
    );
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
   * Calculate the economic value of this stellar object
   * Does not include population - value is based on capabilities and infrastructure only
   * @param {Object} baseValues - Base values for different property types
   * @returns {number} The calculated value
   */
  calculateValue(baseValues = {}) {
    let value = 0;

    // Base value from building credits
    value += this.buildingCredits || 0;

    // Add value from market capability
    if (this.capabilities.market) {
      value += baseValues.marketValue || 10000;
    }

    // Add value from shipyard capability
    if (this.capabilities.shipyard) {
      value += baseValues.shipyardValue || 15000;
    }

    // Add value from buildings capability
    if (this.capabilities.buildings) {
      value += baseValues.buildingValue || 5000;
    }

    // Add value from building limit
    const buildingLimitValue = baseValues.buildingLimitValue || 500;
    value += (this.buildingLimit || 0) * buildingLimitValue;

    this.value = Math.round(value);
    return this.value;
  }

  /**
   * Set the owner of this stellar object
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
   * @param {Object} data - Event data as `{ ticks, delta, action }`
   * @param {number} [data.delta=1] - Ticks elapsed since the previous event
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

    // Process construction queue
    for (let i = this.buildingsUnderConstruction.length - 1; i >= 0; i--) {
      const construction = this.buildingsUnderConstruction[i];
      construction.ticksRemaining -= elapsed;

      // If construction is complete, add building to inventory
      if (construction.ticksRemaining <= 0) {
        this.completeBuilding(construction.type);

        // Remove from construction queue
        this.buildingsUnderConstruction.splice(i, 1);
      }
    }

    // TODO: Simple goods production
    // This is a placeholder for future implementation
    // Will check resources and produce goods based on:
    // - Buildings present (mines, farms, factories)
    // - Productivity modifiers for this location
    // - Resource availability (check before production)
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
    return restoreFields(obj, data, { exclude: ['populationGrowthDivisor'] });
  }
}

module.exports = {
  StellarObject,
  createConstructionCreditSupport
};
