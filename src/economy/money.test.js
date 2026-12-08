const fs = require('fs');
const path = require('path');
const { Money, REASONS } = require('./money');
const { Reserve } = require('./reserve');
const { isMoneyHolder } = require('./balance');
const { Corporation } = require('../corporation');
const { Trader } = require('../trader');

/**
 * A fresh Money with a player-like trader, a company and a reserve, each holding what it was endowed.
 * @param {Object} [balances={}] - Starting balances.
 * @returns {{money: Money, trader: Trader, company: Corporation, bank: Reserve}} The parts.
 * @example
 * const { money, trader } = setup({ trader: 100 });
 */
function setup({ trader: traderCredits = 0, company: companyCash = 0, bank: bankReserves = 0 } = {}) {
  const money = new Money();
  const trader = new Trader('captain', 1, 'Shuttle', 0);
  const company = new Corporation('Acme', '', true);
  const bank = new Reserve('bank');
  if (traderCredits) money.endow(trader, traderCredits, REASONS.OPENING_BALANCE);
  if (companyCash) money.endow(company, companyCash, REASONS.OPENING_BALANCE);
  if (bankReserves) money.endow(bank, bankReserves, REASONS.OPENING_BALANCE);
  return { money, trader, company, bank };
}

describe('Money', () => {
  describe('endow', () => {
    test('creates credits in a holder and counts them as endowed', () => {
      const { money, bank } = setup();
      money.endow(bank, 500, REASONS.OPENING_BALANCE);
      expect(bank.getBalance()).toBe(500);
      expect(money.getTotalEndowed()).toBe(500);
      expect(money.endowedByReason).toEqual({ opening_balance: 500 });
    });

    test('can be called at any time, so the money supply can grow (D-38)', () => {
      const { money, bank } = setup({ bank: 100 });
      money.endow(bank, 50, REASONS.OPENING_BALANCE);
      expect(money.getTotalEndowed()).toBe(150);
      expect(money.audit({ bank: [bank] }).balanced).toBe(true);
    });

    test.each([
      [0], [-5], [2.5], [Number.NaN], ['10']
    ])('refuses %p as an amount', (amount) => {
      const { money, bank } = setup();
      expect(() => money.endow(bank, amount, REASONS.OPENING_BALANCE)).toThrow(TypeError);
      expect(money.getTotalEndowed()).toBe(0);
    });

    test('refuses an unknown reason or a value that is not a money holder', () => {
      const { money, bank } = setup();
      expect(() => money.endow(bank, 5, 'gift')).toThrow(TypeError);
      expect(() => money.endow({ credits: 5 }, 5, REASONS.OPENING_BALANCE)).toThrow(TypeError);
    });
  });

  describe('recordOpeningBalance', () => {
    test("counts a holder's existing balance as endowed without changing it", () => {
      const money = new Money();
      const trader = new Trader('captain', 1, 'Shuttle', 1000);
      money.recordOpeningBalance(trader);
      money.recordOpeningBalance(new Trader('empty', 1, 'Shuttle', 0));
      expect(trader.getBalance()).toBe(1000);
      expect(money.getTotalEndowed()).toBe(1000);
    });

    test('refuses a balance that is not whole credits', () => {
      expect(() => new Money().recordOpeningBalance(new Trader('odd', 1, 'Shuttle', 10.5))).toThrow(TypeError);
    });
  });

  describe('transfer', () => {
    test('moves credits from payer to receiver and tallies the reason', () => {
      const { money, trader, company } = setup({ trader: 300 });
      expect(money.transfer(trader, company, 120, REASONS.OWNER_INVESTMENT)).toEqual({ success: true });
      expect(trader.getBalance()).toBe(180);
      expect(company.getBalance()).toBe(120);
      expect(money.transferredByReason).toEqual({ owner_investment: 120 });
    });

    test('refuses, changing nothing, when the payer cannot cover it', () => {
      const { money, trader, company } = setup({ trader: 100 });
      expect(money.transfer(trader, company, 101, REASONS.OWNER_INVESTMENT))
        .toEqual({ success: false, reason: 'insufficient_funds', available: 100 });
      expect(trader.getBalance()).toBe(100);
      expect(company.getBalance()).toBe(0);
      expect(money.transferredByReason).toEqual({});
    });

    test('lets only companies be overdrawn, and only when the transfer allows it', () => {
      const { money, trader, company, bank } = setup({ trader: 10, company: 10 });
      expect(money.transfer(company, bank, 50, REASONS.LOAN_REPAYMENT).success).toBe(false);
      expect(money.transfer(company, bank, 50, REASONS.LOAN_REPAYMENT, { allowOverdraft: true }).success).toBe(true);
      expect(company.getBalance()).toBe(-40);
      expect(money.transfer(trader, bank, 50, REASONS.LOAN_REPAYMENT, { allowOverdraft: true }).success).toBe(false);
      expect(trader.getBalance()).toBe(10);
    });

    test('an overdrawn company cannot pay for anything it chooses', () => {
      const { money, company, bank } = setup();
      money.transfer(company, bank, 5, REASONS.LOAN_REPAYMENT, { allowOverdraft: true });
      expect(money.canPay(company, 1)).toBe(false);
      expect(money.transfer(company, bank, 1, REASONS.LOAN_REPAYMENT).success).toBe(false);
    });

    test('refuses invalid amounts, reasons, holders and paying yourself', () => {
      const { money, trader, company } = setup({ trader: 100 });
      expect(() => money.transfer(trader, company, 1.5, REASONS.TRADE_SALE)).toThrow(TypeError);
      expect(() => money.transfer(trader, company, 0, REASONS.TRADE_SALE)).toThrow(TypeError);
      expect(() => money.transfer(trader, company, 5, 'bribe')).toThrow(TypeError);
      expect(() => money.transfer(trader, {}, 5, REASONS.TRADE_SALE)).toThrow(TypeError);
      expect(() => money.transfer(trader, trader, 5, REASONS.TRADE_SALE)).toThrow(TypeError);
      expect(trader.getBalance()).toBe(100);
    });
  });

  describe('audit', () => {
    test('balances when every credit is accounted for, with a sum per group', () => {
      const { money, trader, company, bank } = setup({ trader: 100, bank: 1000 });
      money.transfer(bank, company, 400, REASONS.LOAN_DRAWN);
      money.transfer(trader, company, 30, REASONS.OWNER_INVESTMENT);

      expect(money.audit({ traders: [trader], companies: [company], bank: [bank] })).toEqual({
        balanced: true,
        totalEndowed: 1100,
        totalBalances: 1100,
        difference: 0,
        byGroup: { traders: 70, companies: 430, bank: 600 }
      });
    });

    test('finds credits created outside Money', () => {
      const { money, trader } = setup({ trader: 100 });
      trader.credits += 25; // what an old addCredits() call did
      expect(money.audit({ traders: [trader] })).toEqual(expect.objectContaining({ balanced: false, difference: 25 }));
    });

    test('finds a holder left out of the groups', () => {
      const { money, trader, company } = setup({ trader: 100, company: 50 });
      expect(money.audit({ traders: [trader] }).difference).toBe(-50);
      expect(money.audit({ traders: [trader], companies: [company] }).balanced).toBe(true);
    });
  });

  describe('saving', () => {
    test('round-trips its totals through toJSON and fromJSON', () => {
      const { money, trader, company } = setup({ trader: 100 });
      money.transfer(trader, company, 40, REASONS.OWNER_INVESTMENT);

      const restored = Money.fromJSON(JSON.parse(JSON.stringify(money)));

      expect(restored).toBeInstanceOf(Money);
      expect(restored.getTotalEndowed()).toBe(100);
      expect(restored.transferredByReason).toEqual({ owner_investment: 40 });
      expect(restored.audit({ all: [trader, company] }).balanced).toBe(true);
    });

    test('a reserve round-trips too', () => {
      const { bank } = setup({ bank: 777 });
      const restored = Reserve.fromJSON(JSON.parse(JSON.stringify(bank)));
      expect(restored).toBeInstanceOf(Reserve);
      expect(restored.name).toBe('bank');
      expect(restored.getBalance()).toBe(777);
      expect(isMoneyHolder(restored)).toBe(true);
    });
  });
});

describe('only money.js changes balances', () => {
  /**
   * Every non-test JavaScript file under src/.
   * @param {string} dir - Directory to scan.
   * @returns {string[]} File paths.
   * @example
   * sourceFiles(path.join(__dirname, '..'));
   */
  function sourceFiles(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(full);
      return entry.name.endsWith('.js') && !entry.name.endsWith('.test.js') && entry.name !== 'testFixtures.js'
        ? [full]
        : [];
    });
  }

  const srcDir = path.join(__dirname, '..');
  const files = sourceFiles(srcDir).map(file => ({
    name: path.relative(srcDir, file).split(path.sep).join('/'),
    text: fs.readFileSync(file, 'utf8')
  }));

  test('no other module calls the balance setter', () => {
    const callers = files.filter(({ text }) => /\w\[SET_BALANCE\]\(/.test(text)).map(({ name }) => name);
    expect(callers).toEqual(['economy/money.js']);
  });

  test.each([
    ['credits', 'trader.js'],
    ['cashReserves', 'corporation.js'],
    ['wallet', 'stellarObject.js'],
    ['balance', 'economy/reserve.js']
  ])('only its holder class assigns .%s', (field, owner) => {
    const pattern = new RegExp(`\\.${field}\\s*[-+]?=[^=]`);
    const writers = files.filter(({ text }) => pattern.test(text)).map(({ name }) => name);
    expect(writers.filter(name => name !== owner)).toEqual([]);
  });
});
