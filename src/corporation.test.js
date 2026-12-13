const { Corporation, INDEPENDENT_OWNER } = require('./corporation');
const { REASONS } = require('./economy/money');
const { Reserve } = require('./economy/reserve');
const { isMoneyHolder } = require('./economy/balance');
const { giveCredits } = require('./testFixtures');
const { Universe } = require('./universe');

describe('Corporation', () => {
  let corporation;

  beforeEach(() => {
    corporation = new Corporation('Test Corp', 'A test corporation', true);
  });

  describe('constructor', () => {
    test('should create a corporation with name and description', () => {
      expect(corporation.name).toBe('Test Corp');
      expect(corporation.description).toBe('A test corporation');
      expect(corporation.isPlayerOwned).toBe(true);
    });

    test('should initialize empty asset arrays', () => {
      expect(corporation.stellarObjects).toEqual([]);
      expect(corporation.ships).toEqual([]);
      expect(corporation.stock).toEqual({});
      expect(corporation.cashReserves).toBe(0);
      expect(corporation.dividendRate).toBe(0);
      expect(corporation.sharesIssued).toBe(0);
      expect(corporation.loans).toEqual([]);
    });

    test('should default isPlayerOwned to false', () => {
      const npcCorp = new Corporation('NPC Corp', 'An NPC corporation');
      expect(npcCorp.isPlayerOwned).toBe(false);
    });
  });

  describe('home world', () => {
    test('starts with none, and holds a stellar object id', () => {
      expect(corporation.getHomeWorldId()).toBeNull();
      corporation.setHomeWorldId(4);
      expect(corporation.getHomeWorldId()).toBe(4);
      corporation.setHomeWorldId(null);
      expect(corporation.getHomeWorldId()).toBeNull();
    });

    test('refuses anything but a non-negative integer or null', () => {
      expect(() => corporation.setHomeWorldId(-1)).toThrow(TypeError);
      expect(() => corporation.setHomeWorldId('4')).toThrow(TypeError);
      expect(() => corporation.setHomeWorldId(undefined)).toThrow(TypeError);
    });

    test('round-trips through toJSON and fromJSON', () => {
      corporation.setHomeWorldId(7);
      const restored = Corporation.fromJSON(JSON.parse(JSON.stringify(corporation)));
      expect(restored.getHomeWorldId()).toBe(7);
    });
  });

  describe('checkName', () => {
    test('accepts a new name, trimmed', () => {
      expect(Corporation.checkName('  Acme Hauling ', ['Rival Co']))
        .toEqual({ valid: true, name: 'Acme Hauling', reason: null });
    });

    test('refuses an empty or non-text name', () => {
      expect(Corporation.checkName('   ')).toEqual({ valid: false, name: '', reason: 'empty' });
      expect(Corporation.checkName(undefined).reason).toBe('empty');
      expect(Corporation.checkName(42).reason).toBe('empty');
    });

    test(`refuses "${INDEPENDENT_OWNER}" in any case, since unowned worlds carry that name`, () => {
      expect(Corporation.checkName('Independent').reason).toBe('reserved');
      expect(Corporation.checkName(' INDEPENDENT ')).toEqual({ valid: false, name: 'INDEPENDENT', reason: 'reserved' });
    });

    test("refuses another company's name in any case, since worlds are owned by name", () => {
      expect(Corporation.checkName('rival co', ['Rival Co'])).toEqual({ valid: false, name: 'rival co', reason: 'taken' });
      expect(Corporation.checkName('Rival', ['Rival Co']).valid).toBe(true);
    });
  });

  describe('stellar object management', () => {
    test('should add stellar objects', () => {
      corporation.addStellarObject(1);
      corporation.addStellarObject(2);
      expect(corporation.stellarObjects).toEqual([1, 2]);
    });

    test('should not add duplicate stellar objects', () => {
      corporation.addStellarObject(1);
      corporation.addStellarObject(1);
      expect(corporation.stellarObjects).toEqual([1]);
    });

    test('should remove stellar objects', () => {
      corporation.addStellarObject(1);
      corporation.addStellarObject(2);
      corporation.removeStellarObject(1);
      expect(corporation.stellarObjects).toEqual([2]);
    });

    test('should handle removing non-existent stellar objects', () => {
      corporation.addStellarObject(1);
      corporation.removeStellarObject(999);
      expect(corporation.stellarObjects).toEqual([1]);
    });
  });

  describe('ship management', () => {
    test('should add ships', () => {
      corporation.addShip(10);
      corporation.addShip(20);
      expect(corporation.ships).toEqual([10, 20]);
    });

    test('should not add duplicate ships', () => {
      corporation.addShip(10);
      corporation.addShip(10);
      expect(corporation.ships).toEqual([10]);
    });

    test('should remove ships', () => {
      corporation.addShip(10);
      corporation.addShip(20);
      corporation.removeShip(10);
      expect(corporation.ships).toEqual([20]);
    });

    test('should handle removing non-existent ships', () => {
      corporation.addShip(10);
      corporation.removeShip(999);
      expect(corporation.ships).toEqual([10]);
    });
  });

  describe('stock at a world (M2.2)', () => {
    test('adds and accumulates stock per world and good', () => {
      expect(corporation.addStock(3, 'wheat', 100)).toBe(true);
      corporation.addStock(3, 'wheat', 50);
      corporation.addStock(4, 'wheat', 7);
      expect(corporation.getStock(3, 'wheat')).toBe(150);
      expect(corporation.getStock(4, 'wheat')).toBe(7);
      expect(corporation.getStock(5, 'wheat')).toBe(0);
    });

    test('refuses quantities that are not positive whole numbers', () => {
      expect(corporation.addStock(3, 'wheat', 0)).toBe(false);
      expect(corporation.addStock(3, 'wheat', 1.5)).toBe(false);
      expect(corporation.addStock(3, 'wheat', -2)).toBe(false);
      corporation.addStock(3, 'wheat', 5);
      expect(corporation.removeStock(3, 'wheat', 0.5)).toBe(false);
      expect(corporation.getStock(3, 'wheat')).toBe(5);
    });

    test('removes stock and drops the entry at zero', () => {
      corporation.addStock(3, 'wheat', 100);
      expect(corporation.removeStock(3, 'wheat', 30)).toBe(true);
      expect(corporation.getStock(3, 'wheat')).toBe(70);
      corporation.removeStock(3, 'wheat', 70);
      expect(corporation.getStockAt(3)).toEqual({});
    });

    test('refuses to remove more than it holds, changing nothing', () => {
      corporation.addStock(3, 'wheat', 50);
      expect(corporation.removeStock(3, 'wheat', 51)).toBe(false);
      expect(corporation.removeStock(3, 'cotton', 1)).toBe(false);
      expect(corporation.getStock(3, 'wheat')).toBe(50);
    });

    test('totals all goods at a world and returns copies', () => {
      corporation.addStock(3, 'wheat', 40);
      corporation.addStock(3, 'cotton', 10);
      expect(corporation.getStockTotal(3)).toBe(50);
      expect(corporation.getStockTotal(9)).toBe(0);
      const copy = corporation.getStockAt(3);
      copy.wheat = 999;
      expect(corporation.getStock(3, 'wheat')).toBe(40);
      expect(corporation.getStockWorldIds()).toEqual([3]);
    });

    test('hold settings are per world and good (D-95)', () => {
      expect(corporation.isHeld(3, 'wheat')).toBe(false);
      corporation.setHeld(3, 'wheat', true);
      expect(corporation.isHeld(3, 'wheat')).toBe(true);
      expect(corporation.isHeld(4, 'wheat')).toBe(false);
      expect(corporation.getHeldGoods(3)).toEqual(['wheat']);
      corporation.setHeld(3, 'wheat', false);
      expect(corporation.isHeld(3, 'wheat')).toBe(false);
      expect(corporation.getHeldGoods(3)).toEqual([]);
    });

    test('stock and holds survive a save round trip', () => {
      corporation.addStock(3, 'wheat', 12);
      corporation.setHeld(3, 'wheat', true);
      const restored = Corporation.fromJSON(JSON.parse(JSON.stringify(corporation.toJSON())));
      expect(restored.getStock(3, 'wheat')).toBe(12);
      expect(restored.isHeld(3, 'wheat')).toBe(true);
    });
  });

  describe('cash reserve management', () => {
    test('is a money holder whose cash only Money changes', () => {
      expect(isMoneyHolder(corporation)).toBe(true);
      expect(corporation.addCashReserve).toBeUndefined();
      expect(corporation.spendCashReserve).toBeUndefined();
      giveCredits(corporation, 1000);
      expect(corporation.getBalance()).toBe(1000);
      expect(corporation.getTotalCashReserves()).toBe(1000);
    });

    test('can be overdrawn, but only by transfers that allow it', () => {
      const bank = new Reserve('bank');
      const money = giveCredits(corporation, 100);
      expect(corporation.canOverdraw()).toBe(true);
      expect(money.transfer(corporation, bank, 300, REASONS.LOAN_REPAYMENT).success).toBe(false);
      expect(money.transfer(corporation, bank, 300, REASONS.LOAN_REPAYMENT, { allowOverdraft: true }).success).toBe(true);
      expect(corporation.getBalance()).toBe(-200);
    });

    test('keeps a negative balance through toJSON and fromJSON (signed cash)', () => {
      const overdrawn = new Corporation('Overdrawn Co', '', true, -250);
      expect(overdrawn.cashReserves).toBe(-250);
      expect(Corporation.fromJSON(JSON.parse(JSON.stringify(overdrawn))).getBalance()).toBe(-250);
    });

    describe('company management operations', () => {
      test('sets dividend rate and issues shares', () => {
        expect(corporation.setDividendRate(12.5)).toBe(true);
        expect(corporation.dividendRate).toBe(12.5);
        expect(corporation.issueShares(1000)).toBe(true);
        expect(corporation.sharesIssued).toBe(1000);
      });

      test('rejects invalid dividend and share values', () => {
        expect(corporation.setDividendRate(-1)).toBe(false);
        expect(corporation.setDividendRate(150)).toBe(false);
        expect(corporation.issueShares(0)).toBe(false);
        expect(corporation.issueShares(1.5)).toBe(false);
      });

      test('records loans and payments without moving cash (Money does that)', () => {
        const loan = corporation.recordLoan(5000);

        expect(loan).toBeTruthy();
        expect(corporation.getBalance()).toBe(0);
        expect(corporation.loans).toHaveLength(1);
        expect(corporation.findLoan(loan.id)).toBe(loan);
        expect(corporation.getOutstandingDebt()).toBe(5000);
        expect(corporation.setLoanRepaymentRate(loan.id, 1.25)).toBe(true);
        expect(corporation.loans[0].repaymentRate).toBe(1.25);
        expect(corporation.applyLoanPayment(loan.id, 750)).toBe(true);
        expect(corporation.loans[0].remainingBalance).toBe(4250);
        expect(corporation.getBalance()).toBe(0);
      });

      test('refuses loans and payments that are not positive whole credits, or for unknown loans', () => {
        expect(corporation.recordLoan(0)).toBeNull();
        expect(corporation.recordLoan(12.5)).toBeNull();
        const loan = corporation.recordLoan(100);
        expect(corporation.applyLoanPayment(loan.id, -5)).toBe(false);
        expect(corporation.applyLoanPayment(99, 5)).toBe(false);
        expect(corporation.findLoan(99)).toBeNull();
        expect(corporation.applyLoanPayment(loan.id, 100)).toBe(true);
        expect(corporation.loans).toEqual([]);
      });
    });

    test('should normalize legacy object-based reserves to a numeric total', () => {
      const legacyCorp = new Corporation('Legacy Corp', 'Legacy reserves', false, {
        trade: 400,
        buildings: 600,
        stocks: 250
      });
      expect(legacyCorp.cashReserves).toBe(1250);
    });
  });

  describe('calculateTotalValue', () => {
    let universe;
    let stellarObject1;
    let stellarObject2;

    beforeEach(() => {
      universe = new Universe();
      stellarObject1 = { id: 1, value: 10000 };
      stellarObject2 = { id: 2, value: 15000 };
      universe.stellarObjects = [stellarObject1, stellarObject2];
    });

    test('should calculate value from stellar objects', () => {
      corporation.addStellarObject(1);
      corporation.addStellarObject(2);
      const value = corporation.calculateTotalValue(universe);
      expect(value).toBe(25000);
    });

    test('should calculate value from ships', () => {
      corporation.addShip(10);
      corporation.addShip(20);
      const shipValues = { 10: 5000, 20: 7000 };
      const value = corporation.calculateTotalValue(universe, shipValues);
      expect(value).toBe(12000);
    });

    test('values stock held at each world with the pricer', () => {
      corporation.addStock(1, 'wheat', 100);
      corporation.addStock(2, 'wheat', 50);
      const priceStock = (worldId, goodName) => (goodName === 'wheat' ? worldId * 10 : 0);
      const value = corporation.calculateTotalValue(universe, {}, priceStock);
      expect(value).toBe(2000); // (100 * 10) + (50 * 20)
    });

    test('stock counts as nothing without a pricer', () => {
      corporation.addStock(1, 'wheat', 100);
      expect(corporation.calculateTotalValue(universe)).toBe(0);
    });

    test('should calculate combined value from all assets', () => {
      corporation.addStellarObject(1);
      corporation.addShip(10);
      corporation.addStock(1, 'wheat', 100);
      giveCredits(corporation, 500);

      const shipValues = { 10: 5000 };
      const value = corporation.calculateTotalValue(universe, shipValues, () => 10);

      expect(value).toBe(16500); // 10000 + 5000 + 1000 + 500
    });

    test('should handle missing values gracefully', () => {
      corporation.addStellarObject(999); // Non-existent object
      corporation.addShip(999); // Ship without price
      corporation.addStock(1, 'unpricedGood', 100);

      const value = corporation.calculateTotalValue(universe, {}, () => undefined);
      expect(value).toBe(0);
    });
  });

  describe('getAssetSummary', () => {
    test('should return complete asset summary', () => {
      corporation.addStellarObject(1);
      corporation.addStellarObject(2);
      corporation.addShip(10);
      corporation.addStock(1, 'wheat', 100);
      corporation.addStock(1, 'metalOre', 50);

      const summary = corporation.getAssetSummary();

      expect(summary.name).toBe('Test Corp');
      expect(summary.description).toBe('A test corporation');
      expect(summary.isPlayerOwned).toBe(true);
      expect(summary.stellarObjectCount).toBe(2);
      expect(summary.stellarObjects).toEqual([1, 2]);
      expect(summary.shipCount).toBe(1);
      expect(summary.ships).toEqual([10]);
      expect(summary.stock).toEqual({ 1: { wheat: 100, metalOre: 50 } });
    });

    test('should return summary for empty corporation', () => {
      const summary = corporation.getAssetSummary();

      expect(summary.stellarObjectCount).toBe(0);
      expect(summary.shipCount).toBe(0);
      expect(summary.stock).toEqual({});
    });
  });

  describe('getCompanyManagementState', () => {
    test('should return management snapshot with derived financial fields', () => {
      const universe = new Universe();
      universe.systems = [{ id: 2, name: 'Alpha System' }];
      universe.stellarObjects = [
        { id: 1, name: 'Farm World', className: 'Planet', location: 2, value: 25000 }
      ];

      corporation.addStellarObject(1);
      corporation.addShip('Freighter');
      giveCredits(corporation, 5000);
      corporation.setDividendRate(4.5);
      corporation.issueShares(100);
      giveCredits(corporation, 1000); // the loan's principal, as the bank would pay it
      corporation.recordLoan(1000);

      const state = corporation.getCompanyManagementState(universe);
      expect(state.name).toBe('Test Corp');
      expect(state.description).toBe('A test corporation');
      expect(state.value).toBeGreaterThan(0);
      expect(state.totalCashReserves).toBe(6000);
      expect(state.dividendRate).toBe(4.5);
      expect(state.sharesIssued).toBe(100);
      expect(state.outstandingDebt).toBe(1000);
      expect(state.ownedStellarObjects).toEqual([
        { id: 1, name: 'Farm World', className: 'Planet', location: 2, locationName: 'Alpha System', value: 25000 }
      ]);
      expect(state.ships).toEqual(['Freighter']);
      expect(state.loans).toHaveLength(1);

      state.loans[0].remainingBalance = 0;
      expect(corporation.loans[0].remainingBalance).toBe(1000);
    });
  });
});
