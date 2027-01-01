const modalManager = require('./modalManager');
const gameHelpers = require('./gameHelpers');
const { setupModalDom, createModalTestContext, createMessageResolver, createAppFileFetch } = require('./testFixtures');

describe('the sale window in buyWorldModal (M4.1c)', () => {
  const offer = {
    success: true, worldId: 7, worldName: 'Harvest', companyName: 'Test Corp', walletPercent: 50, worth: 67000, price: 26000, toBank: 0,
    debtAfter: 0, limitAfter: 30000, newHome: null, administration: { before: 1340, after: 335 }, stock: 1200, buildings: 3
  };
  const sold = { success: true, worldName: 'Harvest', companyName: 'Test Corp', price: 26000, toBank: 0, newHome: null };
  let mockApi;
  let mockContext;
  let messages;
  let answers;

  const text = id => document.getElementById(id).textContent;
  const isHidden = id => document.getElementById(id).classList.contains('hidden');
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));

  /**
   * Click Sell and let the answer arrive.
   * @returns {Promise<void>}
   */
  async function sell() {
    document.getElementById('sell-world-btn').click();
    await flush();
    await flush();
  }

  beforeEach(() => {
    setupModalDom();
    ({ mockApi, mockContext } = createModalTestContext());
    messages = createMessageResolver();
    mockContext.resolveMessageText.mockImplementation(messages.resolve);
    answers = { 'get-world-sale-offer': offer, 'sell-world': sold };
    mockApi.invoke.mockImplementation(async (channel) => {
      if (answers[channel] instanceof Error) throw answers[channel];
      return answers[channel];
    });
    window.gameHelpers = gameHelpers;
    global.fetch = createAppFileFetch();
    modalManager.init(mockContext);
  });

  afterEach(() => {
    expect(messages.missingKeys).toEqual([]);
    jest.clearAllMocks();
    document.body.innerHTML = '';
    delete window.gameHelpers;
  });

  test('shows the price, what is lost and the administration saved, and sells on those terms', async () => {
    await modalManager.openSellWorldModal();
    expect(text('sell-world-heading')).toBe('Sell Harvest for 26,000 cr?');
    expect(text('sell-world-terms')).toBe('It is worth 67,000 cr. The people who live here will pay up to 50% of the money they have.');
    expect(text('sell-world-lost')).toBe('Test Corp gives up its buildings there (3) and its stored goods (1,200 units).');
    expect(text('sell-world-administration')).toBe('Administration drops from 1,340 cr to 335 cr a week.');
    for (const id of ['sell-world-to-bank', 'sell-world-over-limit', 'sell-world-new-home', 'sell-world-message']) expect(isHidden(id)).toBe(true);
    expect(text('sell-world-btn')).toBe('Sell');
    expect(mockApi.invoke).not.toHaveBeenCalledWith('sell-world', expect.anything());

    await sell();
    expect(mockApi.invoke).toHaveBeenCalledWith('sell-world', { worldId: 7, agreedPrice: 26000 });
    expect(mockContext.addMessage).toHaveBeenLastCalledWith('message:world_sale.success', expect.objectContaining({ price: '26,000' }));
    expect(mockContext.updateLocationDisplay).toHaveBeenCalled();
    expect(document.getElementById('game-modal').classList.contains('visible')).toBe(false);
  });

  test('says when the bank is paid first, the new limit is passed, or the home world moves', async () => {
    answers['get-world-sale-offer'] = { ...offer, toBank: 9000, debtAfter: 31000, newHome: 'Haven' };
    answers['sell-world'] = { ...sold, toBank: 9000, newHome: 'Haven' };
    await modalManager.openSellWorldModal();
    expect(text('sell-world-to-bank')).toContain('9,000 cr goes straight to the bank');
    expect(text('sell-world-over-limit')).toContain('owe 31,000 cr, over its new credit limit of 30,000 cr');
    expect(text('sell-world-new-home')).toBe('Haven becomes the home world.');
    await sell();
    expect(mockContext.addMessage.mock.calls.slice(-2)).toEqual([
      ['message:world_sale.success_bank', expect.objectContaining({ toBank: '9,000' })],
      ['message:world_sale.home_moved', { companyName: 'Test Corp', newHome: 'Haven' }]
    ]);
    expect(await messages.resolve('world_sale.home_moved', { companyName: 'Test Corp', newHome: 'Haven' }))
      .toBe("Test Corp's home world is now Haven.");
  });

  test('a world nobody can pay for is abandoned', async () => {
    answers['get-world-sale-offer'] = { ...offer, price: 0, buildings: 0, stock: 0, administration: { before: 0, after: 0 } };
    answers['sell-world'] = { ...sold, price: 0 };
    await modalManager.openSellWorldModal();
    expect(text('sell-world-heading')).toBe('Abandon Harvest?');
    expect(text('sell-world-btn')).toBe('Abandon');
    expect([isHidden('sell-world-lost'), isHidden('sell-world-administration')]).toEqual([true, true]);
    await sell();
    expect(mockContext.addMessage).toHaveBeenLastCalledWith('message:world_sale.success_abandoned', expect.objectContaining({ worldName: 'Harvest' }));
  });

  test('a lower price is shown for another look, and Cancel sells nothing', async () => {
    answers['sell-world'] = { success: false, changed: true, reason: 'The price has changed.', offer: { ...offer, price: 20000 } };
    await modalManager.openSellWorldModal();
    await sell();
    expect(text('sell-world-heading')).toContain('20,000');
    expect(text('sell-world-message')).toBe('The price has changed.');
    document.getElementById('sell-world-cancel-btn').click();
    expect(document.getElementById('game-modal').classList.contains('visible')).toBe(false);
    expect(mockContext.updateLocationDisplay).not.toHaveBeenCalled();
  });

  test('refusals and failures are reported and can be tried again', async () => {
    answers['sell-world'] = new Error('ipc down');
    await modalManager.openSellWorldModal();
    await sell();
    expect(text('sell-world-message')).toBe('Unable to sell this world right now.');
    expect(document.getElementById('sell-world-btn').disabled).toBe(false);
    answers['get-world-sale-offer'] = { success: false, reason: 'Not here.' };
    await modalManager.openSellWorldModal();
    expect(mockContext.addMessage).toHaveBeenLastCalledWith('message:world_sale.failed', { reason: 'Not here.' });
  });
});
