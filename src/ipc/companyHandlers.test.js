const { registerCompanyHandlers, describeNameRefusal } = require('./companyHandlers');
const { Game } = require('../game');
const { Corporation } = require('../corporation');
const { describeCredit } = require('../bank');
const { createBuildingPricer } = require('../companyValue');
const { getNews, recordNews } = require('../news');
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
    getMessageText: (key, vars, fallback) =>
      getLocalizedGameMessage('data/default/en-us', key, vars, fallback)
  });
  return { game, company: game.getPlayer().corporation, handlers };
}

describe('company state and profile', () => {
  /**
   * Set up a game with a rival company beside the player's.
   * @returns {Object} `setup()`'s result, with the company's home world as `home`.
   */
  function setupWithRival() {
    const context = setup();
    context.game.addCorporation(new Corporation('Rival Co', '', false));
    return { ...context, home: context.game.findStellarObject(context.company.getHomeWorldId()) };
  }

  test('get-player-companies lists only the player\'s, each with its credit line and factory reserve', () => {
    const { game, company, handlers } = setupWithRival();
    const companies = handlers['get-player-companies']();
    expect(companies).toHaveLength(1);
    expect(companies[0]).toEqual(expect.objectContaining({
      name: company.name, credit: describeCredit(game, company), factoryCashReserve: 1000
    }));
    expect(handlers['get-company-management-state']({}, { companyName: company.name })).toEqual(companies[0]);
    expect(handlers['get-company-management-state']({}, { companyName: 'Rival Co' })).toBeNull();
  });

  test('get-company-dashboard answers for the player\'s company only', () => {
    const { company, handlers } = setupWithRival();
    expect(handlers['get-company-dashboard']({}, { companyName: company.name }))
      .toEqual(expect.objectContaining({ success: true, cash: company.getBalance(), worlds: [expect.any(Object)] }));
    expect(handlers['get-company-dashboard']({}, { companyName: 'Rival Co' })).toEqual({ success: false });
  });

  test('update-company-profile renames the company and its worlds, and trims the description', () => {
    const { company, handlers, home } = setupWithRival();
    const result = handlers['update-company-profile']({}, {
      currentName: company.name, name: ' Renamed Corp ', description: '  New desc  '
    });
    expect(result).toEqual({ success: true, company: expect.objectContaining({ name: 'Renamed Corp', description: 'New desc' }) });
    expect(home.owner).toBe('Renamed Corp');
    expect(company.name).toBe('Renamed Corp');
  });

  test('update-company-profile gives the company its new name in the news too (M4.2)', () => {
    const { game, company, handlers } = setupWithRival();
    recordNews(game, { type: 'bought', companyName: company.name, isPlayer: true, worldId: 1 });
    recordNews(game, { type: 'bought', companyName: 'Rival Co', worldId: 2 });
    handlers['update-company-profile']({}, { currentName: company.name, name: 'Renamed Corp' });
    expect(getNews(game).map(({ companyName }) => companyName)).toEqual(['Renamed Corp', 'Rival Co']);
  });

  test.each([
    ['Independent', 'reserved', 'A company can\'t be called Independent. Worlds no company owns are listed as Independent.'],
    [' rival co ', 'taken', 'Another company is already called rival co.']
  ])('a rename to %p is refused as %s and changes nothing', (name, reason, message) => {
    const { company, handlers, home } = setupWithRival();
    const before = { name: company.name, description: company.description };
    expect(handlers['update-company-profile']({}, { currentName: company.name, name, description: 'New' }))
      .toEqual({ success: false, reason, message });
    expect({ name: company.name, description: company.description }).toEqual(before);
    expect(home.owner).toBe(before.name);
  });

  test('a rename can change only the case of the company\'s own name; a blank one leaves the name', () => {
    const { company, handlers, home } = setupWithRival();
    const upper = company.name.toUpperCase();
    expect(handlers['update-company-profile']({}, { currentName: company.name, name: upper }).success).toBe(true);
    expect([company.name, home.owner]).toEqual([upper, upper]);
    expect(handlers['update-company-profile']({}, { currentName: upper, name: '  ' }).success).toBe(true);
    expect(company.name).toBe(upper);
  });

  test('a refusal still names the company when its message is missing', () => {
    const fallbackOnly = (key, vars, fallback) => fallback;
    expect(describeNameRefusal({ name: 'Independent', reason: 'reserved' }, fallbackOnly)).toContain('Independent');
    expect(describeNameRefusal({ name: 'Rival Co', reason: 'taken' }, fallbackOnly)).toContain('Rival Co');
  });

  test('the dividend and share channels still work while the window hides them (D-149)', () => {
    const { company, handlers } = setup();
    const issued = company.getCompanyManagementState().sharesIssued;
    expect(handlers['update-company-dividend-rate']({}, { companyName: company.name, dividendRate: '4' }))
      .toEqual({ success: true, company: expect.objectContaining({ dividendRate: 4 }) });
    expect(handlers['issue-company-shares']({}, { companyName: company.name, shares: '100' }))
      .toEqual({ success: true, company: expect.objectContaining({ sharesIssued: issued + 100 }) });
  });
});

describe('get-company-worlds (D-138)', () => {
  test('lists the company\'s worlds with their distance from the ship', () => {
    const { game, company, handlers } = setup();
    const home = game.findStellarObject(company.getHomeWorldId());
    const list = () => handlers['get-company-worlds']({}, { companyName: company.name }).worlds;
    const { cost } = game.getUniverse().findShortestPath(game.getPlayer().location, home.location);
    expect(cost).toBeGreaterThan(0);
    expect(createBuildingPricer(game)(home)).toBeGreaterThan(0);
    expect(list()).toEqual([{
      id: home.id, name: home.name, className: home.className, isHome: true,
      value: home.value + createBuildingPricer(game)(home),
      systemName: game.getUniverse().systems.find(system => system.id === home.location).name,
      slots: home.getBuildingSlots(), distanceTicks: cost
    }]);

    game.getPlayer().moveTo(home.location);
    expect(list()[0].distanceTicks).toBe(0);
    jest.spyOn(game.getUniverse(), 'findShortestPath').mockReturnValue(null);
    expect(list()[0].distanceTicks).toBeNull();
  });

  test('gives nothing for a company the player doesn\'t run', () => {
    expect(setup().handlers['get-company-worlds']({}, { companyName: 'Nobody' })).toEqual({ worlds: [] });
  });
});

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

  test('borrow-from-bank lends out of the bank on the credit line', () => {
    const { game, company, handlers } = setup();
    const bank = game.getBank().getBalance();

    const result = handlers['borrow-from-bank']({}, { companyName: company.name, amount: '5000' });

    expect(result).toEqual(expect.objectContaining({
      success: true,
      message: `${company.name} borrowed 5000 cr from the bank.`,
      company: expect.objectContaining({ outstandingDebt: 5000 })
    }));
    expect(game.getBank().getBalance()).toBe(bank - 5000);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('borrow-from-bank is refused past the limit, saying how much is left', () => {
    const { game, company, handlers } = setup();
    const { available } = describeCredit(game, company);
    const result = handlers['borrow-from-bank']({}, { companyName: company.name, amount: String(available + 1) });
    expect(result).toEqual(expect.objectContaining({
      success: false,
      reason: 'credit_limit',
      message: `The bank will lend ${company.name} at most ${available} cr more.`
    }));
    expect(company.getOutstandingDebt()).toBe(0);
  });

  test('repay-bank repays the bank, and says what was really paid', () => {
    const { game, company, handlers } = setup();
    const pay = (fields) => handlers['repay-bank']({}, { companyName: company.name, ...fields });
    handlers['borrow-from-bank']({}, { companyName: company.name, amount: '5000' });

    expect(pay({ amount: '1000' }))
      .toEqual(expect.objectContaining({ success: true, message: `${company.name} repaid 1000 cr to the bank.` }));
    expect(company.getOutstandingDebt()).toBe(4000);
    expect(pay({ amount: '9000' }))
      .toEqual(expect.objectContaining({ success: true, message: `${company.name} repaid 4000 cr to the bank.` }));
    expect(pay({ amount: '10' }))
      .toEqual(expect.objectContaining({ success: false, reason: 'no_debt', message: `${company.name} owes the bank nothing.` }));
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('repay-bank with payOff pays exactly what is owed', () => {
    const { game, company, handlers } = setup();
    handlers['borrow-from-bank']({}, { companyName: company.name, amount: '5000' });
    handlers['repay-bank']({}, { companyName: company.name, amount: '1200' });
    const cash = company.getBalance();

    const result = handlers['repay-bank']({}, { companyName: company.name, payOff: true, amount: '1' });

    expect(result).toEqual(expect.objectContaining({ success: true, message: `${company.name} repaid 3800 cr to the bank.` }));
    expect(company.getBalance()).toBe(cash - 3800);
    expect(company.getOutstandingDebt()).toBe(0);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('set-company-cash-reserve stores what factories keep back, moves no money, and says so (D-110)', () => {
    const { game, company, handlers } = setup();
    const cash = company.getBalance();

    const result = handlers['set-company-cash-reserve']({}, { companyName: company.name, amount: '2500' });

    expect(result).toEqual(expect.objectContaining({
      success: true,
      message: `${company.name}'s factories will keep 2500 cr back when buying inputs.`
    }));
    expect(company.getFactoryCashReserve(1000)).toBe(2500);
    expect(company.getBalance()).toBe(cash);
    expect(handlers['set-company-cash-reserve']({}, { companyName: company.name, amount: '0' }).success).toBe(true);
    expect(company.getFactoryCashReserve(1000)).toBe(0);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test.each([['abc'], ['-5'], ['2.5'], ['']])('set-company-cash-reserve refuses %p', (amount) => {
    const { company, handlers } = setup();
    const result = handlers['set-company-cash-reserve']({}, { companyName: company.name, amount });
    expect(result).toEqual(expect.objectContaining({ success: false, reason: 'invalid_reserve',
      message: 'Enter a whole number of credits, 0 or more.' }));
    expect(company.getFactoryCashReserve(1000)).toBe(1000);
  });

  test('every handler refuses an unknown company or no game', () => {
    const { handlers } = setup();
    expect(handlers['transfer-to-company']({}, { companyName: 'Nobody', amount: '1' })).toEqual({ success: false });
    expect(handlers['borrow-from-bank']({}, { companyName: 'Nobody', amount: '1' })).toEqual({ success: false });
    expect(handlers['repay-bank']({}, { companyName: 'Nobody', amount: '1' })).toEqual({ success: false });

    const noGame = {};
    registerCompanyHandlers({
      ipcMain: { handle: (channel, handler) => { noGame[channel] = handler; } },
      getCurrentGame: () => null,
      getMessageText: () => ''
    });
    expect(noGame['transfer-to-company']({}, { companyName: 'Ghost', amount: '1' })).toEqual({ success: false });
  });
});
