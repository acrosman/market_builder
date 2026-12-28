const { toPlainData, restoreFields } = require('./serialization');
const { SET_BALANCE } = require('./economy/balance');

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
    this.loans = [];
    this.nextLoanId = 1;
    this.homeWorldId = null; // Stellar object id of the company's home world, set by the starting package
    // Cash factories keep back from buying inputs (M2.3, D-110); null means the tuning default
    this.factoryCashReserve = null;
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
   * Get the total outstanding debt across all loans.
   * @returns {number} Total remaining loan balance.
   */
  getOutstandingDebt() {
    return this.loans.reduce((sum, loan) => sum + (loan.remainingBalance || 0), 0);
  }

  /**
   * Get the credit rating from total outstanding debt.
   * @returns {string} Credit rating label.
   */
  getCreditRating() {
    const debt = this.getOutstandingDebt();
    if (debt <= 0) {
      return 'AAA';
    }
    if (debt <= 50000) {
      return 'AA';
    }
    if (debt <= 150000) {
      return 'A';
    }
    if (debt <= 300000) {
      return 'BBB';
    }
    return 'BB';
  }

  /**
   * Get the current interest rate based on debt-driven credit rating.
   * @returns {number} Interest rate as a percentage.
   */
  getInterestRate() {
    const rating = this.getCreditRating();
    const interestRateByRating = {
      AAA: 4.0,
      AA: 5.0,
      A: 6.0,
      BBB: 8.0,
      BB: 10.0
    };
    return interestRateByRating[rating] || 10.0;
  }

  /**
   * Record a new loan. The principal itself moves from the bank through `money.transfer()`; see
   * `takeCompanyLoan()` in `src/economy/companyFinance.js`, the only caller.
   * Interest rate is fixed at loan origination using the corporation's
   * current credit profile at the time the loan is created.
   * @param {number} amount - Principal, positive whole credits.
   * @returns {Object|null} Created loan object, or null when invalid.
   * @example
   * const loan = company.recordLoan(5000);
   */
  recordLoan(amount) {
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return null;
    }

    const interestRate = this.getInterestRate();
    const loan = {
      id: this.nextLoanId,
      principal: amount,
      remainingBalance: amount,
      interestRate,
      repaymentRate: 0
    };
    this.nextLoanId += 1;
    this.loans.push(loan);
    return loan;
  }

  /**
   * Find an outstanding loan.
   * @param {number} loanId - Loan identifier.
   * @returns {Object|null} The loan, or null.
   * @example
   * const loan = company.findLoan(1);
   */
  findLoan(loanId) {
    return this.loans.find(entry => entry.id === loanId) || null;
  }

  /**
   * Apply a payment to an outstanding loan. The cash itself moves to the bank through `money.transfer()`;
   * see `repayCompanyLoan()` in `src/economy/companyFinance.js`, the only caller.
   * TODO(M1.7): cap an overpayment at what is owed (salvaged fix); today the whole amount is applied.
   * @param {number} loanId - Loan identifier.
   * @param {number} amount - Positive whole credits paid.
   * @returns {boolean} True when applied, false for an unknown loan or invalid amount.
   * @example
   * company.applyLoanPayment(1, 500);
   */
  applyLoanPayment(loanId, amount) {
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return false;
    }

    const loan = this.findLoan(loanId);
    if (!loan) {
      return false;
    }

    loan.remainingBalance = Math.max(0, loan.remainingBalance - amount);

    if (loan.remainingBalance === 0) {
      this.loans = this.loans.filter(entry => entry.id !== loanId);
    }

    return true;
  }

  /**
   * Set the recurring repayment rate for an outstanding loan.
   * @param {number} loanId - Loan identifier.
   * @param {number} repaymentRate - Repayment rate percentage.
   * @returns {boolean} True when updated, false otherwise.
   */
  setLoanRepaymentRate(loanId, repaymentRate) {
    if (typeof repaymentRate !== 'number' || !Number.isFinite(repaymentRate) || repaymentRate < 0) {
      return false;
    }

    const loan = this.loans.find(entry => entry.id === loanId);
    if (!loan) {
      return false;
    }

    loan.repaymentRate = repaymentRate;
    return true;
  }

  /**
   * Build a renderer-friendly company management snapshot.
   * @param {Universe} universe - The universe used for valuation calculations.
   * @param {Object} [shipValues={}] - Optional ship valuation map.
   * @param {Function} [priceStock] - `(worldId, goodName) => credits` per unit of stock held at a world;
   *   `createStockPricer()` in src/economy/companyStock.js. Stock counts as 0 without it.
   * @param {number} [heldInEscrow=0] - Credits its remote orders hold until they land (M1.8, `escrowTotal()`).
   * @returns {Object} Company management state.
   * @example
   * corporation.getCompanyManagementState(universe, {}, createStockPricer(universe, goodsData, internals));
   */
  getCompanyManagementState(universe, shipValues = {}, priceStock = NO_STOCK_PRICE, heldInEscrow = 0) {
    let value = 0;
    let ownedStellarObjects = [];
    if (universe && Array.isArray(universe.stellarObjects)) {
      value = this.calculateTotalValue(universe, shipValues, priceStock, heldInEscrow);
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
      creditRating: this.getCreditRating(),
      interestRate: this.getInterestRate(),
      outstandingDebt: this.getOutstandingDebt(),
      ownedStellarObjects,
      ships: Array.isArray(this.ships) ? [...this.ships] : [],
      loans: Array.isArray(this.loans) ? this.loans.map(loan => ({ ...loan })) : []
    };
  }

  /**
   * Calculates the total value of all corporation assets
   * @param {Universe} universe - The universe object to get stellar object values
   * @param {Object} shipValues - Object mapping ship types/IDs to values
   * @param {Function} [priceStock] - `(worldId, goodName) => credits` per unit of stock held at a world
   *   (M2.2: the world's market price; `createStockPricer()` in src/economy/companyStock.js). Stock counts
   *   as 0 without it.
   * @param {number} [heldInEscrow=0] - Credits its remote orders hold until they land (M1.8, `escrowTotal()`).
   * @returns {number} Total value of all assets
   * @example
   * company.calculateTotalValue(universe, {}, createStockPricer(universe, goodsData, internals));
   */
  calculateTotalValue(universe, shipValues = {}, priceStock = NO_STOCK_PRICE, heldInEscrow = 0) {
    let totalValue = 0;

    // Add value of stellar objects
    this.stellarObjects.forEach(objId => {
      const stellarObject = universe.stellarObjects.find(obj => obj.id === objId);
      if (stellarObject && stellarObject.value) {
        totalValue += stellarObject.value;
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

    totalValue += this.getTotalCashReserves() + heldInEscrow;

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
      loans: this.loans.map(loan => ({ ...loan })),
      creditRating: this.getCreditRating(),
      interestRate: this.getInterestRate()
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
   * Rebuild a corporation from saved data, restoring every saved field.
   * @param {Object} data - Data from `toJSON()`.
   * @returns {Corporation} Restored corporation.
   * @example
   * const corporation = Corporation.fromJSON(saveData.corporations[0]);
   */
  static fromJSON(data) {
    return restoreFields(new Corporation(data.name, data.description, data.isPlayerOwned), data);
  }
}

module.exports = {
  INDEPENDENT_OWNER,
  Corporation
};
