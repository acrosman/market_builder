const modalManager = require('./modalManager');
const gameHelpers = require('./gameHelpers');
const {
  setupModalDom,
  createModalTestContext,
  createMessageResolver,
  createAppFileFetch
} = require('./testFixtures');

describe('buyWorldModal (M3.1)', () => {
  const offer = {
    success: true, worldId: 7, worldName: 'Harvest', className: 'Farm World', companyName: 'Test Corp',
    slots: { used: 0, limit: 36 }, population: 36000000000, wallet: 52000, hasMarket: true,
    price: 48200, companyPays: 30000, investorPays: 1000, borrows: 17200, short: 0, cashAfter: 0, debtAfter: 32200, creditAfter: 11500,
    rating: 'A', weeklyInterest: 725, administration: { before: 335, after: 1152 }, buildingsNeeded: 5, graceWeeks: 8, affordable: true, reason: null, reserveWarning: { reserve: 1000, cashAfter: 0 }
  };
  const bought = { success: true, worldName: 'Harvest', companyName: 'Test Corp', price: 48200, borrows: 17200 };
  let mockApi;
  let mockContext;
  let messages;
  let answers;

  const text = (id) => document.getElementById(id).textContent;
  const isHidden = (id) => document.getElementById(id).classList.contains('hidden');
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));
  const purchases = () => mockApi.invoke.mock.calls.filter(([channel]) => channel === 'buy-world');

  /**
   * Click Buy and let the answer arrive.
   * @returns {Promise<void>}
   */
  async function buy() {
    document.getElementById('buy-world-btn').click();
    await flush();
    await flush();
  }

  beforeEach(() => {
    setupModalDom();
    ({ mockApi, mockContext } = createModalTestContext());
    messages = createMessageResolver();
    mockContext.resolveMessageText.mockImplementation(messages.resolve);
    answers = { 'get-world-offer': offer, 'buy-world': bought };
    mockApi.invoke.mockImplementation(async (channel) => {
      if (answers[channel] instanceof Error) throw answers[channel];
      return answers[channel];
    });
    window.gameHelpers = gameHelpers;
    global.fetch = createAppFileFetch();
    modalManager.init(mockContext);
  });

  afterEach(() => {
    jest.clearAllMocks();
    document.body.innerHTML = '';
    delete window.gameHelpers;
  });

  test('shows the world, who pays what, the loan and the cash left, before anything is paid', async () => {
    await modalManager.openBuyWorldModal();
    expect(text('buy-world-heading')).toBe('Buy Harvest for 48,200 cr?');
    expect(text('buy-world-details')).toBe('Farm World, 36,000,000,000 people with 52,000 cr to spend. Room for 36 buildings, 0 built.');
    expect(text('buy-world-company-pays')).toBe('Test Corp pays 30,000 cr.');
    expect(text('buy-world-player-pays')).toBe('You add 1,000 cr of your own credits.');
    expect(text('buy-world-borrows')).toContain('borrows 17,200 cr');
    expect(text('buy-world-borrows')).toContain('owe 32,200 cr in all, rated A, and pay about 725 cr');
    expect(text('buy-world-cash-after')).toBe('Test Corp will have 0 cr left to build with, and could borrow another 11,500 cr.');
    expect(text('buy-world-reserve')).toContain('1,000 cr');
    expect(text('buy-world-administration')).toBe('Administration of its worlds will cost Test Corp about 1,152 cr a week, now 335 cr.');
    expect(text('buy-world-needs')).toBe('It needs 5 buildings running within 8 weeks, or it loses value.');
    expect(isHidden('buy-world-no-market')).toBe(true);
    expect(isHidden('buy-world-message')).toBe(true);
    expect(purchases()).toEqual([]);
    expect(messages.missingKeys).toEqual([]);
  });

  test('a cash purchase says nothing of loans, and an empty world without a market says so', async () => {
    answers['get-world-offer'] = { ...offer, population: 0, wallet: 0, hasMarket: false, slots: { used: 0, limit: 0 },
      price: 1000, companyPays: 1000, investorPays: 0, borrows: 0, reserveWarning: null, buildingsNeeded: 0,
      administration: { before: 0, after: 0 } };
    await modalManager.openBuyWorldModal();
    expect(text('buy-world-details')).toContain('nobody lives here');
    for (const id of ['buy-world-player-pays', 'buy-world-borrows', 'buy-world-reserve', 'buy-world-administration', 'buy-world-needs', 'buy-world-seller']) {
      expect(isHidden(id)).toBe(true);
    }
    expect(isHidden('buy-world-no-market')).toBe(false);
    expect(messages.missingKeys).toEqual([]);

    answers['buy-world'] = { ...bought, price: 1000, borrows: 0 };
    await buy();
    expect(mockContext.addMessage).toHaveBeenLastCalledWith('message:acquisition.success', expect.objectContaining({ price: '1,000' }));
  });

  test('Buy sends the terms shown, reports the purchase and redraws', async () => {
    await modalManager.openBuyWorldModal();
    await buy();
    expect(purchases()).toEqual([['buy-world', { worldId: 7, agreedPrice: 48200, agreedLoan: 17200 }]]);
    expect(mockContext.addMessage).toHaveBeenCalledWith('message:acquisition.success_loan',
      { companyName: 'Test Corp', worldName: 'Harvest', price: '48,200', loan: '17,200' });
    expect(mockContext.updateLocationDisplay).toHaveBeenCalled();
    expect(mockContext.updateShipStatus).toHaveBeenCalled();
    expect(document.getElementById('game-modal').classList.contains('visible')).toBe(false);
  });

  test('changed terms are shown for another look', async () => {
    answers['buy-world'] = { success: false, changed: true, reason: 'The price has changed.', offer: { ...offer, price: 50000 } };
    await modalManager.openBuyWorldModal();
    await buy();
    expect(text('buy-world-heading')).toContain('50,000');
    expect(text('buy-world-message')).toBe('The price has changed.');
    expect(mockContext.updateLocationDisplay).not.toHaveBeenCalled();
  });

  test('a world out of reach can\'t be bought, and Cancel closes the window', async () => {
    answers['get-world-offer'] = { ...offer, affordable: false, reason: 'Test Corp is 900 cr short.' };
    await modalManager.openBuyWorldModal();
    expect(text('buy-world-message')).toBe('Test Corp is 900 cr short.');
    expect(document.getElementById('buy-world-btn').disabled).toBe(true);
    expect(isHidden('buy-world-company-pays')).toBe(true);
    document.getElementById('buy-world-cancel-btn').click();
    expect(document.getElementById('game-modal').classList.contains('visible')).toBe(false);
    expect(purchases()).toEqual([]);
  });

  test('refusals and failures are reported and can be tried again', async () => {
    answers['buy-world'] = { success: false, reason: 'No.' };
    await modalManager.openBuyWorldModal();
    await buy();
    expect(text('buy-world-message')).toBe('No.');
    expect(document.getElementById('buy-world-btn').disabled).toBe(false);
    answers['buy-world'] = new Error('ipc down');
    await buy();
    expect(text('buy-world-message')).toBe('Unable to buy this world right now.');

    answers['get-world-offer'] = { success: false, reason: 'Not here.' };
    await modalManager.openBuyWorldModal();
    expect(mockContext.addMessage).toHaveBeenLastCalledWith('message:acquisition.failed', { reason: 'Not here.' });
  });

  test('a redraw that fails after buying is logged, not thrown', async () => {
    mockContext.updateLocationDisplay.mockRejectedValueOnce(new Error('no display'));
    await modalManager.openBuyWorldModal();
    await buy();
    expect(mockContext.addMessage).toHaveBeenLastCalledWith('message:acquisition.success_loan', expect.anything());
  });
});
