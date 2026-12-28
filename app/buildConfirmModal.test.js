const modalManager = require('./modalManager');
const buildConfirmModal = require('./buildConfirmModal');
const gameHelpers = require('./gameHelpers');
const {
  setupModalDom,
  createModalTestContext,
  createMessageResolver,
  createAppFileFetch
} = require('./testFixtures');

describe('buildConfirmModal (M1.8, #70)', () => {
  const request = { worldId: 3, buildingType: 'Farm', product: 'cotton' };
  const quote = {
    success: true, worldId: 3, worldName: 'Harvest', buildingType: 'Farm', buildingLabel: 'Farm',
    product: 'cotton', productLabel: 'Cotton',
    goods: [
      { goodName: 'refinedMetal', label: 'Refined Metal', quantity: 5, localQuantity: 3, localTotal: 270, importedQuantity: 2, importTotal: 270, total: 540 },
      { goodName: 'lumber', label: 'Lumber', quantity: 5, localQuantity: 5, localTotal: 160, importedQuantity: 0, importTotal: 0, total: 160 }
    ],
    buildCredits: 500, total: 1200, buildTicks: 2, delayTicks: 17, arrival: { dayOfWeek: 2, week: 1 },
    companyName: 'Test Corp', companyPays: 1000, playerPays: 200, affordable: true, reason: null
  };
  let mockApi;
  let mockContext;
  let messages;
  let answers;

  const text = (id) => document.getElementById(id).textContent;
  const isHidden = (id) => document.getElementById(id).classList.contains('hidden');
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));
  const callsTo = (channel) => mockApi.invoke.mock.calls.filter(([name]) => name === channel);

  /**
   * Click Confirm and let the order settle.
   * @returns {Promise<void>}
   */
  async function confirm() {
    document.getElementById('build-confirm-btn').click();
    await flush();
    await flush();
  }

  beforeEach(() => {
    setupModalDom();
    ({ mockApi, mockContext } = createModalTestContext());
    messages = createMessageResolver();
    mockContext.resolveMessageText.mockImplementation(messages.resolve);
    answers = { 'get-build-quote': quote };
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

  test('shows local and imported costs, the total, who pays and when it arrives, before anything is bought', async () => {
    await buildConfirmModal.openBuildConfirmModal(request);

    expect(mockApi.invoke).toHaveBeenCalledWith('get-build-quote', request);
    expect(text('build-confirm-heading')).toBe('Build Farm (Cotton) at Harvest?');
    const rows = [...document.querySelectorAll('#build-confirm-goods tr')].map(row => [...row.cells].map(cell => cell.textContent));
    expect(rows).toEqual([
      ['5 Refined Metal', '3 for 270 cr', '2 for 270 cr', '540 cr'],
      ['5 Lumber', '5 for 160 cr', 'None', '160 cr']
    ]);
    expect(text('build-confirm-credits')).toBe('500 cr');
    expect(text('build-confirm-total')).toBe('1,200 cr');
    expect(text('build-confirm-company-pays')).toBe('Test Corp pays 1,000 cr.');
    expect(text('build-confirm-player-pays')).toContain('You add 200 cr of your own credits');
    expect(text('build-confirm-timing')).toContain('17 ticks to arrive (Day 2, Week 1)');
    expect(isHidden('build-confirm-message')).toBe(true);
    expect(callsTo('place-build-order')).toEqual([]);
    expect(messages.missingKeys).toEqual([]);
  });

  test('a build in this system, making nothing, paid by the company alone', async () => {
    answers['get-build-quote'] = { ...quote, productLabel: null, goods: [], delayTicks: 0, companyPays: 1200, playerPays: 0 };
    await buildConfirmModal.openBuildConfirmModal(request);
    expect(text('build-confirm-heading')).toBe('Build Farm at Harvest?');
    expect(text('build-confirm-timing')).toBe('Construction starts at once and takes 2 ticks.');
    expect(isHidden('build-confirm-player-pays')).toBe(true);
  });

  test('Confirm places the order at the total shown, once, and reports it', async () => {
    answers['place-build-order'] = { success: true, message: 'Order sent to Harvest.' };
    await buildConfirmModal.openBuildConfirmModal(request);
    document.getElementById('build-confirm-btn').click();
    await confirm();

    expect(callsTo('place-build-order')).toEqual([['place-build-order', { ...request, agreedTotal: 1200 }]]);
    expect(mockContext.addMessage).toHaveBeenCalledWith('Order sent to Harvest.');
    expect(mockContext.updateLocationDisplay).toHaveBeenCalled();
    expect(mockContext.updateShipStatus).toHaveBeenCalled();
    expect(document.getElementById('game-modal').classList.contains('visible')).toBe(false);
  });

  test('Cancel places nothing and goes back to the build menu', async () => {
    await buildConfirmModal.openBuildConfirmModal(request);
    document.getElementById('build-cancel-btn').click();
    await flush();
    expect(callsTo('place-build-order')).toEqual([]);
    expect(callsTo('get-build-menu')).toEqual([['get-build-menu', { worldId: 3 }]]);
  });

  test('a price rise shows the new price, and Confirm then agrees to that one', async () => {
    answers['place-build-order'] = { success: false, priceRisen: true, reason: 'The price rose.', quote: { ...quote, total: 1300 } };
    await buildConfirmModal.openBuildConfirmModal(request);
    await confirm();

    expect(text('build-confirm-total')).toBe('1,300 cr');
    expect(text('build-confirm-message')).toBe('The price rose.');
    expect(mockContext.updateLocationDisplay).not.toHaveBeenCalled();

    answers['place-build-order'] = { success: true, message: 'Sent.' };
    await confirm();
    expect(callsTo('place-build-order').at(-1)[1].agreedTotal).toBe(1300);
  });

  test('a build that can\'t be afforded says so and can\'t be confirmed', async () => {
    answers['get-build-quote'] = { ...quote, affordable: false, reason: 'Not enough credits.' };
    await buildConfirmModal.openBuildConfirmModal(request);
    expect(text('build-confirm-message')).toBe('Not enough credits.');
    expect(document.getElementById('build-confirm-btn').disabled).toBe(true);
    expect(isHidden('build-confirm-company-pays')).toBe(true);
  });

  test('a refused or failed order stays in the window and can be tried again', async () => {
    answers['place-build-order'] = { success: false, reason: 'No room.' };
    await buildConfirmModal.openBuildConfirmModal(request);
    await confirm();
    expect(text('build-confirm-message')).toBe('No room.');
    expect(mockContext.addMessage).toHaveBeenLastCalledWith('message:navigation.build_failed', { reason: 'No room.' });
    expect(document.getElementById('build-confirm-btn').disabled).toBe(false);

    answers['place-build-order'] = new Error('ipc down');
    await confirm();
    expect(text('build-confirm-message')).toBe('The order could not be placed right now.');
  });

  test('a build that can\'t be quoted is reported in the console', async () => {
    answers['get-build-quote'] = { success: false, reason: 'No room.' };
    await buildConfirmModal.openBuildConfirmModal(request);
    expect(mockContext.addMessage).toHaveBeenLastCalledWith('message:navigation.build_failed', { reason: 'No room.' });

    answers['get-build-quote'] = new Error('ipc down');
    await buildConfirmModal.openBuildConfirmModal(request);
    expect(mockContext.addMessage).toHaveBeenLastCalledWith('message:navigation.build_failed', { reason: 'Unable to load that right now.' });
  });

  test('a redraw that fails after a build is logged, not thrown', async () => {
    answers['place-build-order'] = { success: true, message: 'Sent.' };
    mockContext.updateLocationDisplay.mockRejectedValueOnce(new Error('no display'));
    await buildConfirmModal.openBuildConfirmModal(request);
    await confirm();
    expect(mockContext.addMessage).toHaveBeenLastCalledWith('Sent.');
  });
});
