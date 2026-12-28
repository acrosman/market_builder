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
      expect(document.getElementById('company-tab-worlds').textContent).toBe('Worlds');
      expect(document.getElementById('save-company-profile-btn').textContent).toBe('Save Profile');
      expect(document.getElementById('take-company-loan-btn').textContent).not.toBe('');
      expect(messages.missingKeys).toEqual([]);
    });

    test('shows empty-state lines when the company owns nothing and has no loans', async () => {
      mockCompanyApi(createCompanyState({ ships: [], loans: [] }));

      await companyModal.openCompanyManagementModal('Trade Guild');

      expect(document.getElementById('company-worlds-list').textContent).toBe('This company owns no worlds.');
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

      expect(document.getElementById('company-tab-content-loans').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('company-tab-loans').getAttribute('tabindex')).toBe('0');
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
      expect(document.getElementById('company-tab-loans').getAttribute('aria-selected')).toBe('true');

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

    test('the factory cash reserve shows the company\'s figure, and Set Reserve sends a new one (M2.3, D-110)', async () => {
      mockCompanyApi(createCompanyState({ factoryCashReserve: 1000 }));
      await companyModal.openCompanyManagementModal('Trade Guild');
      const input = document.getElementById('company-factory-reserve-input');
      expect(input.value).toBe('1000');
      expect(document.getElementById('company-factory-reserve-label').textContent).toBe('Factory Cash Reserve:');
      mockApi.invoke.mockImplementation(async (channel) => {
        if (channel === 'set-company-cash-reserve') {
          return { success: true, message: 'Trade Guild\'s factories will keep 2500 cr back when buying inputs.' };
        }
        if (channel === 'get-company-management-state') return createCompanyState({ factoryCashReserve: 2500 });
        return { success: true };
      });

      input.value = '2500';
      document.getElementById('set-company-factory-reserve-btn').click();
      await flush();

      expect(mockApi.invoke).toHaveBeenCalledWith('set-company-cash-reserve', { companyName: 'Trade Guild', amount: '2500' });
      expectStatus('Trade Guild\'s factories will keep 2500 cr back when buying inputs.', false);
      expect(input.value).toBe('2500');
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

  describe('Worlds tab (M1.8, D-134)', () => {
    const world = {
      id: 10, name: 'Harvest', className: 'Farm World', systemName: 'Helios', value: 240000,
      slots: { used: 3, limit: 36 }, delayTicks: 17, arrival: { dayOfWeek: 2, week: 1 },
      orders: [{ id: 1, text: 'Build Farm (Cotton), 1,195 cr held. Arrives Day 2, Week 1 (17 ticks).' }]
    };

    /**
     * Open the company window with get-company-worlds answering as given.
     * @param {*} answer - What the channel resolves to, or an Error to reject with.
     * @returns {Promise<HTMLElement>} The worlds list.
     */
    async function openWith(answer) {
      mockApi.invoke.mockImplementation(async (channel) => {
        if (channel === 'get-company-management-state') return createCompanyState();
        if (channel === 'get-company-worlds') {
          if (answer instanceof Error) throw answer;
          return answer;
        }
        return { success: false, reason: 'not here' };
      });
      await companyModal.openCompanyManagementModal('Trade Guild');
      return document.getElementById('company-worlds-list');
    }

    test('shows each world, its travel time and the orders on their way to it', async () => {
      const list = await openWith({ success: true, worlds: [world, { ...world, id: 11, delayTicks: 0, orders: [] }] });

      expect(mockApi.invoke).toHaveBeenCalledWith('get-company-worlds', { companyName: 'Trade Guild' });
      const [far, near] = list.querySelectorAll('.company-world');
      expect(far.querySelector('.company-world-name').textContent).toBe('Harvest (Farm World)');
      expect(far.querySelector('.company-world-details').textContent)
        .toBe('System: Helios | Value: 240,000 cr | Buildings: 3 of 36');
      expect(far.querySelector('.world-travel').textContent).toBe('Orders from here take 17 ticks and arrive Day 2, Week 1.');
      expect(far.querySelector('.world-orders').classList.contains('hidden')).toBe(false);
      expect([...far.querySelectorAll('.world-orders-list li')].map(line => line.textContent)).toEqual([world.orders[0].text]);
      expect(near.querySelector('.world-travel').textContent).toBe('In this system: orders take effect at once.');
      expect(near.querySelector('.world-orders').classList.contains('hidden')).toBe(true);
      expect(near.querySelector('.company-world-manage').textContent).toBe('Manage Buildings');
      expect(messages.missingKeys).toEqual([]);
    });

    test('Manage Buildings opens the build menu for that world', async () => {
      const list = await openWith({ success: true, worlds: [world] });
      list.querySelector('.company-world-manage').click();
      await flush();
      expect(mockApi.invoke).toHaveBeenCalledWith('get-build-menu', { worldId: 10 });
    });

    test('a world no route reaches can\'t be managed', async () => {
      const list = await openWith({ success: true, worlds: [{ ...world, delayTicks: null, arrival: null }] });
      expect(list.querySelector('.world-travel').textContent).toContain('No route reaches this world');
      expect(list.querySelector('.company-world-manage').disabled).toBe(true);
    });

    test('says so when the worlds can\'t be loaded', async () => {
      expect((await openWith(new Error('ipc down'))).textContent).toBe('Unable to load that right now.');
    });
  });
});
