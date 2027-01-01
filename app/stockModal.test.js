const modalManager = require('./modalManager');
const stockModal = require('./stockModal');
const gameHelpers = require('./gameHelpers');
const {
  setupModalDom,
  createModalTestContext,
  createMessageResolver,
  createAppFileFetch
} = require('./testFixtures');

describe('stockModal (M2.2)', () => {
  let mockApi;
  let mockContext;
  let messages;

  /**
   * Let click handlers' awaited IPC calls settle.
   * @returns {Promise<void>}
   */
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));

  /**
   * The panel state the main process would send.
   * @param {Object} [overrides={}] - Fields to replace.
   * @returns {Object} State.
   */
  function stockState(overrides = {}) {
    return {
      success: true,
      objectId: 3,
      objectName: 'Harvest',
      companyName: 'Acme',
      capacity: 300,
      used: 40,
      cargoSpaceLeft: 960,
      goods: [
        { goodName: 'cotton', label: 'Cotton', stock: 40, held: false, companyCargo: 0, playerCargo: 0 },
        { goodName: 'wheat', label: 'Wheat', stock: 0, held: true, companyCargo: 5, playerCargo: 2 }
      ],
      buildings: [{ id: 1, type: 'Farm', label: 'Farm', product: 'wheat', productLabel: 'Wheat', marketFull: true }],
      ...overrides
    };
  }

  /**
   * Answer the stock channels: `get-company-stock` with the given states in turn, the actions with `results`.
   * @param {Object[]} states - Successive panel states.
   * @param {Object} [results={}] - Results keyed by channel.
   * @returns {void}
   */
  function setupStockApi(states, results = {}) {
    const queue = [...states];
    mockApi.invoke.mockImplementation(async (channel) => {
      if (channel === 'get-company-stock') return queue.length > 1 ? queue.shift() : queue[0];
      return results[channel] ?? null;
    });
  }

  /**
   * The row for a good.
   * @param {string} goodName - Good id.
   * @returns {HTMLElement} The row.
   */
  const rowFor = goodName => document.querySelector(`#stock-goods .stock-item[data-good="${goodName}"]`);

  beforeEach(() => {
    setupModalDom();
    ({ mockApi, mockContext } = createModalTestContext());
    messages = createMessageResolver();
    mockContext.resolveMessageText.mockImplementation(messages.resolve);
    window.gameHelpers = gameHelpers;
    window.logger = { error: jest.fn() };
    global.fetch = createAppFileFetch();
    modalManager.init(mockContext);
  });

  afterEach(() => {
    jest.clearAllMocks();
    document.body.innerHTML = '';
    delete window.gameHelpers;
    delete window.logger;
  });

  test('shows storage, one row per good with its hold setting, and flags a full market', async () => {
    setupStockApi([stockState()]);

    await modalManager.openStockModal({ id: 3, name: 'Harvest' });

    expect(document.getElementById('modal-title').textContent).toBe('Owner Stockpile');
    expect(document.getElementById('stock-heading').textContent).toBe('Acme stock at Harvest');
    expect(document.getElementById('stock-capacity').textContent).toBe('Storage: 40 of 300 tons');
    expect(document.getElementById('stock-cargo-space').textContent).toBe('Hold space free: 960.00 tons');
    expect(rowFor('cotton').querySelector('.stock-units').textContent).toBe('40');
    expect(rowFor('cotton').querySelector('.stock-hold').checked).toBe(false);
    expect(rowFor('wheat').querySelector('.stock-hold').checked).toBe(true);
    expect(rowFor('cotton').querySelector('.stock-load').textContent).toBe('Load');
    expect(rowFor('cotton').querySelector('.stock-unload').disabled).toBe(true);
    expect(rowFor('wheat').querySelector('.stock-load').disabled).toBe(true);
    expect(rowFor('wheat').querySelector('.stock-invest').disabled).toBe(false);
    expect(document.getElementById('stock-empty').classList.contains('hidden')).toBe(true);
    const building = document.querySelector('#stock-buildings li');
    expect(building.textContent).toContain('the market is full');
    expect(building.classList.contains('market-full')).toBe(true);
    expect(messages.missingKeys).toEqual([]);
  });

  test('says when a building is mothballed (M3.3)', async () => {
    const state = stockState();
    setupStockApi([{ ...state, buildings: [{ ...state.buildings[0], marketFull: false, mothballed: true }] }]);
    await modalManager.openStockModal({ id: 3, name: 'Harvest' });
    expect(document.querySelector('#stock-buildings li').textContent).toMatch(/: mothballed$/);
    expect(messages.missingKeys).toEqual([]);
  });

  test('says how to start when nothing is stored', async () => {
    setupStockApi([stockState({ used: 0, goods: [], buildings: [] })]);
    await modalManager.openStockModal({ id: 3, name: 'Harvest' });
    expect(document.getElementById('stock-empty').classList.contains('hidden')).toBe(false);
  });

  test('loading sends the quantity, shows the result, and refreshes the panel', async () => {
    const after = stockState({ used: 10 });
    after.goods[0] = { ...after.goods[0], stock: 10, companyCargo: 30 };
    setupStockApi([stockState(), after], { 'load-company-stock': { success: true, message: 'Loaded 30 Cotton' } });

    await modalManager.openStockModal({ id: 3, name: 'Harvest' });
    rowFor('cotton').querySelector('.stock-quantity').value = '30';
    rowFor('cotton').querySelector('.stock-load').click();
    await flush();
    await flush();

    expect(mockApi.invoke).toHaveBeenCalledWith('load-company-stock', { goodName: 'cotton', quantity: 30 });
    expect(mockContext.addMessage).toHaveBeenCalledWith('Loaded 30 Cotton');
    expect(document.getElementById('stock-action-message').textContent).toBe('Loaded 30 Cotton');
    expect(mockContext.updateShipStatus).toHaveBeenCalled();
    expect(rowFor('cotton').querySelector('.stock-units').textContent).toBe('10');
    expect(rowFor('cotton').querySelector('.stock-load').textContent).toBe('Load');
  });

  test('unload and unload-yours send whose cargo it is; the hold box sends the new setting', async () => {
    setupStockApi([stockState()], {
      'unload-to-company-stock': { success: true, message: 'Unloaded' },
      'set-stock-hold': { success: true, message: 'Held' }
    });
    await modalManager.openStockModal({ id: 3, name: 'Harvest' });

    rowFor('wheat').querySelector('.stock-unload').click();
    await flush();
    expect(mockApi.invoke).toHaveBeenCalledWith('unload-to-company-stock', { goodName: 'wheat', quantity: 1, source: 'company' });

    rowFor('wheat').querySelector('.stock-invest').click();
    await flush();
    expect(mockApi.invoke).toHaveBeenCalledWith('unload-to-company-stock', { goodName: 'wheat', quantity: 1, source: 'player' });

    const hold = rowFor('cotton').querySelector('.stock-hold');
    hold.checked = true;
    hold.dispatchEvent(new Event('change'));
    await flush();
    expect(mockApi.invoke).toHaveBeenCalledWith('set-stock-hold', { goodName: 'cotton', held: true });
  });

  test('a refusal is shown as an error and the panel stays as it was', async () => {
    setupStockApi([stockState()], {
      'load-company-stock': { success: false, reason: 'The company has only 40 units stored here' }
    });
    await modalManager.openStockModal({ id: 3, name: 'Harvest' });
    rowFor('cotton').querySelector('.stock-quantity').value = '99';
    rowFor('cotton').querySelector('.stock-load').click();
    await flush();

    const status = document.getElementById('stock-action-message');
    expect(status.textContent).toBe('The company has only 40 units stored here');
    expect(status.classList.contains('is-error')).toBe(true);
    expect(mockContext.updateShipStatus).not.toHaveBeenCalled();
  });

  test('a refused hold toggle shows the error and puts the box back as the main process has it', async () => {
    setupStockApi([stockState()], {
      'set-stock-hold': { success: false, reason: 'Your company doesn\'t control this world' }
    });
    await modalManager.openStockModal({ id: 3, name: 'Harvest' });
    const hold = rowFor('cotton').querySelector('.stock-hold');
    hold.checked = true;
    hold.dispatchEvent(new Event('change'));
    await flush();
    await flush();

    expect(document.getElementById('stock-action-message').textContent).toBe('Your company doesn\'t control this world');
    expect(rowFor('cotton').querySelector('.stock-hold').checked).toBe(false);
  });

  test('IPC failures are shown, not swallowed', async () => {
    mockApi.invoke.mockRejectedValue(new Error('ipc down'));
    await modalManager.openStockModal({ id: 3, name: 'Harvest' });
    expect(document.getElementById('stock-action-message').textContent).toBe('Unable to load company stock');
    expect(window.logger.error).toHaveBeenCalled();

    setupStockApi([stockState()]);
    mockApi.invoke.mockImplementation(async (channel) => {
      if (channel === 'get-company-stock') return stockState();
      throw new Error('ipc down');
    });
    await modalManager.openStockModal({ id: 3, name: 'Harvest' });
    rowFor('cotton').querySelector('.stock-load').click();
    await flush();
    expect(document.getElementById('stock-action-message').textContent).toBe('Unable to update company stock');
  });

  describe('the Retail tab (M2.4, D-119)', () => {
    /**
     * A retail tab state.
     * @param {Object} [overrides={}] - Fields to replace.
     * @returns {Object} `state.retail`.
     */
    function retailState(overrides = {}) {
      return {
        centerCount: 1,
        sharePercent: 40,
        hasLastDay: true,
        goods: [
          { goodName: 'bread', label: 'Bread', tier: 'basic', today: 58, wanted: 58, centers: 23, builtIn: 30, short: 5 },
          { goodName: 'jewelry', label: 'Jewelry', tier: 'premium', today: 0, wanted: 0, centers: 0, builtIn: 0, short: 0 }
        ],
        centers: [{ id: 2, label: 'Retail Center', units: 23, fromMarket: 4, revenue: 1380, cost: 200 }],
        ...overrides
      };
    }

    test('starts hidden; its tab shows the basket by tier with the last day\'s sales and each center', async () => {
      setupStockApi([stockState({ retail: retailState() })]);

      await modalManager.openStockModal({ id: 3, name: 'Harvest' });

      const panel = document.getElementById('stock-tab-retail');
      expect(panel.classList.contains('hidden')).toBe(true);
      document.querySelector('[role="tab"][data-tab="retail"]').click();
      expect(panel.classList.contains('hidden')).toBe(false);
      expect(document.getElementById('stock-tab-stock').classList.contains('hidden')).toBe(true);

      expect(document.getElementById('retail-help').textContent).toContain('40%');
      const bread = document.querySelector('#retail-goods .retail-item[data-good="bread"]');
      expect([...bread.children].map(cell => cell.textContent)).toEqual(['Basic', 'Bread', '58', '23', '30', '5']);
      expect(document.querySelector('#retail-goods [data-good="jewelry"] .retail-tier').textContent).toBe('Premium');
      expect(document.getElementById('retail-centers').textContent)
        .toBe('Retail Center 2: sold 23 units for 1380 cr; 4 of them bought from the market for 200 cr');
      expect(document.getElementById('retail-no-centers').classList.contains('hidden')).toBe(true);
      expect(document.getElementById('retail-day-note').classList.contains('hidden')).toBe(false);
    });

    test('before any day has run it shows today\'s demand only, and says when there is no Retail Center', async () => {
      setupStockApi([stockState({ retail: retailState({ hasLastDay: false, centerCount: 0, centers: [] }) })]);

      await modalManager.openStockModal({ id: 3, name: 'Harvest' });

      const bread = document.querySelector('#retail-goods .retail-item[data-good="bread"]');
      expect([...bread.children].map(cell => cell.textContent)).toEqual(['Basic', 'Bread', '58', '', '', '']);
      expect(document.getElementById('retail-no-day').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('retail-no-centers').classList.contains('hidden')).toBe(false);
    });
  });

  test('a refusal from the main process when opening is shown', async () => {
    setupStockApi([{ success: false, reason: 'Your company doesn\'t own this world' }]);
    await stockModal.openStockModal({ id: 1, name: 'Terra' });
    expect(document.getElementById('stock-action-message').textContent).toBe('Your company doesn\'t own this world');
  });
});
