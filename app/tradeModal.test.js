const modalManager = require('./modalManager');
const tradeModal = require('./tradeModal');
const gameHelpers = require('./gameHelpers');
const {
  setupModalDom,
  createModalTestContext,
  createMessageResolver,
  createAppFileFetch
} = require('./testFixtures');

describe('tradeModal', () => {
  let mockApi;
  let mockContext;
  let messages;

  const goodsData = { ore: { label: 'Iron Ore', value: 50, finishedMass: { mass: 1, units: 'metric tons' } } };

  /**
   * Let click handlers' awaited IPC calls settle.
   * @returns {Promise<void>}
   */
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));

  /**
   * Point the API mocks at a player with the given cargo, and answer the trade/passenger channels.
   * @param {Object} [options={}] - Setup options.
   * @param {Object} [options.cargo={}] - Player cargo, including `passengers` if any.
   * @param {Object} [options.companyCargo={}] - The company's goods in the hold (M2.2).
   * @param {Object} [options.results={}] - Return values keyed by action channel.
   * @param {Function} [options.quoteFor] - Answer for get-trade-quote, given its payload. Defaults to 55 a unit,
   *   at most 50 per trade.
   * @returns {void}
   */
  function setupTradeApi({ cargo = {}, companyCargo = {}, results = {}, quoteFor = ({ quantity }) => ({ success: true, unitPrice: 55, tradeLimit: 50, total: 55 * quantity }) } = {}) {
    mockApi.getLocationState.mockResolvedValue({
      playerState: { name: 'Test', credits: 10000, ship: 'Freighter', cargo, companyCargo }
    });
    mockApi.invoke.mockImplementation(async (channel, data) => {
      if (channel === 'get-ships-data') return { Freighter: { cargoCapacity: 100 } };
      if (channel === 'get-goods-data') return goodsData;
      if (channel === 'get-trade-quote') return quoteFor(data);
      return results[channel] ?? null;
    });
  }

  /**
   * A stellar object to trade at.
   * @param {Object} [overrides={}] - Fields to replace.
   * @returns {Object} Stellar object state.
   */
  function createStation(overrides = {}) {
    return {
      id: 1,
      name: 'Mining Station',
      marketState: { inventory: { ore: 10 } },
      population: { current: 500, limit: 1000 },
      ...overrides
    };
  }

  beforeEach(() => {
    setupModalDom();
    ({ mockApi, mockContext } = createModalTestContext());
    messages = createMessageResolver();
    mockContext.resolveMessageText.mockImplementation(messages.resolve);
    window.gameHelpers = gameHelpers;
    global.fetch = createAppFileFetch();

    modalManager.init(mockContext);
  });

  afterEach(() => {
    jest.clearAllMocks();
    document.body.innerHTML = '';
    delete window.gameHelpers;
  });

  describe('layout', () => {
    test('shows the title, location heading, cargo space and static labels', async () => {
      setupTradeApi({ cargo: { ore: 5 } });

      await tradeModal.openTradeModal(createStation());

      expect(document.getElementById('modal-title').textContent).toBe('Trade');
      expect(document.getElementById('trade-heading').textContent).toBe('Trading at Mining Station');
      expect(document.getElementById('trade-cargo-space').textContent).toBe('5.00 / 100 tons');
      expect(document.querySelector('[data-message="trade.buy_heading"]').textContent).toBe('Available to Buy');
      expect(document.getElementById('load-passengers-btn').textContent).toBe('Load Passengers');
      expect(document.querySelector('.modal-content').classList.contains('wide')).toBe(true);
      expect(messages.missingKeys).toEqual([]);
    });

    test('returns early when locationState is null', async () => {
      mockApi.getLocationState.mockResolvedValue(null);

      await tradeModal.openTradeModal(createStation());

      expect(document.getElementById('goods-to-buy').children).toHaveLength(0);
      expect(mockApi.invoke).not.toHaveBeenCalled();
    });
  });

  describe('goods', () => {
    test('lists goods to buy with quantity and price', async () => {
      setupTradeApi();

      await tradeModal.openTradeModal(createStation());

      const row = document.querySelector('#goods-to-buy .trade-item');
      expect(row.querySelector('#good-name').textContent).toBe('Iron Ore');
      expect(row.querySelector('#good-quantity').textContent).toBe('Available: 10');
      expect(row.querySelector('#good-price').textContent).toBe('Price: 55 cr/unit');
      expect(row.querySelector('.trade-limit').textContent).toBe('Max 50 per trade');
      expect(row.querySelector('.trade-btn').textContent).toBe('Buy');
    });

    test('lists cargo to sell, skipping passengers', async () => {
      setupTradeApi({ cargo: { ore: 5, passengers: 3 } });

      await tradeModal.openTradeModal(createStation({ marketState: { inventory: {} } }));

      const rows = document.querySelectorAll('#goods-to-sell .trade-item');
      expect(rows).toHaveLength(1);
      expect(rows[0].querySelector('#good-quantity').textContent).toBe('In Cargo: 5');
      expect(rows[0].querySelector('.trade-btn').textContent).toBe('Sell');
    });

    test('the company\'s cargo is listed apart and sells for the company (M2.2, D-96)', async () => {
      setupTradeApi({
        cargo: { ore: 1 },
        companyCargo: { ore: 4 },
        results: { 'trade-goods': { success: true, message: 'Sold for the company' } }
      });

      await tradeModal.openTradeModal(createStation({ marketState: { inventory: {} } }));

      expect(document.getElementById('company-cargo-section').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('trade-cargo-space').textContent).toBe('5.00 / 100 tons');
      const row = document.querySelector('#company-cargo-to-sell .trade-item');
      expect(row.querySelector('#good-quantity').textContent).toBe('Company\'s, in cargo: 4');
      expect(row.querySelector('.trade-btn').textContent).toBe('Sell for Company');
      row.querySelector('.trade-quantity').value = '4';
      row.querySelector('.trade-btn').click();
      await flush();

      expect(mockApi.invoke).toHaveBeenCalledWith('trade-goods', {
        action: 'sell_company', goodName: 'ore', quantity: 4, stellarObjectId: 1
      });
      expect(mockApi.invoke).toHaveBeenCalledWith('get-trade-quote', expect.objectContaining({ side: 'sell' }));
      expect(mockContext.addMessage).toHaveBeenCalledWith('Sold for the company');
    });

    test('the company cargo section stays hidden when the company has nothing in the hold', async () => {
      setupTradeApi({ cargo: { ore: 1 } });
      await tradeModal.openTradeModal(createStation());
      expect(document.getElementById('company-cargo-section').classList.contains('hidden')).toBe(true);
    });

    test('shows no market message when no marketState', async () => {
      setupTradeApi();
      await tradeModal.openTradeModal(createStation({ marketState: null }));
      expect(document.getElementById('goods-to-buy').textContent).toBe('No market available.');
    });

    test('shows empty market message when inventory is empty', async () => {
      setupTradeApi();
      await tradeModal.openTradeModal(createStation({ marketState: { inventory: {} } }));
      expect(document.getElementById('goods-to-buy').textContent).toBe('No goods available for purchase.');
    });

    test('shows empty cargo message when no cargo to sell', async () => {
      setupTradeApi({ cargo: {} });
      await tradeModal.openTradeModal(createStation());
      expect(document.getElementById('goods-to-sell').textContent).toBe('Your cargo is empty.');
    });

    test('buys goods and refreshes location state on success', async () => {
      setupTradeApi({ results: { 'trade-goods': { success: true, message: 'Trade completed' } } });

      await tradeModal.openTradeModal(createStation({ marketState: { inventory: { ore: 2 } } }));
      document.querySelector('#goods-to-buy .trade-quantity').value = '1';
      document.querySelector('#goods-to-buy .trade-btn').click();
      await flush();

      expect(mockApi.invoke).toHaveBeenCalledWith('trade-goods', {
        action: 'buy', goodName: 'ore', quantity: 1, stellarObjectId: 1
      });
      expect(mockContext.addMessage).toHaveBeenCalledWith('Trade completed');
      expect(mockContext.updateLocationDisplay).toHaveBeenCalled();
      expect(mockContext.updateShipStatus).toHaveBeenCalled();
      // The location state carries no objects here, so there is nothing to reopen on.
      expect(document.getElementById('game-modal').classList.contains('visible')).toBe(false);
    });

    test('after a trade the modal reopens with the market\'s new stock, ready for another trade', async () => {
      setupTradeApi({ results: { 'trade-goods': { success: true, message: 'Trade completed' } } });
      await tradeModal.openTradeModal(createStation());
      mockApi.getLocationState.mockResolvedValue({
        playerState: { name: 'Test', credits: 9945, ship: 'Freighter', cargo: { ore: 1 } },
        objects: [createStation({ marketState: { inventory: { ore: 9 } } })]
      });

      document.querySelector('#goods-to-buy .trade-quantity').value = '1';
      document.querySelector('#goods-to-buy .trade-btn').click();
      await flush();
      await flush();

      expect(document.getElementById('game-modal').classList.contains('visible')).toBe(true);
      expect(document.querySelector('#goods-to-buy #good-quantity').textContent).toBe('Available: 9');
      expect(document.querySelector('#goods-to-sell #good-quantity').textContent).toBe('In Cargo: 1');
    });

    test('the quantity box is capped at the per-trade limit', async () => {
      setupTradeApi({ quoteFor: ({ quantity }) => ({ success: true, unitPrice: 4, tradeLimit: 4, total: 4 * quantity }) });

      await tradeModal.openTradeModal(createStation());

      const row = document.querySelector('#goods-to-buy .trade-item');
      expect(row.querySelector('.trade-quantity').max).toBe('4');
      expect(row.querySelector('#good-price').textContent).toBe('Price: 4 cr/unit');
      expect(row.querySelector('.trade-limit').textContent).toBe('Max 4 per trade');
    });

    test('shows the main-process reason when a trade fails', async () => {
      setupTradeApi({ results: { 'trade-goods': { success: false, message: 'Insufficient credits' } } });

      await tradeModal.openTradeModal(createStation());
      document.querySelector('#goods-to-buy .trade-quantity').value = '1';
      document.querySelector('#goods-to-buy .trade-btn').click();
      await flush();

      const errorDiv = document.getElementById('trade-error');
      expect(errorDiv.textContent).toBe('Insufficient credits');
      expect(errorDiv.classList.contains('hidden')).toBe(false);
      expect(mockContext.addMessage).not.toHaveBeenCalled();
    });

    test('shows trade error when buying with invalid quantity', async () => {
      setupTradeApi();

      await tradeModal.openTradeModal(createStation());
      document.querySelector('#goods-to-buy .trade-quantity').value = '0';
      document.querySelector('#goods-to-buy .trade-btn').click();

      expect(document.getElementById('trade-error').textContent).toBe('Please enter a quantity greater than 0.');
      expect(mockApi.invoke).not.toHaveBeenCalledWith('trade-goods', expect.anything());
    });
  });

  describe('quotes', () => {
    /**
     * Type a quantity into the first row of a list and let the quote settle.
     * @param {string} listId - goods-to-buy or goods-to-sell.
     * @param {string} value - Typed text.
     * @returns {Promise<HTMLElement>} The row's total element.
     */
    async function typeQuantity(listId, value) {
      const input = document.querySelector(`#${listId} .trade-quantity`);
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await flush();
      return document.querySelector(`#${listId} .trade-total`);
    }

    test('each row asks for a one-unit quote on its side', async () => {
      setupTradeApi({ cargo: { ore: 5 } });

      await tradeModal.openTradeModal(createStation());

      expect(mockApi.invoke).toHaveBeenCalledWith('get-trade-quote', { stellarObjectId: 1, goodName: 'ore', quantity: 1, side: 'buy' });
      expect(mockApi.invoke).toHaveBeenCalledWith('get-trade-quote', { stellarObjectId: 1, goodName: 'ore', quantity: 1, side: 'sell' });
    });

    test('typing a quantity shows the quoted total', async () => {
      setupTradeApi({ cargo: { ore: 5 }, quoteFor: ({ quantity, side }) => ({ success: true, unitPrice: side === 'buy' ? 60 : 40, tradeLimit: 50, total: side === 'buy' ? 60 * quantity : 40 * quantity }) });

      await tradeModal.openTradeModal(createStation());

      expect((await typeQuantity('goods-to-buy', '4')).textContent).toBe('Total cost: 240 cr');
      expect((await typeQuantity('goods-to-sell', '2')).textContent).toBe('Total paid: 80 cr');
      expect((await typeQuantity('goods-to-buy', '0')).textContent).toBe('');
      expect(messages.missingKeys).toEqual([]);
    });

    test('a refused quote shows the main-process reason in place of the total', async () => {
      setupTradeApi({
        quoteFor: ({ quantity }) => (quantity > 10
          ? { success: false, message: 'Only 10 units available' }
          : { success: true, unitPrice: 55, tradeLimit: 50, total: 55 * quantity })
      });

      await tradeModal.openTradeModal(createStation());

      expect((await typeQuantity('goods-to-buy', '11')).textContent).toBe('Only 10 units available');
    });

    test('a slow reply to an earlier keystroke does not overwrite the newer total', async () => {
      let releaseSlow;
      setupTradeApi({
        quoteFor: ({ quantity }) => (quantity === 2
          ? new Promise(resolve => { releaseSlow = () => resolve({ success: true, unitPrice: 55, tradeLimit: 50, total: 999 }); })
          : { success: true, unitPrice: 55, tradeLimit: 50, total: 55 * quantity })
      });

      await tradeModal.openTradeModal(createStation());
      const input = document.querySelector('#goods-to-buy .trade-quantity');
      input.value = '2';
      input.dispatchEvent(new Event('input'));
      input.value = '3';
      input.dispatchEvent(new Event('input'));
      await flush();
      releaseSlow();
      await flush();

      expect(document.querySelector('#goods-to-buy .trade-total').textContent).toBe('Total cost: 165 cr');
    });

    test('an IPC failure while quoting is shown, not swallowed', async () => {
      setupTradeApi();
      const baseInvoke = mockApi.invoke.getMockImplementation();
      mockApi.invoke.mockImplementation(async (channel, data) => {
        if (channel === 'get-trade-quote') throw new Error('bridge down');
        return baseInvoke(channel, data);
      });

      await tradeModal.openTradeModal(createStation());

      expect(document.querySelector('#goods-to-buy #good-price').textContent).toBe('Unable to price this trade');
      expect(window.logger.error).toHaveBeenCalledWith('Error requesting trade quote:', expect.any(Error));
    });

    test('an IPC failure while trading is shown in the trade error', async () => {
      setupTradeApi();
      const baseInvoke = mockApi.invoke.getMockImplementation();
      mockApi.invoke.mockImplementation(async (channel, data) => {
        if (channel === 'trade-goods') throw new Error('bridge down');
        return baseInvoke(channel, data);
      });

      await tradeModal.openTradeModal(createStation());
      document.querySelector('#goods-to-buy .trade-quantity').value = '1';
      document.querySelector('#goods-to-buy .trade-btn').click();
      await flush();

      expect(document.getElementById('trade-error').textContent).toBe('Unable to complete this trade');
    });

    test('an empty quantity is refused without calling the main process', async () => {
      setupTradeApi();

      await tradeModal.openTradeModal(createStation());
      document.querySelector('#goods-to-buy .trade-quantity').value = '';
      document.querySelector('#goods-to-buy .trade-btn').click();

      expect(document.getElementById('trade-error').textContent).toBe('Please enter a quantity greater than 0.');
      expect(mockApi.invoke).not.toHaveBeenCalledWith('trade-goods', expect.anything());
    });
  });

  describe('passengers', () => {
    test('hides load controls and explains when population is too low', async () => {
      setupTradeApi();

      await tradeModal.openTradeModal(createStation({ population: { current: 10, limit: 1000 } }));

      expect(document.getElementById('passenger-controls').classList.contains('hidden')).toBe(true);
      expect(document.getElementById('passenger-info').textContent).toBe('No passengers seeking transport at this time.');
      expect(document.getElementById('no-passengers-info').textContent)
        .toBe('Population is too low. People are not willing to leave.');
    });

    test('shows the count seeking transport and updates the mass hint', async () => {
      setupTradeApi();

      await tradeModal.openTradeModal(createStation());

      expect(document.getElementById('passenger-info').textContent).toBe('83 passengers seeking transport.');
      const input = document.getElementById('passenger-count');
      input.value = '25';
      input.dispatchEvent(new Event('input'));
      await flush();
      expect(document.getElementById('passenger-cargo-info').textContent).toBe('(2.50 tons)');
    });

    test('loads passengers on success', async () => {
      setupTradeApi({ results: { 'load-passengers': { success: true, message: 'Passengers loaded' } } });

      await tradeModal.openTradeModal(createStation({ marketState: null }));
      document.getElementById('passenger-count').value = '10';
      document.getElementById('load-passengers-btn').click();
      await flush();

      expect(mockApi.invoke).toHaveBeenCalledWith('load-passengers', { stellarObjectId: 1, passengerCount: 10 });
      expect(mockContext.addMessage).toHaveBeenCalledWith('Passengers loaded');
      expect(mockContext.updateLocationDisplay).toHaveBeenCalled();
      expect(mockContext.updateShipStatus).toHaveBeenCalled();
    });

    test('refuses to load zero passengers', async () => {
      setupTradeApi();

      await tradeModal.openTradeModal(createStation({ marketState: null }));
      document.getElementById('passenger-count').value = '0';
      document.getElementById('load-passengers-btn').click();

      expect(document.getElementById('trade-error').textContent).toBe('Please enter a number of passengers to load.');
    });

    test('shows passengers in cargo section when passengers on board', async () => {
      setupTradeApi({ cargo: { passengers: 5 } });

      await tradeModal.openTradeModal(createStation({ marketState: null }));

      expect(document.getElementById('passengers-in-cargo-section').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('passengers-in-cargo-info').textContent).toBe('You have 5 passengers on board.');
      expect(messages.missingKeys).toEqual([]);
    });

    test('hides the passengers in cargo section when none are on board', async () => {
      setupTradeApi({ cargo: {} });
      await tradeModal.openTradeModal(createStation({ marketState: null }));
      expect(document.getElementById('passengers-in-cargo-section').classList.contains('hidden')).toBe(true);
    });

    test('unloads passengers on success', async () => {
      setupTradeApi({
        cargo: { passengers: 5 },
        results: { 'unload-passengers': { success: true, message: 'Passengers unloaded' } }
      });

      await tradeModal.openTradeModal(createStation({ marketState: null }));
      document.getElementById('unload-passenger-count').value = '5';
      document.getElementById('unload-passengers-btn').click();
      await flush();

      expect(mockApi.invoke).toHaveBeenCalledWith('unload-passengers', { stellarObjectId: 1, passengerCount: 5 });
      expect(mockContext.addMessage).toHaveBeenCalledWith('Passengers unloaded');
    });

    test('refuses to unload an invalid count', async () => {
      setupTradeApi({ cargo: { passengers: 5 } });

      await tradeModal.openTradeModal(createStation({ marketState: null }));
      document.getElementById('unload-passenger-count').value = '';
      document.getElementById('unload-passengers-btn').click();

      expect(document.getElementById('trade-error').textContent)
        .toBe('Please enter a valid number of passengers to unload.');
    });

    test('unload all sends the most the world can take', async () => {
      setupTradeApi({
        cargo: { passengers: 50 },
        results: { 'unload-passengers': { success: false, message: 'World is full' } }
      });

      await tradeModal.openTradeModal(createStation({ marketState: null, population: { current: 980, limit: 1000 } }));
      document.getElementById('unload-all-passengers-btn').click();
      await flush();

      expect(mockApi.invoke).toHaveBeenCalledWith('unload-passengers', { stellarObjectId: 1, passengerCount: 20 });
      expect(document.getElementById('trade-error').textContent).toBe('World is full');
    });

    test('updates the freed-mass hint as the unload count changes', async () => {
      setupTradeApi({ cargo: { passengers: 50 } });

      await tradeModal.openTradeModal(createStation({ marketState: null }));
      const input = document.getElementById('unload-passenger-count');
      input.value = '30';
      input.dispatchEvent(new Event('input'));
      await flush();

      expect(document.getElementById('unload-passenger-cargo-info').textContent).toBe('(frees 3.00 tons)');
    });
  });
});
