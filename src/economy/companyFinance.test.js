const { Money, REASONS } = require('./money');
const { Reserve } = require('./reserve');
const {
  createConstructionPayment,
  transferToCompany,
  takeCompanyLoan,
  repayCompanyLoan
} = require('./companyFinance');
const { Corporation } = require('../corporation');
const { Trader } = require('../trader');

/**
 * A player, a company, the bank and the galaxy, funded through one Money.
 * @param {Object} [balances={}] - Starting balances.
 * @returns {{money: Money, player: Trader, company: Corporation, bank: Reserve, galaxy: Reserve, all: Object[]}}
 * @example
 * const { money, player } = setup({ player: 1000 });
 */
function setup({ player: playerCredits = 0, company: companyCash = 0, bank: bankReserves = 0 } = {}) {
  const money = new Money();
  const player = new Trader('captain', 1, 'Shuttle', 0);
  const company = new Corporation('Acme', '', true);
  const bank = new Reserve('bank');
  const galaxy = new Reserve('galaxy');
  if (playerCredits) money.endow(player, playerCredits, REASONS.OPENING_BALANCE);
  if (companyCash) money.endow(company, companyCash, REASONS.OPENING_BALANCE);
  if (bankReserves) money.endow(bank, bankReserves, REASONS.OPENING_BALANCE);
  return { money, player, company, bank, galaxy, all: [player, company, bank, galaxy] };
}

describe('transferToCompany', () => {
  test("moves the player's credits into the company as an owner investment", () => {
    const { money, player, company, all } = setup({ player: 1000 });
    expect(transferToCompany(money, player, company, 400)).toEqual({ success: true, vars: { amount: 400 } });
    expect(player.getBalance()).toBe(600);
    expect(company.getBalance()).toBe(400);
    expect(money.transferredByReason).toEqual({ owner_investment: 400 });
    expect(money.audit({ all }).balanced).toBe(true);
  });

  test.each([[0], [-10], [12.5], [Number.NaN]])('refuses %p as an amount', (amount) => {
    const { money, player, company } = setup({ player: 1000 });
    expect(transferToCompany(money, player, company, amount)).toEqual({ success: false, reason: 'invalid_amount', vars: {} });
    expect(player.getBalance()).toBe(1000);
  });

  test('refuses more than the player has', () => {
    const { money, player, company } = setup({ player: 100 });
    expect(transferToCompany(money, player, company, 101))
      .toEqual({ success: false, reason: 'insufficient_credits', vars: { available: 100 } });
    expect(company.getBalance()).toBe(0);
  });
});

describe('company loans', () => {
  test("a loan comes out of the bank's reserves and is recorded on the company", () => {
    const { money, company, bank, all } = setup({ bank: 10000 });
    const result = takeCompanyLoan(money, bank, company, 4000);

    expect(result.success).toBe(true);
    expect(result.loan).toEqual(expect.objectContaining({ principal: 4000, remainingBalance: 4000 }));
    expect(company.getBalance()).toBe(4000);
    expect(bank.getBalance()).toBe(6000);
    expect(money.audit({ all }).balanced).toBe(true);
  });

  test('total lending is capped by the bank reserves', () => {
    const { money, company, bank } = setup({ bank: 1000 });
    expect(takeCompanyLoan(money, bank, company, 1001))
      .toEqual({ success: false, reason: 'bank_reserves_short', vars: { available: 1000 } });
    expect(company.loans).toEqual([]);
    expect(takeCompanyLoan(money, bank, company, 2.5).reason).toBe('invalid_amount');
  });

  test("a repayment goes back to the bank out of the company's cash", () => {
    const { money, company, bank, all } = setup({ bank: 10000 });
    const { loan } = takeCompanyLoan(money, bank, company, 4000);

    expect(repayCompanyLoan(money, bank, company, loan.id, 1500)).toEqual({ success: true });
    expect(company.getBalance()).toBe(2500);
    expect(bank.getBalance()).toBe(7500);
    expect(company.findLoan(loan.id).remainingBalance).toBe(2500);
    expect(money.audit({ all }).balanced).toBe(true);
  });

  test('a repayment is refused for an unknown loan, a bad amount, or more cash than the company has', () => {
    const { money, company, bank } = setup({ bank: 10000 });
    const { loan } = takeCompanyLoan(money, bank, company, 100);

    expect(repayCompanyLoan(money, bank, company, 99, 10).reason).toBe('unknown_loan');
    expect(repayCompanyLoan(money, bank, company, loan.id, 0).reason).toBe('invalid_amount');
    expect(repayCompanyLoan(money, bank, company, loan.id, 101))
      .toEqual({ success: false, reason: 'insufficient_cash', vars: { available: 100 } });
    expect(company.findLoan(loan.id).remainingBalance).toBe(100);
  });
});

describe('createConstructionPayment', () => {
  test('the player pays the world and the galaxy directly when no company is involved', () => {
    const { money, player, galaxy } = setup({ player: 1000 });
    const world = new Reserve('stand-in world');
    const payment = createConstructionPayment({ money, company: null, player, galaxy });

    expect(payment.availableCredits).toBe(1000);
    expect(payment.pay({ world, toWorld: 600, toGalaxy: 300 })).toBe(true);
    expect(player.getBalance()).toBe(100);
    expect(world.getBalance()).toBe(600);
    expect(galaxy.getBalance()).toBe(300);
  });

  test("an overdrawn company's debt isn't counted as money to build with", () => {
    const { money, player, company, bank, galaxy } = setup({ player: 500 });
    money.transfer(company, bank, 200, REASONS.LOAN_REPAYMENT, { allowOverdraft: true });
    const payment = createConstructionPayment({ money, company, player, galaxy });

    expect(payment.availableCredits).toBe(500);
    expect(payment.pay({ world: new Reserve('w'), toWorld: 600 })).toBe(false);
    expect(player.getBalance()).toBe(500);
    expect(company.getBalance()).toBe(-200);
  });

  test('paying nothing succeeds and moves nothing, and messages fall back without a resolver', () => {
    const { money, player, company, galaxy } = setup();
    const payment = createConstructionPayment({ money, company, player, galaxy });
    expect(payment.pay({ world: new Reserve('w') })).toBe(true);
    expect(payment.getMessage('any.key', {}, 'fallback')).toBe('fallback');
    expect(money.transferredByReason).toEqual({});
  });
});
