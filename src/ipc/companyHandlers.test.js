const { registerCompanyHandlers } = require('./companyHandlers');
const { Game } = require('../game');
const { getLocalizedGameMessage } = require('../gameMessages');
const { createTestPlayerData, createTestSettings, createTestUniverse } = require('../testFixtures');

/**
 * Register the handlers against a real new game, with the real message file.
 * @returns {{game: Game, company: Object, handlers: Object<string, Function>}} The game, its player company
 *   and the registered handlers.
 * @example
 * const { handlers } = setup();
 */
function setup() {
  const game = new Game(createTestUniverse(), createTestSettings());
  game.initializeGame(createTestPlayerData());
  const handlers = {};
  registerCompanyHandlers({
    ipcMain: { handle: (channel, handler) => { handlers[channel] = handler; } },
    getCurrentGame: () => game,
    findPlayerControlledCorporation: name => game.getCorporations().find(corporation => corporation.name === name) || null,
    getCompanyManagementState: corporation => corporation.getCompanyManagementState(game.getUniverse()),
    getMessageText: (key, vars, fallback) =>
      getLocalizedGameMessage('data/default/en-us', key, vars, fallback)
  });
  return { game, company: game.getPlayer().corporation, handlers };
}

describe('company money handlers', () => {
  test('transfer-to-company moves the player\'s credits into the company and says so', () => {
    const { game, company, handlers } = setup();
    const cash = company.getBalance();

    const result = handlers['transfer-to-company']({}, { companyName: company.name, amount: '400' });

    expect(result).toEqual(expect.objectContaining({
      success: true,
      message: `You put 400 cr into ${company.name}.`,
      company: expect.objectContaining({ totalCashReserves: cash + 400 })
    }));
    expect(game.getPlayer().getBalance()).toBe(game.getSettings().starting_credits - 400);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test.each([
    ['abc', 'invalid_amount', 'Enter a whole number of credits greater than 0.'],
    ['2.5', 'invalid_amount', 'Enter a whole number of credits greater than 0.'],
    ['999999', 'insufficient_credits', 'You only have 1000 cr.']
  ])('transfer-to-company refuses %p (%s)', (amount, reason, message) => {
    const { game, company, handlers } = setup();
    const result = handlers['transfer-to-company']({}, { companyName: company.name, amount });
    expect(result).toEqual(expect.objectContaining({ success: false, reason, message }));
    expect(game.getPlayer().getBalance()).toBe(1000);
  });

  test('take-company-loan lends out of the bank and records the loan', () => {
    const { game, company, handlers } = setup();
    const bank = game.getBank().getBalance();

    const result = handlers['take-company-loan']({}, { companyName: company.name, amount: '5000' });

    expect(result).toEqual(expect.objectContaining({
      success: true,
      loan: expect.objectContaining({ principal: 5000 }),
      message: `${company.name} borrowed 5000 cr from the bank.`
    }));
    expect(game.getBank().getBalance()).toBe(bank - 5000);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('take-company-loan is refused when the bank cannot cover it', () => {
    const { game, company, handlers } = setup();
    const result = handlers['take-company-loan']({}, { companyName: company.name, amount: String(game.getBank().getBalance() + 1) });
    expect(result).toEqual(expect.objectContaining({
      success: false,
      reason: 'bank_reserves_short',
      message: `The bank can lend at most ${game.getBank().getBalance()} cr right now.`
    }));
    expect(company.loans).toEqual([]);
  });

  test('make-company-loan-payment repays the bank, and refuses unknown loans', () => {
    const { game, company, handlers } = setup();
    const { loan } = handlers['take-company-loan']({}, { companyName: company.name, amount: '5000' });

    const paid = handlers['make-company-loan-payment']({}, { companyName: company.name, loanId: String(loan.id), amount: '1000' });
    expect(paid).toEqual(expect.objectContaining({ success: true, message: `${company.name} repaid 1000 cr to the bank.` }));
    expect(company.findLoan(loan.id).remainingBalance).toBe(4000);

    const unknown = handlers['make-company-loan-payment']({}, { companyName: company.name, loanId: '99', amount: '10' });
    expect(unknown).toEqual(expect.objectContaining({ success: false, reason: 'unknown_loan', message: 'That loan was not found.' }));
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('make-company-loan-payment with payOff pays exactly what remains and closes the loan', () => {
    const { game, company, handlers } = setup();
    const { loan } = handlers['take-company-loan']({}, { companyName: company.name, amount: '5000' });
    handlers['make-company-loan-payment']({}, { companyName: company.name, loanId: String(loan.id), amount: '1200' });
    const cash = company.getBalance();

    const result = handlers['make-company-loan-payment']({}, { companyName: company.name, loanId: String(loan.id), payOff: true, amount: '999999' });

    expect(result).toEqual(expect.objectContaining({ success: true, message: `${company.name} repaid 3800 cr to the bank.` }));
    expect(company.getBalance()).toBe(cash - 3800);
    expect(company.loans).toEqual([]);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('paying off an unknown loan is refused', () => {
    const { company, handlers } = setup();
    expect(handlers['make-company-loan-payment']({}, { companyName: company.name, loanId: '9', payOff: true }))
      .toEqual(expect.objectContaining({ success: false, reason: 'unknown_loan' }));
  });

  test('set-company-loan-repayment-rate stores the rate, moves no money, and says so', () => {
    const { game, company, handlers } = setup();
    const { loan } = handlers['take-company-loan']({}, { companyName: company.name, amount: '5000' });
    const cash = company.getBalance();

    const result = handlers['set-company-loan-repayment-rate']({}, { companyName: company.name, loanId: String(loan.id), repaymentRate: '2.5' });

    expect(result).toEqual(expect.objectContaining({ success: true, message: `Loan #${loan.id} will repay 2.5% at a time.` }));
    expect(company.findLoan(loan.id).repaymentRate).toBe(2.5);
    expect(company.getBalance()).toBe(cash);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test.each([
    ['-1', 'invalid_rate', 'Enter a repayment rate of 0% or more.'],
    ['', 'invalid_rate', 'Enter a repayment rate of 0% or more.'],
    ['abc', 'invalid_rate', 'Enter a repayment rate of 0% or more.']
  ])('set-company-loan-repayment-rate refuses %p', (repaymentRate, reason, message) => {
    const { company, handlers } = setup();
    const { loan } = handlers['take-company-loan']({}, { companyName: company.name, amount: '5000' });
    expect(handlers['set-company-loan-repayment-rate']({}, { companyName: company.name, loanId: String(loan.id), repaymentRate }))
      .toEqual(expect.objectContaining({ success: false, reason, message }));
    expect(company.findLoan(loan.id).repaymentRate).toBe(0);
  });

  test('set-company-loan-repayment-rate refuses an unknown loan', () => {
    const { company, handlers } = setup();
    expect(handlers['set-company-loan-repayment-rate']({}, { companyName: company.name, loanId: '9', repaymentRate: '1' }))
      .toEqual(expect.objectContaining({ success: false, reason: 'unknown_loan', message: 'That loan was not found.' }));
  });

  test('every handler refuses an unknown company or no game', () => {
    const { handlers } = setup();
    expect(handlers['transfer-to-company']({}, { companyName: 'Nobody', amount: '1' })).toEqual({ success: false });
    expect(handlers['take-company-loan']({}, { companyName: 'Nobody', amount: '1' })).toEqual({ success: false });
    expect(handlers['make-company-loan-payment']({}, { companyName: 'Nobody', loanId: '1', amount: '1' })).toEqual({ success: false });
    expect(handlers['set-company-loan-repayment-rate']({}, { companyName: 'Nobody', loanId: '1', repaymentRate: '1' })).toEqual({ success: false });

    const noGame = {};
    registerCompanyHandlers({
      ipcMain: { handle: (channel, handler) => { noGame[channel] = handler; } },
      getCurrentGame: () => null,
      findPlayerControlledCorporation: () => ({ name: 'Ghost' }),
      getCompanyManagementState: () => null,
      getMessageText: () => ''
    });
    expect(noGame['transfer-to-company']({}, { companyName: 'Ghost', amount: '1' })).toEqual({ success: false });
  });
});
