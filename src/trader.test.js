const { Money, REASONS } = require('./economy/money');
const { isMoneyHolder } = require('./economy/balance');
const { Trader } = require('./trader');

describe('Trader', () => {
  describe('constructor', () => {
    it('should create a trader with default values', () => {
      const trader = new Trader('test-1', 1, 'Shuttle');
      expect(trader.id).toBe('test-1');
      expect(trader.location).toBe(1);
      expect(trader.ship).toBe('Shuttle');
      expect(trader.credits).toBe(1000);
      expect(trader.cargo).toEqual({});
    });

    it('should create a trader with custom credits', () => {
      const trader = new Trader('test-1', 1, 'Shuttle', 5000);
      expect(trader.credits).toBe(5000);
    });
  });

  describe('moveTo', () => {
    it('should update location', () => {
      const trader = new Trader('test-1', 1, 'Shuttle');
      trader.moveTo(3);
      expect(trader.location).toBe(3);
    });
  });

  describe('credits management', () => {
    let trader;

    beforeEach(() => {
      trader = new Trader('test-1', 1, 'Shuttle', 1000);
    });

    describe('canAfford', () => {
      it('should return true when trader has enough credits', () => {
        expect(trader.canAfford(500)).toBe(true);
        expect(trader.canAfford(1000)).toBe(true);
      });

      it('should return false when trader does not have enough credits', () => {
        expect(trader.canAfford(1001)).toBe(false);
        expect(trader.canAfford(2000)).toBe(false);
      });
    });

    describe('balance protocol', () => {
      it('reads its credits as its balance', () => {
        expect(trader.getBalance()).toBe(1000);
      });

      it('has no public way to change its credits; money moves through Money', () => {
        expect(trader.addCredits).toBeUndefined();
        expect(trader.removeCredits).toBeUndefined();
        expect(isMoneyHolder(trader)).toBe(true);
      });

      it('receives and pays credits through money transfers', () => {
        const other = new Trader('test-2', 1, 'Shuttle', 0);
        const money = new Money();
        money.recordOpeningBalance(trader);

        expect(money.transfer(trader, other, 400, REASONS.TRADE_PURCHASE).success).toBe(true);
        expect(trader.getBalance()).toBe(600);
        expect(other.getBalance()).toBe(400);
        expect(money.transfer(trader, other, 601, REASONS.TRADE_PURCHASE).success).toBe(false);
        expect(money.audit({ traders: [trader, other] }).balanced).toBe(true);
      });
    });
  });

  describe('cargo management', () => {
    let trader;

    beforeEach(() => {
      trader = new Trader('test-1', 1, 'Shuttle', 1000);
    });

    describe('addCargo', () => {
      it('should add new cargo item', () => {
        trader.addCargo('Iron', 10);
        expect(trader.cargo.Iron).toBe(10);
      });

      it('should increase existing cargo quantity', () => {
        trader.addCargo('Iron', 10);
        trader.addCargo('Iron', 5);
        expect(trader.cargo.Iron).toBe(15);
      });

      it('should add multiple different goods', () => {
        trader.addCargo('Iron', 10);
        trader.addCargo('Gold', 5);
        expect(trader.cargo.Iron).toBe(10);
        expect(trader.cargo.Gold).toBe(5);
      });
    });

    describe('removeCargo', () => {
      beforeEach(() => {
        trader.cargo = { Iron: 10, Gold: 5 };
      });

      it('should remove cargo when sufficient quantity exists', () => {
        const result = trader.removeCargo('Iron', 5);
        expect(result).toBe(true);
        expect(trader.cargo.Iron).toBe(5);
      });

      it('should delete cargo entry when quantity reaches zero', () => {
        const result = trader.removeCargo('Gold', 5);
        expect(result).toBe(true);
        expect(trader.cargo.Gold).toBeUndefined();
      });

      it('should return false when insufficient quantity', () => {
        const result = trader.removeCargo('Iron', 15);
        expect(result).toBe(false);
        expect(trader.cargo.Iron).toBe(10);
      });

      it('should return false when good does not exist', () => {
        const result = trader.removeCargo('Platinum', 1);
        expect(result).toBe(false);
      });
    });

    describe('getCargoQuantity', () => {
      it('should return quantity for existing good', () => {
        trader.cargo = { Iron: 10 };
        expect(trader.getCargoQuantity('Iron')).toBe(10);
      });

      it('should return 0 for non-existent good', () => {
        expect(trader.getCargoQuantity('Platinum')).toBe(0);
      });
    });
  });

  describe('company cargo (M2.2, D-96)', () => {
    let trader;

    beforeEach(() => {
      trader = new Trader('test-1', 1, 'Shuttle', 1000);
    });

    it('starts empty and is kept apart from the trader\'s own cargo', () => {
      expect(trader.companyCargo).toEqual({});
      trader.addCompanyCargo('wheat', 10);
      trader.addCompanyCargo('wheat', 5);
      expect(trader.getCompanyCargoQuantity('wheat')).toBe(15);
      expect(trader.getCargoQuantity('wheat')).toBe(0);
    });

    it('removes company cargo and drops the entry at zero', () => {
      trader.addCompanyCargo('wheat', 10);
      expect(trader.removeCompanyCargo('wheat', 4)).toBe(true);
      expect(trader.getCompanyCargoQuantity('wheat')).toBe(6);
      expect(trader.removeCompanyCargo('wheat', 6)).toBe(true);
      expect(trader.companyCargo).toEqual({});
    });

    it('refuses to remove more than the hold has', () => {
      trader.addCompanyCargo('wheat', 3);
      expect(trader.removeCompanyCargo('wheat', 4)).toBe(false);
      expect(trader.removeCompanyCargo('cotton', 1)).toBe(false);
      expect(trader.getCompanyCargoQuantity('wheat')).toBe(3);
    });
  });
});
