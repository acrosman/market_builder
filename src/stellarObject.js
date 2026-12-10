const { loadContent } = require('./contentCache');
const { toPlainData, restoreFields } = require('./serialization');
const { quotePurchase } = require('./pricing');
const { SET_BALANCE } = require('./economy/balance');
const { NOTICE_TYPES } = require('./time/clock');
const { buildingProducts, resolveProduct } = require('./economy/production');
const { runWorldDay } = require('./economy/worldDay');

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
   * @param {string|null} [product=null] - What it will make once built, for production buildings (D-50).
   * @returns {boolean} True if building was queued, false if at limit
   * @example
   * obj.addBuilding('Farm', buildingsData, 'cotton');
   */
  addBuilding(buildingType, buildingsData, product = null) {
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
    const entry = {
      type: buildingType,
      label: buildingInfo.label || buildingType,
      ticksRemaining: buildingInfo.buildCost.ticks
    };
    if (product) {
      entry.product = product;
    }
    this.buildingsUnderConstruction.push(entry);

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
   *   label; `goodsTotal` is what those goods cost now (local market plus galaxy imports), and
   *   `goodsImportTotal` the imported part; both null only when a cost names an unknown good.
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
          goodsImportTotal: purchase.success ? purchase.importTotal : null,
          image: buildingData.image || '',
          data: buildingData,
          builtCount: this.buildings?.[buildingType]?.count || 0,
          isBuilt: (this.buildings?.[buildingType]?.count || 0) > 0,
          isUnderConstruction: this.buildingsUnderConstruction.some(entry => entry.type === buildingType),
          // What it can make, and what the built or queued one is set to (D-50).
          products: buildingProducts(buildingData).map((goodName) => ({
            goodName,
            label: goodsData?.[goodName]?.label || goodName
          })),
          product: this.getBuildingProduct(buildingType, buildingsData)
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
   * object's own market through `quotePurchase()` at the current price, with any shortfall imported from the
   * galaxy. Each type is built at most once.
   * @param {string} buildingType - Type of building to construct
   * @param {Object} buildingsData - Building definitions from buildings.json
   * @param {Object} [payment={}] - Who pays: `{ availableCredits, pay({ world, toWorld, toGalaxy }), getMessage }`,
   *   from `createConstructionPayment()` in `src/economy/companyFinance.js`.
   * @param {Object} [pricing={}] - `{ goodsData, internals }` for pricing the build-cost goods.
   * @param {Object} [options={}] - Options.
   * @param {string} [options.product] - What a production building will make; one of its buildings.json
   *   `products`, defaulting to the first (D-50).
   * @returns {Object} Construction result: `{ success: true, buildingType, buildingLabel, product,
   *   ticksRemaining, goodsCost, importCost, totalCost }` (totalCost is build credits plus goods; product is
   *   null for a building that makes nothing), or `{ success: false, reason }`.
   * @example
   * const result = obj.constructBuilding('Farm', buildingsData, payment, { goodsData, internals }, { product: 'cotton' });
   */
  constructBuilding(buildingType, buildingsData, payment = {}, pricing = {}, options = {}) {
    const buildingData = buildingsData?.[buildingType];
    if (!buildingData) {
      return {
        success: false,
        reason: this.resolveConstructionMessage(
          payment,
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
          payment,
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
          payment,
          'construction.reasons.already_built',
          { buildingType: buildingData.label || buildingType },
          `${buildingType} is already built here`
        )
      };
    }

    const products = buildingProducts(buildingData);
    const product = products.length > 0 ? (options.product ?? products[0]) : null;
    if (product !== null && !products.includes(product)) {
      return {
        success: false,
        reason: this.resolveConstructionMessage(
          payment,
          'construction.reasons.invalid_product',
          { buildingType: buildingData.label || buildingType },
          `${buildingType} can't make that`
        )
      };
    }

    const buildCost = buildingData.buildCost || {};
    const purchase = quotePurchase(this, buildCost.goods || {}, pricing.goodsData, pricing.internals);
    if (!purchase.success) {
      return { success: false, reason: this.describePurchaseFailure(purchase, pricing.goodsData, payment) };
    }

    // The builder pays the build credits and local goods to this world, and imports to the galaxy. World
    // building credits no longer pay for anything (D-41).
    // TODO(D-41): `buildingCredits` stays in stellarObjects.json unused; decide whether it becomes a subsidy.
    const buildCredits = Number(buildCost.credits || 0);
    const requiredCredits = buildCredits + purchase.total;
    const availableCredits = Number(payment?.availableCredits || 0);
    const insufficientCredits = () => ({
      success: false,
      reason: this.resolveConstructionMessage(
        payment,
        'construction.reasons.insufficient_building_credits',
        { requiredCredits, availableCredits },
        `Not enough credits to build here. Need ${requiredCredits} cr, have ${availableCredits} cr`
      )
    });

    if (availableCredits < requiredCredits) {
      return insufficientCredits();
    }

    const queuedConstructionIndex = this.buildingsUnderConstruction.length;
    const queued = this.addBuilding(buildingType, buildingsData, product);
    if (!queued) {
      return {
        success: false,
        reason: this.resolveConstructionMessage(
          payment,
          'construction.reasons.building_limit_reached',
          {},
          'Building limit reached or cannot construct building'
        )
      };
    }

    const paid = typeof payment?.pay === 'function' && payment.pay({
      world: this,
      toWorld: buildCredits + purchase.localTotal,
      toGalaxy: purchase.importTotal
    });
    if (!paid) {
      this.buildingsUnderConstruction.splice(queuedConstructionIndex, 1);
      return insufficientCredits();
    }

    purchase.purchases.forEach(({ goodName, localQuantity }) => {
      if (localQuantity > 0) {
        this.adjustMarketStock(goodName, -localQuantity);
      }
    });

    return {
      success: true,
      buildingType,
      buildingLabel: buildingData.label || buildingType,
      product,
      ticksRemaining: buildingData.buildCost?.ticks || 0,
      goodsCost: purchase.total,
      importCost: purchase.importTotal,
      totalCost: requiredCredits
    };
  }

  /**
   * Turn a failed build-cost purchase into a localized construction message. Shortfalls are imported, so
   * the only failure left is a cost naming a good that doesn't exist (a data error).
   * @param {{reason: string, vars: Object}} failure - From `quotePurchase()`.
   * @param {Object} [goodsData={}] - Goods definitions, for labels.
   * @param {Object} [payment={}] - Construction payment, for its message resolver.
   * @returns {string} Localized reason.
   * @example
   * const reason = obj.describePurchaseFailure({ reason: 'unknown_good', vars: { goodName: 'unobtainium' } }, goodsData);
   */
  describePurchaseFailure(failure, goodsData = {}, payment = {}) {
    const goodName = goodsData?.[failure.vars?.goodName]?.label || failure.vars?.goodName || '';
    return this.resolveConstructionMessage(
      payment,
      'construction.reasons.unknown_good',
      { goodName },
      `Unknown building material: ${goodName}`
    );
  }

  /**
   * Resolve a localized construction failure message from external support.
   * Falls back to the provided English message when no resolver is supplied.
   * @param {Object} [payment={}] - Construction payment, whose `getMessage` resolves the text
   * @param {string} messageKey - Dot-delimited message key from game_messages.json
   * @param {Object} [vars={}] - Template variables for replacement
   * @param {string} fallback - Fallback English message when lookup fails
   * @returns {string} Localized message text
   * @example
   * const reason = obj.resolveConstructionMessage({ getMessage: () => 'Localized text' }, 'construction.reasons.insufficient_building_credits', {}, 'Insufficient building credits at this location');
   */
  resolveConstructionMessage(payment = {}, messageKey, vars = {}, fallback = '') {
    if (typeof payment?.getMessage === 'function') {
      return payment.getMessage(messageKey, vars, fallback);
    }
    return fallback;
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
   * @param {Object} [options={}] - Options.
   * @param {string|null} [options.product=null] - What it makes, for production buildings (D-50).
   * @returns {void}
   * @example
   * obj.completeBuilding('Farm', { product: 'wheat' });
   */
  completeBuilding(buildingType, { product = null } = {}) {
    if (!this.buildings[buildingType]) {
      this.buildings[buildingType] = { count: 0 };
    }
    this.buildings[buildingType].count++;
    if (product) {
      this.buildings[buildingType].product = product;
    }
  }

  /**
   * What a built or queued building of a type makes: the product it was set to, or its first product when it
   * carries none (older saves). Null when there is no such building or it makes nothing.
   * @param {string} buildingType - Building type from buildings.json.
   * @param {Object} buildingsData - Building definitions from buildings.json.
   * @returns {string|null} Good id.
   * @example
   * homeWorld.getBuildingProduct('Farm', buildingsData); // 'wheat'
   */
  getBuildingProduct(buildingType, buildingsData) {
    const buildingData = buildingsData?.[buildingType];
    const built = this.buildings?.[buildingType];
    if (built && built.count > 0) {
      return resolveProduct(buildingData, built.product);
    }
    const queued = this.buildingsUnderConstruction.find(entry => entry.type === buildingType);
    return queued ? resolveProduct(buildingData, queued.product) : null;
  }

  /**
   * Set what a built production building makes, from the next daily cycle (D-50). Switching keeps any
   * fraction of a unit already made; it is counted toward the new product.
   * @param {string} buildingType - Building type from buildings.json.
   * @param {string} product - Good id, one of the building's `products`.
   * @param {Object} buildingsData - Building definitions from buildings.json.
   * @returns {{success: true, product: string}|{success: false, reason: string}} Reason `not_built` or
   *   `invalid_product`.
   * @example
   * homeWorld.setBuildingProduct('Farm', 'cotton', buildingsData); // { success: true, product: 'cotton' }
   */
  setBuildingProduct(buildingType, product, buildingsData) {
    const built = this.buildings?.[buildingType];
    if (!built || built.count <= 0) {
      return { success: false, reason: 'not_built' };
    }
    if (!buildingProducts(buildingsData?.[buildingType]).includes(product)) {
      return { success: false, reason: 'invalid_product' };
    }
    built.product = product;
    return { success: true, product };
  }

  /**
   * A copy of a built building's record: `{ count, product, outputCarry, upkeepCarry }` (the last three may be
   * missing). The daily cycle reads it; change it only through this class's methods.
   * @param {string} buildingType - Building type from buildings.json.
   * @returns {Object|null} Copy of the record, or null when none is built.
   * @example
   * const farm = world.getBuildingRecord('Farm'); // { count: 1, product: 'wheat', outputCarry: 0.4 }
   */
  getBuildingRecord(buildingType) {
    const built = this.buildings?.[buildingType];
    if (!built || built.count <= 0) {
      return null;
    }
    return { ...built, upkeepCarry: { ...(built.upkeepCarry || {}) } };
  }

  /**
   * Store the fractions of a unit a building has made or used up but not yet traded, so whole units are
   * traded each day and nothing is lost to rounding.
   * @param {string} buildingType - Building type from buildings.json.
   * @param {Object} carries - Carries to store.
   * @param {number} [carries.outputCarry] - Fraction of a unit of output made but not sold.
   * @param {Object<string, number>} [carries.upkeepCarry] - Fractions of upkeep goods used but not bought.
   * @returns {void}
   * @example
   * world.setBuildingCarries('Farm', { outputCarry: 0.4, upkeepCarry: { chemicals: 0.5 } });
   */
  setBuildingCarries(buildingType, { outputCarry, upkeepCarry } = {}) {
    const built = this.buildings?.[buildingType];
    if (!built) {
      return;
    }
    if (outputCarry !== undefined) {
      built.outputCarry = outputCarry;
    }
    if (upkeepCarry !== undefined) {
      built.upkeepCarry = { ...upkeepCarry };
    }
  }

  /**
   * The finished buildings here, for display: each with its label, count, and what it makes.
   * @param {Object} buildingsData - Building definitions from buildings.json.
   * @param {Object} [goodsData={}] - Goods definitions, for product labels.
   * @returns {{type: string, label: string, count: number, product: string|null, productLabel: string|null}[]}
   *   One entry per building type.
   * @example
   * homeWorld.describeBuildings(buildingsData, goodsData);
   * // [{ type: 'Farm', label: 'Farm', count: 1, product: 'wheat', productLabel: 'Wheat' }]
   */
  describeBuildings(buildingsData, goodsData = {}) {
    return Object.entries(this.buildings || {})
      .filter(([, record]) => record.count > 0)
      .map(([type, record]) => {
        const product = resolveProduct(buildingsData?.[type], record.product);
        return {
          type,
          label: buildingsData?.[type]?.label || type,
          count: record.count,
          product,
          productLabel: product ? (goodsData?.[product]?.label || product) : null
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
    this.completeBuilding(buildingType, { product: resolveProduct(buildingData) });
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

    // Process construction queue
    for (let i = this.buildingsUnderConstruction.length - 1; i >= 0; i--) {
      const construction = this.buildingsUnderConstruction[i];
      construction.ticksRemaining -= elapsed;

      // If construction is complete, add building to inventory
      if (construction.ticksRemaining <= 0) {
        this.completeBuilding(construction.type, { product: construction.product || null });

        // Remove from construction queue
        this.buildingsUnderConstruction.splice(i, 1);

        data?.notify?.({
          type: NOTICE_TYPES.CONSTRUCTION_COMPLETE,
          objectId: this.id,
          objectName: this.name,
          systemId: this.location,
          buildingType: construction.type,
          buildingLabel: construction.label || construction.type
        });
      }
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
    return restoreFields(obj, data, { exclude: ['populationGrowthDivisor'] });
  }
}

module.exports = {
  StellarObject
};
