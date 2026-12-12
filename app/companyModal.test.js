const modalManager = require('./modalManager');
const companyModal = require('./companyModal');
const gameHelpers = require('./gameHelpers');
const {
  setupModalDom,
  createModalTestContext,
  createMessageResolver,
  createAppFileFetch
} = require('./testFixtures');

describe('companyModal', () => {
  let mockApi;
  let mockContext;
  let messages;

  /**
   * Company state as the main process returns it from get-company-management-state.
   * @param {Object} [overrides={}] - Fields to replace.
   * @returns {Object} Company state.
   */
  function createCompanyState(overrides = {}) {
    return {
      name: 'Trade Guild',
      description: 'Major trade house',
      value: 500000,
      totalCashReserves: 30000,
      sharesIssued: 2500,
      dividendRate: 3.5,
      creditRating: 'AA',
      interestRate: 5.0,
      outstandingDebt: 40000,
      ownedStellarObjects: [
        { id: 10, name: 'Farm World', className: 'Planet', location: 3, locationName: 'Helios', value: 240000 }
      ],
      ships: ['Freighter'],
      loans: [
        { id: 1, principal: 50000, remainingBalance: 40000, interestRate: 5.0, repaymentRate: 2.0 }
      ],
      ...overrides
    };
  }

  /**
   * Route api.invoke: company state for the state channel, success for every action channel.
   * @param {Object|null} state - Value for get-company-management-state.
   * @returns {void}
   */
  function mockCompanyApi(state) {
    mockApi.invoke.mockImplementation(async (channel) => {
      if (channel === 'get-company-management-state') return state;
      return { success: true };
    });
  }

  /**
   * Check the company window's status line shows a message, in the error style or not.
   * @param {string} text - Expected message.
   * @param {boolean} isError - Whether it should use the error style.
   * @returns {void}
   */
  function expectStatus(text, isError) {
    const status = document.getElementById('company-action-message');
    expect(status.textContent).toBe(text);
    expect(status.classList.contains('hidden')).toBe(false);
    expect(status.classList.contains('is-error')).toBe(isError);
  }

  /**
   * Let click handlers' awaited IPC calls settle.
   * @returns {Promise<void>}
   */
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));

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
    delete window.navigationHandlers;
    delete window.gameHelpers;
  });

  describe('openCompanyManagementModal', () => {
    test('loads and displays company management data', async () => {
      mockCompanyApi(createCompanyState());

      await companyModal.openCompanyManagementModal('Trade Guild');

      expect(document.getElementById('modal-title').textContent).toBe('Company Management');
      expect(document.getElementById('company-name-input').value).toBe('Trade Guild');
      expect(document.getElementById('company-credit-rating').textContent).toBe('AA');
      expect(document.getElementById('company-interest-rate').textContent).toBe('5.00%');
      expect(document.getElementById('company-overview-total-value').textContent).toBe('500,000');
      expect(document.getElementById('company-overview-cash-reserves').textContent).toBe('30,000');
      expect(document.getElementById('company-owned-stellar-objects-list').textContent).toContain('Farm World');
      expect(document.getElementById('company-fleet-list').textContent).toContain('Freighter');
      expect(document.getElementById('company-loans-list').textContent).toContain('Loan #1');
      expect(document.getElementById('company-loan-select').options).toHaveLength(1);
      expect(document.getElementById('company-loan-actions').classList.contains('hidden')).toBe(false);
      expect(mockContext.refreshCompanyManagementButtons).toHaveBeenCalled();
      expect(messages.missingKeys).toEqual([]);
    });

    test('fills static labels from the markup data-message attributes', async () => {
      mockCompanyApi(createCompanyState());

      await companyModal.openCompanyManagementModal('Trade Guild');

      expect(document.getElementById('company-tab-profile').textContent).toBe('Profile');
      expect(document.getElementById('company-tab-trade-routes').textContent).toBe('Trade Routes');
      expect(document.getElementById('save-company-profile-btn').textContent).toBe('Save Profile');
      expect(document.getElementById('take-company-loan-btn').textContent).not.toBe('');
      expect(messages.missingKeys).toEqual([]);
    });

    test('shows empty-state lines when the company owns nothing and has no loans', async () => {
      mockCompanyApi(createCompanyState({ ownedStellarObjects: [], ships: [], loans: [] }));

      await companyModal.openCompanyManagementModal('Trade Guild');

      expect(document.getElementById('company-owned-stellar-objects-list').textContent).toBe('No stellar objects owned.');
      expect(document.getElementById('company-fleet-list').textContent).toBe('No ships owned.');
      expect(document.getElementById('company-loans-list').textContent).not.toBe('');
      expect(document.getElementById('company-loan-select').options).toHaveLength(0);
      expect(document.getElementById('company-loan-actions').classList.contains('hidden')).toBe(true);
    });

    test('leaves fields empty when the company state is unavailable', async () => {
      mockCompanyApi(null);

      await companyModal.openCompanyManagementModal('Missing Co');

      expect(document.getElementById('company-name-input').value).toBe('');
      expect(mockContext.refreshCompanyManagementButtons).not.toHaveBeenCalled();
      expect(document.getElementById('game-modal').classList.contains('visible')).toBe(true);
    });

    test('opens on the profile tab and switches tabs on click', async () => {
      mockCompanyApi(createCompanyState());

      await companyModal.openCompanyManagementModal('Trade Guild');

      expect(document.getElementById('company-tab-content-profile').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('company-tab-content-loans').classList.contains('hidden')).toBe(true);

      document.getElementById('company-tab-loans').click();

      expect(document.getElementById('company-tab-content-loans').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('company-tab-content-profile').classList.contains('hidden')).toBe(true);
      expect(document.getElementById('company-tab-loans').getAttribute('aria-selected')).toBe('true');
    });

    test('arrow keys move between tabs and wrap around', async () => {
      mockCompanyApi(createCompanyState());

      await companyModal.openCompanyManagementModal('Trade Guild');

      const profileTab = document.getElementById('company-tab-profile');
      profileTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));

      expect(document.getElementById('company-tab-content-trade-routes').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('company-tab-trade-routes').getAttribute('tabindex')).toBe('0');
    });

    test('save profile action invokes update-company-profile', async () => {
      mockCompanyApi(createCompanyState());

      await companyModal.openCompanyManagementModal('Trade Guild');
      document.getElementById('company-name-input').value = 'Trade Guild Prime';
      document.getElementById('company-description-input').value = 'Updated description';
      document.getElementById('save-company-profile-btn').click();
      await flush();

      expect(mockApi.invoke).toHaveBeenCalledWith('update-company-profile', {
        currentName: 'Trade Guild',
        name: 'Trade Guild Prime',
        description: 'Updated description'
      });
    });

    test('Home, End and other keys on the tab list', async () => {
      mockCompanyApi(createCompanyState());

      await companyModal.openCompanyManagementModal('Trade Guild');
      const financeTab = document.getElementById('company-tab-finance');

      financeTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      expect(document.getElementById('company-tab-trade-routes').getAttribute('aria-selected')).toBe('true');

      financeTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      expect(document.getElementById('company-tab-profile').getAttribute('aria-selected')).toBe('true');

      financeTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      expect(document.getElementById('company-tab-loans').getAttribute('aria-selected')).toBe('true');

      financeTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      expect(document.getElementById('company-tab-loans').getAttribute('aria-selected')).toBe('true');
    });

    test.each([
      ['set-company-dividend-btn', 'company-dividend-rate-input', '4', 'update-company-dividend-rate', { dividendRate: '4' }],
      ['issue-company-shares-btn', 'company-issue-shares-input', '100', 'issue-company-shares', { shares: '100' }],
      ['take-company-loan-btn', 'company-loan-amount-input', '9000', 'take-company-loan', { amount: '9000' }]
    ])('%s sends %s to %s and refreshes', async (buttonId, inputId, value, channel, fields) => {
      mockCompanyApi(createCompanyState());

      await companyModal.openCompanyManagementModal('Trade Guild');
      document.getElementById(inputId).value = value;
      mockApi.invoke.mockClear();
      document.getElementById(buttonId).click();
      await flush();

      expect(mockApi.invoke).toHaveBeenCalledWith(channel, { companyName: 'Trade Guild', ...fields });
      expect(mockApi.invoke).toHaveBeenCalledWith('get-company-management-state', { companyName: 'Trade Guild' });
    });

    test('a rename carries the new name into later requests', async () => {
      mockCompanyApi(createCompanyState());

      await companyModal.openCompanyManagementModal('Trade Guild');
      // Like the main process: the state is found only under the company's current name.
      const renamed = createCompanyState({ name: 'Trade Guild Prime' });
      mockApi.invoke.mockImplementation(async (channel, payload) => {
        if (channel === 'update-company-profile') return { success: true, company: renamed };
        if (channel === 'get-company-management-state') {
          return payload.companyName === 'Trade Guild Prime' ? renamed : null;
        }
        return { success: true };
      });
      document.getElementById('save-company-profile-btn').click();
      await flush();
      mockApi.invoke.mockClear();
      document.getElementById('take-company-loan-btn').click();
      await flush();

      expect(mockApi.invoke).toHaveBeenCalledWith('take-company-loan', expect.objectContaining({
        companyName: 'Trade Guild Prime'
      }));
    });

    test('Invest sends transfer-to-company and shows the result in the console (M1.2)', async () => {
      mockCompanyApi(createCompanyState());
      await companyModal.openCompanyManagementModal('Trade Guild');
      mockApi.invoke.mockImplementation(async (channel) => {
        if (channel === 'transfer-to-company') return { success: true, message: 'You put 500 cr into Trade Guild.' };
        if (channel === 'get-company-management-state') return createCompanyState();
        return { success: true };
      });

      document.getElementById('company-invest-amount-input').value = '500';
      document.getElementById('invest-in-company-btn').click();
      await flush();

      expect(mockApi.invoke).toHaveBeenCalledWith('transfer-to-company', { companyName: 'Trade Guild', amount: '500' });
      expect(mockContext.addMessage).toHaveBeenCalledWith('You put 500 cr into Trade Guild.');
      expectStatus('You put 500 cr into Trade Guild.', false);
      expect(mockApi.invoke).toHaveBeenCalledWith('get-company-management-state', { companyName: 'Trade Guild' });
    });

    test('the status line starts hidden, and an invest refused then accepted switches its style', async () => {
      mockCompanyApi(createCompanyState());
      await companyModal.openCompanyManagementModal('Trade Guild');
      expect(document.getElementById('company-action-message').classList.contains('hidden')).toBe(true);

      const replies = [
        { success: false, reason: 'insufficient_credits', message: 'You only have 1000 cr.' },
        { success: true, message: 'You put 500 cr into Trade Guild.' }
      ];
      mockApi.invoke.mockImplementation(async (channel) => {
        if (channel === 'transfer-to-company') return replies.shift();
        if (channel === 'get-company-management-state') return createCompanyState();
        return { success: true };
      });

      document.getElementById('invest-in-company-btn').click();
      await flush();
      expectStatus('You only have 1000 cr.', true);

      document.getElementById('invest-in-company-btn').click();
      await flush();
      expectStatus('You put 500 cr into Trade Guild.', false);
    });

    test('a refused loan shows why (M1.2)', async () => {
      mockCompanyApi(createCompanyState());
      await companyModal.openCompanyManagementModal('Trade Guild');
      mockApi.invoke.mockImplementation(async (channel) => {
        if (channel === 'take-company-loan') {
          return { success: false, reason: 'bank_reserves_short', message: 'The bank can lend at most 10 cr right now.' };
        }
        if (channel === 'get-company-management-state') return createCompanyState();
        return { success: true };
      });

      document.getElementById('take-company-loan-btn').click();
      await flush();

      expect(mockContext.addMessage).toHaveBeenCalledWith('The bank can lend at most 10 cr right now.');
      expectStatus('The bank can lend at most 10 cr right now.', true);
    });

    test('a failed money request is reported, not swallowed (M1.2)', async () => {
      mockCompanyApi(createCompanyState());
      await companyModal.openCompanyManagementModal('Trade Guild');
      mockApi.invoke.mockImplementation(async (channel) => {
        if (channel === 'transfer-to-company') throw new Error('IPC down');
        if (channel === 'get-company-management-state') return createCompanyState();
        return { success: true };
      });
      window.logger = { error: jest.fn() };

      document.getElementById('invest-in-company-btn').click();
      await flush();

      expect(mockContext.addMessage).toHaveBeenCalledWith('The request could not be completed.');
      expectStatus('The request could not be completed.', true);
      expect(window.logger.error).toHaveBeenCalledWith('Error running transfer-to-company:', expect.any(Error));
      delete window.logger;
    });

    test('a refused rename shows the reason and keeps the old name (M1.1)', async () => {
      mockCompanyApi(createCompanyState());
      await companyModal.openCompanyManagementModal('Trade Guild');
      mockApi.invoke.mockImplementation(async (channel) => {
        if (channel === 'update-company-profile') {
          return { success: false, reason: 'reserved', message: "A company can't be called Independent." };
        }
        if (channel === 'get-company-management-state') return createCompanyState();
        return { success: true };
      });

      document.getElementById('company-name-input').value = 'Independent';
      document.getElementById('save-company-profile-btn').click();
      await flush();

      expect(mockContext.addMessage).toHaveBeenCalledWith("A company can't be called Independent.");
      expectStatus("A company can't be called Independent.", true);
      expect(document.getElementById('company-name-input').value).toBe('Trade Guild');
    });

    test('a successful save clears an earlier refusal from the status line', async () => {
      mockCompanyApi(createCompanyState());
      await companyModal.openCompanyManagementModal('Trade Guild');
      const replies = [
        { success: false, reason: 'reserved', message: "A company can't be called Independent." },
        { success: true, company: createCompanyState() }
      ];
      mockApi.invoke.mockImplementation(async (channel) => {
        if (channel === 'update-company-profile') return replies.shift();
        if (channel === 'get-company-management-state') return createCompanyState();
        return { success: true };
      });

      document.getElementById('save-company-profile-btn').click();
      await flush();
      expectStatus("A company can't be called Independent.", true);

      document.getElementById('save-company-profile-btn').click();
      await flush();
      expect(document.getElementById('company-action-message').classList.contains('hidden')).toBe(true);
    });

    test('a failed save call is reported, not swallowed', async () => {
      mockCompanyApi(createCompanyState());
      await companyModal.openCompanyManagementModal('Trade Guild');
      mockApi.invoke.mockImplementation(async (channel) => {
        if (channel === 'update-company-profile') throw new Error('IPC down');
        if (channel === 'get-company-management-state') return createCompanyState();
        return { success: true };
      });
      window.logger = { error: jest.fn() };

      document.getElementById('save-company-profile-btn').click();
      await flush();

      expect(mockContext.addMessage).toHaveBeenCalledWith('The company profile could not be saved.');
      expectStatus('The company profile could not be saved.', true);
      expect(window.logger.error).toHaveBeenCalledWith('Error saving company profile:', expect.any(Error));
      delete window.logger;
    });

    describe('one loan interface: pick the loan, the action, a value, Apply', () => {
      /**
       * Open the Loans tab and choose an action.
       * @param {string} action - pay_amount, pay_off or set_rate.
       * @returns {Promise<{input: HTMLInputElement, label: HTMLElement}>} The value field and its label.
       */
      async function chooseLoanAction(action) {
        mockCompanyApi(createCompanyState());
        await companyModal.openCompanyManagementModal('Trade Guild');
        document.getElementById('company-tab-loans').click();
        const actionSelect = document.getElementById('company-loan-action-select');
        actionSelect.value = action;
        actionSelect.dispatchEvent(new Event('change'));
        await flush();
        mockApi.invoke.mockClear();
        return {
          input: document.getElementById('company-loan-value-input'),
          label: document.getElementById('company-loan-value-label')
        };
      }

      test('the actions are listed with localized names', async () => {
        await chooseLoanAction('pay_amount');
        const options = Array.from(document.getElementById('company-loan-action-select').options);
        expect(options.map(option => [option.value, option.textContent])).toEqual([
          ['pay_amount', 'Pay an amount'],
          ['pay_off', 'Pay off in full'],
          ['set_rate', 'Set repayment rate']
        ]);
        expect(document.getElementById('company-loan-apply-btn').textContent).toBe('Apply');
      });

      test('paying an amount sends the selected loan and amount, then refreshes', async () => {
        const { input, label } = await chooseLoanAction('pay_amount');
        expect(label.textContent).toBe('Payment:');
        input.value = '500';
        document.getElementById('company-loan-apply-btn').click();
        await flush();

        expect(mockApi.invoke).toHaveBeenCalledWith('make-company-loan-payment', {
          companyName: 'Trade Guild',
          loanId: '1',
          amount: '500'
        });
        expect(mockApi.invoke).toHaveBeenCalledWith('get-company-management-state', { companyName: 'Trade Guild' });
      });

      test('paying off shows the remaining balance read-only and asks the main process to pay it all', async () => {
        const { input } = await chooseLoanAction('pay_off');
        expect(input.value).toBe('40000');
        expect(input.disabled).toBe(true);
        document.getElementById('company-loan-apply-btn').click();
        await flush();

        expect(mockApi.invoke).toHaveBeenCalledWith('make-company-loan-payment', {
          companyName: 'Trade Guild',
          loanId: '1',
          payOff: true
        });
      });

      test('setting the rate relabels the field, starts it at the current rate, and sends it', async () => {
        const { input, label } = await chooseLoanAction('set_rate');
        expect(label.textContent).toBe('Repayment Rate (%):');
        expect(input.value).toBe('2');
        expect(input.step).toBe('0.1');
        input.value = '3';
        document.getElementById('company-loan-apply-btn').click();
        await flush();

        expect(mockApi.invoke).toHaveBeenCalledWith('set-company-loan-repayment-rate', {
          companyName: 'Trade Guild',
          loanId: '1',
          repaymentRate: '3'
        });
      });

      test('switching back to paying an amount empties and re-enables the field', async () => {
        const { input, label } = await chooseLoanAction('pay_off');
        const actionSelect = document.getElementById('company-loan-action-select');
        actionSelect.value = 'pay_amount';
        actionSelect.dispatchEvent(new Event('change'));
        await flush();

        expect(input.value).toBe('');
        expect(input.disabled).toBe(false);
        expect(label.textContent).toBe('Payment:');
      });
    });
  });

  describe('openBuildingsModal', () => {
    const mine = {
      type: 'Mine',
      label: 'Mine',
      image: 'images/buildings/mine.jpg',
      buildCost: { credits: 500, goods: { refinedMetal: 10 } },
      goodsCost: [{ goodName: 'refinedMetal', label: 'Refined Metal', quantity: 10 }],
      goodsTotal: 920,
      data: { mining: 5 },
      products: [],
      count: 0,
      maxPerWorld: 1,
      canBuild: true,
      refusal: null,
      instances: []
    };
    const farmProducts = [
      { goodName: 'wheat', label: 'Wheat' },
      { goodName: 'water', label: 'Water' },
      { goodName: 'cotton', label: 'Cotton' }
    ];
    const farm = {
      type: 'Farm',
      label: 'Farm',
      image: 'images/buildings/farm.jpg',
      buildCost: { credits: 500 },
      goodsCost: [],
      goodsTotal: 0,
      data: { farming: 10 },
      products: farmProducts,
      count: 2,
      maxPerWorld: 4,
      canBuild: true,
      refusal: null,
      instances: [
        { id: 1, number: 1, product: 'water', built: true, ticksRemaining: 0 },
        { id: 5, number: 2, product: 'cotton', built: false, ticksRemaining: 7 }
      ]
    };
    const world = { id: 2, name: 'Farm World', buildingSlots: { used: 3, limit: 36 } };

    beforeEach(() => {
      mockApi.getGameSettings.mockResolvedValue({ data_directory: 'data/default/en-us' });
    });

    afterEach(() => {
      delete window.navigationHandlers;
    });

    test('renders building rows, counts and slots with localized text', async () => {
      await companyModal.openBuildingsModal(world, [mine, farm]);

      const rows = document.querySelectorAll('#buildings-list .building-item');
      expect(rows).toHaveLength(2);
      expect(document.getElementById('modal-title').textContent).toBe('Buildings');
      expect(document.getElementById('buildings-heading').textContent).toBe('Buildings at Farm World');
      expect(document.getElementById('buildings-slots').textContent).toBe('Buildings here: 3 of 36');
      expect(rows[0].querySelector('.building-cost').textContent).toBe('500 cr, 10 Refined Metal (about 920 cr here)');
      expect(rows[0].querySelector('.building-benefits').textContent).toBe('Mining +5');
      expect(rows[0].querySelector('.building-count').textContent).toBe('0 of 1 here');
      expect(rows[0].querySelector('.building-image').getAttribute('src')).toBe('../data/default/en-us/images/buildings/mine.jpg');
      expect(rows[0].querySelector('.building-image').alt).toBe('Mine image');
      expect(rows[0].querySelector('.building-build-btn').classList.contains('hidden')).toBe(false);
      expect(rows[0].querySelector('.building-build-btn').textContent).toBe('Build');
      expect(rows[1].querySelector('.building-count').textContent).toBe('2 of 4 here');
      expect(rows[1].querySelector('.building-build-btn').classList.contains('hidden')).toBe(false);
      expect(messages.missingKeys).toEqual([]);
    });

    test('shows the building label, not its id', async () => {
      await companyModal.openBuildingsModal({ id: 2, name: 'Rock' }, [{ ...mine, type: 'deepMine', label: 'Deep Mine' }]);

      expect(document.querySelector('.building-name').textContent).toBe('Deep Mine');
      expect(document.querySelector('.building-image').alt).toBe('Deep Mine image');
    });

    test('lists each building of a type with its number, crop, or time left (D-72)', async () => {
      await companyModal.openBuildingsModal(world, [farm]);

      const instances = [...document.querySelectorAll('#buildings-list .building-instance')];
      expect(instances.map(row => row.querySelector('.building-instance-name').textContent)).toEqual(['Farm 1', 'Farm 2']);
      expect(instances.map(row => row.dataset.buildingId)).toEqual(['1', '5']);

      const [built, queued] = instances;
      expect(built.querySelector('.building-instance-select').value).toBe('water');
      expect(built.querySelector('.building-instance-select').disabled).toBe(false);
      expect(built.querySelector('.building-instance-switch').classList.contains('hidden')).toBe(false);
      expect(built.querySelector('.building-instance-switch').textContent).toBe('Switch');
      expect(built.querySelector('.building-instance-status').classList.contains('hidden')).toBe(true);

      expect(queued.querySelector('.building-instance-status').textContent).toBe('Under construction, 7 ticks left');
      expect(queued.querySelector('.building-instance-select').value).toBe('cotton');
      expect(queued.querySelector('.building-instance-select').disabled).toBe(true);
      expect(queued.querySelector('.building-instance-switch').classList.contains('hidden')).toBe(true);
      expect(messages.missingKeys).toEqual([]);
    });

    test('a building\'s Switch sends its own id through set-building-product', async () => {
      mockApi.invoke.mockResolvedValue({ success: true, message: 'Farm at Farm World will make Cotton from tomorrow.' });
      await companyModal.openBuildingsModal(world, [farm]);

      const built = document.querySelector('#buildings-list .building-instance');
      built.querySelector('.building-instance-select').value = 'cotton';
      built.querySelector('.building-instance-switch').click();
      await new Promise(process.nextTick);

      expect(mockApi.invoke).toHaveBeenCalledWith('set-building-product', { buildingId: 1, product: 'cotton' });
      expect(mockContext.addMessage).toHaveBeenCalledWith('Farm at Farm World will make Cotton from tomorrow.');
      expect(document.getElementById('game-modal').classList.contains('visible')).toBe(false);
    });

    test('a full type shows why and no Build button or new-crop picker', async () => {
      const fullFarm = { ...farm, count: 4, canBuild: false, refusal: 'This world already has as many Farm buildings as it can hold (4).' };
      await companyModal.openBuildingsModal(world, [fullFarm]);

      const refusal = document.querySelector('#buildings-list .building-refusal');
      expect(refusal.classList.contains('hidden')).toBe(false);
      expect(refusal.textContent).toBe('This world already has as many Farm buildings as it can hold (4).');
      expect(document.querySelector('#buildings-list .building-build-btn').classList.contains('hidden')).toBe(true);
      expect(document.querySelector('#buildings-list .building-product').classList.contains('hidden')).toBe(true);
    });

    test('calls navigation build handler when build is clicked', async () => {
      window.navigationHandlers = { handleBuild: jest.fn() };

      await companyModal.openBuildingsModal({ id: 2, name: 'Factory World' }, [mine]);
      document.querySelector('#buildings-list .building-build-btn').click();

      expect(window.navigationHandlers.handleBuild).toHaveBeenCalledWith('Mine', 'Mine', undefined);
      expect(document.getElementById('game-modal').classList.contains('visible')).toBe(false);
    });

    describe('product picker for a new building (D-50)', () => {
      const productMine = { ...mine, products: [{ goodName: 'metalOre', label: 'Metal Ore' }] };

      test('building a Farm sends the chosen crop', async () => {
        window.navigationHandlers = { handleBuild: jest.fn() };
        await companyModal.openBuildingsModal(world, [farm]);

        const select = document.querySelector('#buildings-list .building-product-select');
        expect(document.querySelector('#buildings-list .building-product').classList.contains('hidden')).toBe(false);
        expect([...select.options].map(option => option.textContent)).toEqual(['Wheat', 'Water', 'Cotton']);
        expect(select.value).toBe('wheat');
        expect(select.disabled).toBe(false);

        select.value = 'cotton';
        document.querySelector('#buildings-list .building-build-btn').click();
        expect(window.navigationHandlers.handleBuild).toHaveBeenCalledWith('Farm', 'Farm', 'cotton');
      });

      test('without navigation handlers the crop goes in the construct-building request', async () => {
        await companyModal.openBuildingsModal(world, [farm]);
        document.querySelector('#buildings-list .building-build-btn').click();
        expect(mockApi.send).toHaveBeenCalledWith('construct-building', { buildingType: 'Farm', product: 'wheat' });
      });

      test('a one-product building shows what it makes, fixed', async () => {
        await companyModal.openBuildingsModal(world, [productMine]);
        const select = document.querySelector('#buildings-list .building-product-select');

        expect(select.value).toBe('metalOre');
        expect(select.disabled).toBe(true);
      });

      test('a building that makes nothing has no picker', async () => {
        await companyModal.openBuildingsModal({ id: 2, name: 'Factory World' }, [mine]);
        expect(document.querySelector('#buildings-list .building-product').classList.contains('hidden')).toBe(true);
      });
    });

    test('a refused or failed switch is reported in the console', async () => {
      mockApi.invoke.mockResolvedValueOnce({ success: false, reason: 'Farm can\'t make that.' });
      await companyModal.switchBuildingProduct(1, 'gold');
      expect(mockContext.addMessage).toHaveBeenLastCalledWith('Farm can\'t make that.');

      mockApi.invoke.mockRejectedValueOnce(new Error('ipc down'));
      await companyModal.switchBuildingProduct(1, 'cotton');
      expect(mockContext.addMessage).toHaveBeenLastCalledWith('Unable to change what it makes right now.');
    });

    test('falls back to construct-building IPC without navigation handlers', async () => {
      await companyModal.openBuildingsModal({ id: 2, name: 'Factory World' }, [mine]);
      document.querySelector('#buildings-list .building-build-btn').click();

      expect(mockApi.send).toHaveBeenCalledWith('construct-building', 'Mine');
    });

    test('shows a message when nothing can be built', async () => {
      await companyModal.openBuildingsModal({ id: 2, name: 'Rock' }, []);

      expect(document.getElementById('buildings-list').textContent).toBe('No buildings available at this location.');
      expect(mockApi.getGameSettings).not.toHaveBeenCalled();
    });

    test('hides the image when a building has none, and survives a settings error', async () => {
      mockApi.getGameSettings.mockRejectedValue(new Error('settings unavailable'));

      await companyModal.openBuildingsModal({ id: 2, name: 'Rock' }, [{ ...mine, image: '' }]);

      expect(document.querySelector('.building-image').classList.contains('hidden')).toBe(true);
      expect(window.logger.error).toHaveBeenCalled();
      expect(document.querySelectorAll('.building-item')).toHaveLength(1);
    });
  });

  describe('formatBuildingCost', () => {
    test('formats credits only', async () => {
      expect(await companyModal.formatBuildingCost({ buildCost: { credits: 2000 }, goodsCost: [] }, messages.resolve)).toBe('2,000 cr');
    });

    test('formats credits and labelled goods with their local cost', async () => {
      const text = await companyModal.formatBuildingCost({
        buildCost: { credits: 500 },
        goodsCost: [{ goodName: 'refinedMetal', label: 'Refined Metal', quantity: 5 }, { goodName: 'lumber', label: 'Lumber', quantity: 5 }],
        goodsTotal: 1650
      }, messages.resolve);
      expect(text).toBe('500 cr, 5 Refined Metal, 5 Lumber (about 1,650 cr here)');
    });

    test('says how much of the goods cost is imported from the galaxy', async () => {
      const text = await companyModal.formatBuildingCost({
        buildCost: { credits: 500 },
        goodsCost: [{ goodName: 'lumber', label: 'Lumber', quantity: 5 }],
        goodsTotal: 1250,
        goodsImportTotal: 225
      }, messages.resolve);
      expect(text).toBe('500 cr, 5 Lumber (about 1,250 cr, 225 cr of it imported)');
    });

    test('says when the goods cannot be priced', async () => {
      const text = await companyModal.formatBuildingCost({
        buildCost: { credits: 500 },
        goodsCost: [{ goodName: 'lumber', label: 'Lumber', quantity: 5 }],
        goodsTotal: null
      }, messages.resolve);
      expect(text).toBe('500 cr, 5 Lumber (price unknown)');
    });

    test('treats a missing cost as zero credits', async () => {
      expect(await companyModal.formatBuildingCost(undefined, messages.resolve)).toBe('0 cr');
    });
  });

  describe('formatBuildingBenefits', () => {
    test('lists every non-zero effect in display order', async () => {
      const text = await companyModal.formatBuildingBenefits(
        { mining: 5, storage: 1000, bankSavings: 2, cannonBurstOutput: [10, 40], farming: 0 },
        messages.resolve
      );
      expect(text).toBe('Storage +1000 • Cannon Output +40 • Savings Rate +2% • Mining +5');
      expect(messages.missingKeys).toEqual([]);
    });

    test('says so when a building has no effects', async () => {
      expect(await companyModal.formatBuildingBenefits({}, messages.resolve)).toBe('No direct production bonuses');
    });
  });

  describe('getBuildingImageSrc', () => {
    test('prefixes the data directory', () => {
      expect(companyModal.getBuildingImageSrc('images/a.jpg', 'data/x')).toBe('../data/x/images/a.jpg');
    });

    test('returns empty string without an image', () => {
      expect(companyModal.getBuildingImageSrc('', 'data/x')).toBe('');
    });
  });
});
