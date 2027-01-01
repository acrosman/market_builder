const { toPlainData, restoreFields } = require('./serialization');
const { SET_BALANCE } = require('./economy/balance');
const { CompanyLedger } = require('./companyLedger');

/**
 * Owner name of worlds no company owns. No company may take this name.
 * @type {string}
 */
const INDEPENDENT_OWNER = 'Independent';

/**
 * Default stock pricer: values every unit at 0.
 * @returns {number} 0.
 */
const NO_STOCK_PRICE = () => 0;

/**
 * Default building pricer: values a world's buildings at 0.
 * @returns {number} 0.
 */
const NO_BUILDING_PRICE = () => 0;

/**
 * Represents a Corporation in Universe Market Builder.
 * Corporations own assets (stellar objects, ships, goods held at their worlds) and track their total value.
 */
class Corporation {
  /**
   * Creates a new Corporation
   * @param {string} name - The name of the corporation
   * @param {string} description - Description of the corporation
   * @param {boolean} isPlayerOwned - Whether this corporation is owned by the player
   * @param {number} cashReserves - Initial fungible cash reserves
   */
  constructor(name, description, isPlayerOwned = false, cashReserves = 0) {
    this.name = name;
    this.description = description;
    this.isPlayerOwned = isPlayerOwned;
    this.stellarObjects = []; // Array of stellar object IDs owned by this corporation
    this.ships = []; // Array of ship IDs owned by this corporation
    // Goods held at each world (M2.2): { [worldId]: { goods: { good: units }, holds: { good: true } } }
    this.stock = {};
    this.cashReserves = Corporation.normalizeCashReserves(cashReserves);
    this.dividendRate = 0;
    this.sharesIssued = 0;
    this.debt = 0; // Owed to the bank on the company's credit line (M1.9, src/bank.js)
    this.debtDays = 0; // Debt at the end of each day this week, added up, for the week's interest
    this.bankWarnings = 0; // Week's ends in a row the bank has warned it about its debt (M3.2, src/solvency.js)
    this.missedPayment = false; // Whether its cash was below zero at the last week's end (M4.1c, src/worldSale.js)
    this.homeWorldId = null; // Stellar object id of the company's home world, set by the starting package
    // Cash factories keep back from buying inputs (M2.3, D-110); null means the tuning default
    this.factoryCashReserve = null;
    this.ledger = new CompanyLedger(); // Its last week of days, for the dashboard and weekly summary (M1.10)
  }

  /**
   * The cash the company's factories keep back from buying inputs (D-110): the player's setting, or the default.
   * @param {number} [defaultReserve=0] - The tuning default (`factories.cashReserve`), used when none is set.
   * @returns {number} Whole credits.
   * @example
   * company.getFactoryCashReserve(1000); // 1000 until the player sets one
   */
  getFactoryCashReserve(defaultReserve = 0) {
    return this.factoryCashReserve ?? defaultReserve;
  }

  /**
   * Set the cash the company's factories keep back from buying inputs (D-110).
   * @param {number|null} credits - Whole credits, 0 or more; null to go back to the tuning default.
   * @returns {void}
   * @throws {TypeError} When credits is neither a non-negative integer nor null.
   * @example
   * company.setFactoryCashReserve(2500);
   */
  setFactoryCashReserve(credits) {
    if (credits !== null && !(Number.isInteger(credits) && credits >= 0)) {
      throw new TypeError('factoryCashReserve must be a non-negative integer or null');
    }
    this.factoryCashReserve = credits;
  }

  /**
   * Get the id of the company's home world.
   * @returns {number|null} Stellar object id, or null when the company has none.
   * @example
   * const homeWorld = game.findStellarObject(corporation.getHomeWorldId());
   */
  getHomeWorldId() {
    return this.homeWorldId;
  }

  /**
   * Set the company's home world.
   * @param {number|null} stellarObjectId - Stellar object id, or null to clear it.
   * @returns {void}
   * @throws {TypeError} When the id is neither a non-negative integer nor null.
   * @example
   * corporation.setHomeWorldId(homeWorld.id);
   */
  setHomeWorldId(stellarObjectId) {
    if (stellarObjectId !== null && !(Number.isInteger(stellarObjectId) && stellarObjectId >= 0)) {
      throw new TypeError('homeWorldId must be a non-negative integer or null');
    }
    this.homeWorldId = stellarObjectId;
  }

  /**
   * Check a proposed company name. Worlds are owned by company name, so two companies with the same name
   * would share ownership, and a company called "Independent" would make its worlds read as unowned.
   * Names are trimmed and compared without regard to case.
   * @param {*} name - Proposed name.
   * @param {string[]} [otherNames=[]] - Names of every other company (leave out the one being renamed).
   * @returns {{valid: boolean, name: string, reason: ('empty'|'reserved'|'taken'|null)}} The trimmed name,
   *   and why it was refused, if it was.
   * @example
   * Corporation.checkName(' Independent ', ['Acme']); // { valid: false, name: 'Independent', reason: 'reserved' }
   */
  static checkName(name, otherNames = []) {
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (trimmed.length === 0) {
      return { valid: false, name: trimmed, reason: 'empty' };
    }
    const folded = trimmed.toLowerCase();
    if (folded === INDEPENDENT_OWNER.toLowerCase()) {
      return { valid: false, name: trimmed, reason: 'reserved' };
    }
    if (otherNames.some(other => typeof other === 'string' && other.trim().toLowerCase() === folded)) {
      return { valid: false, name: trimmed, reason: 'taken' };
    }
    return { valid: true, name: trimmed, reason: null };
  }

  /**
   * Rename the company. Its worlds are owned by name, so the caller gives them the new name too
   * (`update-company-profile`, src/ipc/companyHandlers.js).
   * @param {string} name - New name.
   * @param {string[]} [otherNames=[]] - Names of every other company.
   * @returns {{valid: boolean, name: string, reason: (string|null)}} `Corporation.checkName()`'s answer; the name
   *   changes only when it is valid.
   * @example
   * company.rename('Acme Hauling', ['Rival Co']).valid; // true
   */
  rename(name, otherNames = []) {
    const nameCheck = Corporation.checkName(name, otherNames);
    if (nameCheck.valid) {
      this.name = nameCheck.name;
    }
    return nameCheck;
  }

  /**
   * Set the company's description.
   * @param {string} description - Text, trimmed here.
   * @returns {void}
   * @example
   * company.setDescription('Flour, bread and nothing else');
   */
  setDescription(description) {
    this.description = String(description).trim();
  }

  /**
   * Convert reserve input to a whole number of credits. Company cash is signed: a negative balance (an
   * overdraft from charges the company can't refuse) is kept, not turned into 0.
   * Object input (an old reserve format) is summed across its numeric properties.
   * Non-finite and invalid values default to 0; fractions round toward zero.
   * @param {number|Object} cashReserves - Reserve value to normalize
   * @returns {number} Whole credits, possibly negative
   * @example
   * Corporation.normalizeCashReserves(-250); // -250
   */
  static normalizeCashReserves(cashReserves) {
    if (typeof cashReserves === 'number' && Number.isFinite(cashReserves)) {
      return Math.trunc(cashReserves);
    }

    if (cashReserves && typeof cashReserves === 'object') {
      const total = Object.values(cashReserves).reduce((sum, amount) => {
        if (typeof amount === 'number' && Number.isFinite(amount)) {
          return sum + amount;
        }
        return sum;
      }, 0);
      return Math.trunc(total);
    }

    return 0;
  }

  /**
   * Adds a stellar object to the corporation's assets
   * @param {number} stellarObjectId - The ID of the stellar object to add
   */
  addStellarObject(stellarObjectId) {
    if (!this.stellarObjects.includes(stellarObjectId)) {
      this.stellarObjects.push(stellarObjectId);
    }
  }

  /**
   * Removes a stellar object from the corporation's assets
   * @param {number} stellarObjectId - The ID of the stellar object to remove
   */
  removeStellarObject(stellarObjectId) {
    const index = this.stellarObjects.indexOf(stellarObjectId);
    if (index > -1) {
      this.stellarObjects.splice(index, 1);
    }
  }

  /**
   * Adds a ship to the corporation's assets
   * @param {number} shipId - The ID of the ship to add
   */
  addShip(shipId) {
    if (!this.ships.includes(shipId)) {
      this.ships.push(shipId);
    }
  }

  /**
   * Removes a ship from the corporation's assets
   * @param {number} shipId - The ID of the ship to remove
   */
  removeShip(shipId) {
    const index = this.ships.indexOf(shipId);
    if (index > -1) {
      this.ships.splice(index, 1);
    }
  }

  /**
   * The stock record for one world, created on first use.
   * @param {number|string} worldId - Stellar object id.
   * @returns {{goods: Object<string, number>, holds: Object<string, boolean>}} The live record.
   * @example
   * this.stockRecord(3).goods.wheat;
   */
  stockRecord(worldId) {
    const key = String(worldId);
    if (!this.stock[key]) {
      this.stock[key] = { goods: {}, holds: {} };
    }
    return this.stock[key];
  }

  /**
   * Units of a good the company holds at a world (M2.2).
   * @param {number|string} worldId - Stellar object id.
   * @param {string} goodName - Good id.
   * @returns {number} Whole units, 0 when none.
   * @example
   * const wheat = company.getStock(3, 'wheat');
   */
  getStock(worldId, goodName) {
    return this.stock[String(worldId)]?.goods[goodName] || 0;
  }

  /**
   * Everything the company holds at a world.
   * @param {number|string} worldId - Stellar object id.
   * @returns {Object<string, number>} A copy: units by good id.
   * @example
   * company.getStockAt(3); // { wheat: 120 }
   */
  getStockAt(worldId) {
    return { ...(this.stock[String(worldId)]?.goods || {}) };
  }

  /**
   * Total units the company holds at a world, all goods together (storage is counted in units).
   * @param {number|string} worldId - Stellar object id.
   * @returns {number} Whole units.
   * @example
   * const used = company.getStockTotal(3);
   */
  getStockTotal(worldId) {
    return Object.values(this.stock[String(worldId)]?.goods || {}).reduce((sum, units) => sum + units, 0);
  }

  /**
   * Ids of the worlds where the company holds goods or has hold settings.
   * @returns {number[]} Stellar object ids.
   * @example
   * company.getStockWorldIds(); // [3]
   */
  getStockWorldIds() {
    return Object.keys(this.stock).map(Number);
  }

  /**
   * Put goods into the company's stock at a world. Capacity is the caller's to check
   * (`stockRoom()` in src/economy/companyStock.js).
   * @param {number|string} worldId - Stellar object id.
   * @param {string} goodName - Good id.
   * @param {number} quantity - Whole units, more than 0.
   * @returns {boolean} True when added; false for a quantity that isn't a positive whole number.
   * @example
   * company.addStock(3, 'wheat', 60);
   */
  addStock(worldId, goodName, quantity) {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      return false;
    }
    const goods = this.stockRecord(worldId).goods;
    goods[goodName] = (goods[goodName] || 0) + quantity;
    return true;
  }

  /**
   * Take goods out of the company's stock at a world.
   * @param {number|string} worldId - Stellar object id.
   * @param {string} goodName - Good id.
   * @param {number} quantity - Whole units, more than 0.
   * @returns {boolean} True when removed; false (nothing changes) when the stock is short or the quantity
   *   isn't a positive whole number.
   * @example
   * company.removeStock(3, 'wheat', 20);
   */
  removeStock(worldId, goodName, quantity) {
    if (!Number.isInteger(quantity) || quantity <= 0 || this.getStock(worldId, goodName) < quantity) {
      return false;
    }
    const goods = this.stockRecord(worldId).goods;
    goods[goodName] -= quantity;
    if (goods[goodName] === 0) {
      delete goods[goodName];
    }
    return true;
  }

  /**
   * Drop everything recorded at a world, stock and hold settings, when the company stops owning it (src/ownership.js).
   * @param {number|string} worldId - Stellar object id.
   * @returns {Object<string, number>} The units it held there, by good id.
   * @example
   * company.clearStockAt(3); // { wheat: 120 }
   */
  clearStockAt(worldId) {
    const goods = this.getStockAt(worldId);
    delete this.stock[String(worldId)];
    return goods;
  }

  /**
   * Whether the company holds a good's output at a world instead of selling it (D-95).
   * @param {number|string} worldId - Stellar object id.
   * @param {string} goodName - Good id.
   * @returns {boolean} True when held.
   * @example
   * if (company.isHeld(3, 'wheat')) { ... }
   */
  isHeld(worldId, goodName) {
    return this.stock[String(worldId)]?.holds[goodName] === true;
  }

  /**
   * Hold a good's output at a world, or stop holding it (D-95).
   * @param {number|string} worldId - Stellar object id.
   * @param {string} goodName - Good id.
   * @param {boolean} held - True to hold.
   * @returns {void}
   * @example
   * company.setHeld(3, 'wheat', true);
   */
  setHeld(worldId, goodName, held) {
    const holds = this.stockRecord(worldId).holds;
    if (held) {
      holds[goodName] = true;
    } else {
      delete holds[goodName];
    }
  }

  /**
   * The goods the company holds at a world.
   * @param {number|string} worldId - Stellar object id.
   * @returns {string[]} Good ids.
   * @example
   * company.getHeldGoods(3); // ['wheat']
   */
  getHeldGoods(worldId) {
    return Object.keys(this.stock[String(worldId)]?.holds || {});
  }

  /**
   * The company's cash. Signed: negative while overdrawn.
   * @returns {number} Whole credits.
   * @example
   * const cash = company.getBalance();
   */
  getBalance() {
    return this.cashReserves;
  }

  /**
   * Set the company's cash. Only money.js calls this; everything else moves money with `transfer()`.
   * @param {number} value - New balance.
   * @returns {void}
   */
  [SET_BALANCE](value) {
    this.cashReserves = value;
  }

  /**
   * Companies may be overdrawn, but only by charges they can't refuse (`allowOverdraft` transfers).
   * @returns {boolean} Always true.
   * @example
   * company.canOverdraw(); // true
   */
  canOverdraw() {
    return true;
  }

  /**
   * Gets total corporation fungible cash reserves
   * @returns {number} Total reserve amount
   */
  getTotalCashReserves() {
    return this.cashReserves;
  }

  /**
   * Set the corporation's dividend payout rate.
   * @param {number} rate - Dividend rate percentage from 0 to 100.
   * @returns {boolean} True when updated, false for invalid values.
   */
  setDividendRate(rate) {
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0 || rate > 100) {
      return false;
    }
    this.dividendRate = rate;
    return true;
  }

  /**
   * Issue additional stock shares.
   * @param {number} count - Number of shares to issue.
   * @returns {boolean} True when shares are issued, false otherwise.
   */
  issueShares(count) {
    if (!Number.isInteger(count) || count <= 0) {
      return false;
    }
    this.sharesIssued += count;
    return true;
  }

  /**
   * What the company owes the bank on its credit line (M1.9). Overdrawn cash is not counted here.
   * @returns {number} Whole credits.
   * @example
   * company.getOutstandingDebt(); // 15000
   */
  getOutstandingDebt() {
    return this.debt;
  }

  /**
   * Add to what the company owes. The credits themselves move through `money.transfer()`; `borrow()` in src/bank.js
   * is the only caller.
   * @param {number} amount - Positive whole credits.
   * @returns {void}
   * @throws {TypeError} For any other amount.
   * @example
   * company.addDebt(5000);
   */
  addDebt(amount) {
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw new TypeError(`Debt changes by positive whole credits, got ${amount}`);
    }
    this.debt += amount;
  }

  /**
   * Take a repayment off what the company owes. The credits themselves move through `money.transfer()`; `repay()` in
   * src/bank.js is the only caller, and never pays more than is owed.
   * @param {number} amount - Positive whole credits, at most the debt.
   * @returns {void}
   * @throws {TypeError} For any other amount.
   * @example
   * company.reduceDebt(500);
   */
  reduceDebt(amount) {
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > this.debt) {
      throw new TypeError(`A repayment is positive whole credits up to the ${this.debt} owed, got ${amount}`);
    }
    this.debt -= amount;
  }

  /**
   * Count today's debt toward the week's interest, which is charged on the week's average (src/bank.js).
   * @returns {void}
   * @example
   * company.countDebtDay();
   */
  countDebtDay() {
    this.debtDays += this.debt;
  }

  /**
   * Take the week's count of debt, starting the next week from 0.
   * @returns {number} Credits owed at the end of each day since the last call, added up.
   * @example
   * const averageDebt = company.takeDebtDays() / 7;
   */
  takeDebtDays() {
    const total = this.debtDays;
    this.debtDays = 0;
    return total;
  }

  /**
   * How many week's ends in a row the bank has warned the company that it owes too much (M3.2).
   * @returns {number} Warnings, 0 when it is in good standing.
   * @example
   * company.getBankWarnings(); // 1
   */
  getBankWarnings() {
    return this.bankWarnings;
  }

  /**
   * Set the count of the bank's warnings. For src/solvency.js only.
   * @param {number} count - Whole number, 0 or more.
   * @returns {void}
   * @throws {TypeError} When the count isn't one.
   * @example
   * company.setBankWarnings(0);
   */
  setBankWarnings(count) {
    if (!Number.isInteger(count) || count < 0) {
      throw new TypeError(`Bank warnings are a whole number of 0 or more, got ${count}`);
    }
    this.bankWarnings = count;
  }

  /**
   * Whether the company missed its last payment: its cash didn't cover the week's interest and bills.
   * @returns {boolean} True until a week ends with its cash at zero or above.
   * @example
   * company.hasMissedPayment(); // false
   */
  hasMissedPayment() {
    return this.missedPayment;
  }

  /**
   * Record whether the company missed a payment at a week's end. Only src/solvency.js does this.
   * @param {boolean} missed - True when it did.
   * @returns {void}
   * @example
   * company.setMissedPayment(true);
   */
  setMissedPayment(missed) {
    this.missedPayment = Boolean(missed);
  }

  /**
   * Build a renderer-friendly company management snapshot.
   * @param {Universe} universe - The universe used for valuation calculations.
   * @param {Object} [shipValues={}] - Optional ship valuation map.
   * @param {Function} [priceStock] - `(worldId, goodName) => credits` per unit of stock held at a world;
   *   `createStockPricer()` in src/economy/companyStock.js. Stock counts as 0 without it.
   * @param {Function} [priceBuildings] - `(world) => credits` for a world's finished buildings; see
   *   `calculateAssetValue()`.
   * @returns {Object} Company management state.
   * @example
   * corporation.getCompanyManagementState(universe, {}, game.getStockPricer(), createBuildingPricer(game));
   */
  getCompanyManagementState(universe, shipValues = {}, priceStock = NO_STOCK_PRICE, priceBuildings = NO_BUILDING_PRICE) {
    let value = 0;
    let ownedStellarObjects = [];
    if (universe && Array.isArray(universe.stellarObjects)) {
      value = this.calculateTotalValue(universe, shipValues, priceStock, priceBuildings);
      const stellarObjectById = new Map(universe.stellarObjects.map(stellarObject => [stellarObject.id, stellarObject]));
      const systemById = new Map(
        Array.isArray(universe.systems)
          ? universe.systems.map(system => [system.id, system])
          : []
      );
      ownedStellarObjects = this.stellarObjects
        .map(objId => stellarObjectById.get(objId))
        .filter(Boolean)
        .map((stellarObject) => {
          const locationSystem = systemById.get(stellarObject.location);
          const locationName = locationSystem && locationSystem.name ? locationSystem.name : stellarObject.location;
          return {
            id: stellarObject.id,
            name: stellarObject.name,
            className: stellarObject.className,
            location: stellarObject.location,
            locationName,
            value: stellarObject.value || 0
          };
        });
    }

    return {
      name: this.name,
      description: this.description,
      value,
      totalCashReserves: this.getTotalCashReserves(),
      dividendRate: this.dividendRate || 0,
      sharesIssued: this.sharesIssued || 0,
      outstandingDebt: this.getOutstandingDebt(),
      ownedStellarObjects,
      ships: Array.isArray(this.ships) ? [...this.ships] : []
    };
  }

  /**
   * What the company is worth: everything it owns less what it owes the bank, so borrowing leaves it unchanged.
   * Negative when debts exceed assets.
   * @param {Universe} universe - The universe object to get stellar object values
   * @param {Object} shipValues - Object mapping ship types/IDs to values
   * @param {Function} [priceStock] - See `calculateAssetValue()`.
   * @param {Function} [priceBuildings] - See `calculateAssetValue()`.
   * @returns {number} Net worth.
   * @example
   * company.calculateTotalValue(universe, {}, game.getStockPricer(), createBuildingPricer(game));
   */
  calculateTotalValue(universe, shipValues = {}, priceStock = NO_STOCK_PRICE, priceBuildings = NO_BUILDING_PRICE) {
    return this.calculateAssetValue(universe, shipValues, priceStock, priceBuildings) - this.getOutstandingDebt();
  }

  /**
   * What the bank lends against: every asset but cash, which borrowing would otherwise inflate (D-141).
   * @param {Universe} universe - The universe object to get stellar object values
   * @param {Object} shipValues - Object mapping ship types/IDs to values
   * @param {Function} [priceStock] - See `calculateAssetValue()`.
   * @param {Function} [priceBuildings] - See `calculateAssetValue()`.
   * @returns {number} Collateral value.
   * @example
   * company.calculateCollateral(universe, {}, game.getStockPricer(), createBuildingPricer(game));
   */
  calculateCollateral(universe, shipValues = {}, priceStock = NO_STOCK_PRICE, priceBuildings = NO_BUILDING_PRICE) {
    return this.calculateAssetValue(universe, shipValues, priceStock, priceBuildings) - this.getTotalCashReserves();
  }

  /**
   * Everything the company owns, before debt: worlds, their finished buildings, ships, stock and cash.
   * @param {Universe} universe - The universe object to get stellar object values
   * @param {Object} shipValues - Object mapping ship types/IDs to values
   * @param {Function} [priceStock] - `(worldId, goodName) => credits` per unit of stock held at a world
   *   (M2.2: the world's market price; `createStockPricer()` in src/economy/companyStock.js). Stock counts
   *   as 0 without it.
   * @param {Function} [priceBuildings] - `(world) => credits` for a world's finished buildings (M1.9: what they cost
   *   to build at base prices; `createBuildingPricer()` in src/companyValue.js). They count as 0 without it.
   * @returns {number} Total value of all assets
   * @example
   * company.calculateAssetValue(universe, {}, game.getStockPricer(), createBuildingPricer(game));
   */
  calculateAssetValue(universe, shipValues = {}, priceStock = NO_STOCK_PRICE, priceBuildings = NO_BUILDING_PRICE) {
    let totalValue = 0;

    // Add value of stellar objects
    this.stellarObjects.forEach(objId => {
      const stellarObject = universe.stellarObjects.find(obj => obj.id === objId);
      if (stellarObject) {
        totalValue += (stellarObject.value || 0) + (priceBuildings(stellarObject) || 0);
      }
    });

    // Add value of ships
    this.ships.forEach(shipId => {
      // Ship values can be looked up by ID or type
      const shipValue = shipValues[shipId] || 0;
      totalValue += shipValue;
    });

    // Add value of goods held at each world
    this.getStockWorldIds().forEach((worldId) => {
      Object.entries(this.getStockAt(worldId)).forEach(([goodName, quantity]) => {
        totalValue += (priceStock(worldId, goodName) || 0) * quantity;
      });
    });

    totalValue += this.getTotalCashReserves();

    return totalValue;
  }

  /**
   * Gets a summary of all corporation assets
   * @returns {Object} Summary object with asset counts and lists
   */
  getAssetSummary() {
    return {
      name: this.name,
      description: this.description,
      isPlayerOwned: this.isPlayerOwned,
      stellarObjectCount: this.stellarObjects.length,
      stellarObjects: [...this.stellarObjects],
      shipCount: this.ships.length,
      ships: [...this.ships],
      stock: Object.fromEntries(this.getStockWorldIds().map(worldId => [worldId, this.getStockAt(worldId)])),
      cashReserves: this.cashReserves,
      totalCashReserves: this.getTotalCashReserves(),
      dividendRate: this.dividendRate,
      sharesIssued: this.sharesIssued,
      outstandingDebt: this.getOutstandingDebt()
    };
  }

  /**
   * Serialize the corporation for a save file.
   * @returns {Object} Plain, JSON-safe corporation data.
   * @example
   * const data = corporation.toJSON();
   */
  toJSON() {
    return toPlainData(this);
  }

  /**
   * Rebuild a corporation from saved data, restoring every saved field. Saves from before M1.9 hold a list of loans,
   * which become the credit line's debt.
   * @param {Object} data - Data from `toJSON()`.
   * @returns {Corporation} Restored corporation.
   * @example
   * const corporation = Corporation.fromJSON(saveData.corporations[0]);
   */
  static fromJSON(data) {
    const corporation = restoreFields(new Corporation(data.name, data.description, data.isPlayerOwned), data,
      { exclude: ['loans', 'nextLoanId', 'ledger'] });
    corporation.ledger = CompanyLedger.fromJSON(data.ledger);
    if (Array.isArray(data.loans)) {
      corporation.debt += data.loans.reduce((sum, loan) => sum + (loan.remainingBalance || 0), 0);
    }
    return corporation;
  }
}

module.exports = {
  INDEPENDENT_OWNER,
  Corporation
};
