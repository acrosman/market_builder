const modalManager = require('./modalManager');
const companyModal = require('./companyModal');
const companyDashboard = require('./companyDashboard');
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
      outstandingDebt: 40000,
      credit: {
        debt: 40000, collateral: 240000, limit: 120000, limitShare: 0.5, available: 80000, rating: 'AA',
        weeklyRate: 0.0152, weeklyInterest: 608, owedShare: 1 / 6, lentShare: 0.12
      },
      solvency: { debt: 40000, value: 250000, share: 0.16, warningShare: 0.65, seizureShare: 0.75, inTrouble: false, atRisk: false, warnings: 0 },
      ships: ['Freighter'],
      ...overrides
    };
  }

  /**
   * A dashboard as get-company-dashboard returns it, for a company with nothing running.
   * @param {Object} [overrides={}] - Fields to replace.
   * @returns {Object} Reply.
   */
  function createDashboard(overrides = {}) {
    return {
      success: true, cash: 30000, debt: 40000, netWorth: 500000, week: { cashChange: 1200, netWorthChange: -300 },
      average: { days: 0, sales: 0, inputs: 0, upkeep: 0, interest: 0, net: 0 }, worlds: [], attention: [],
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
      if (channel === 'get-company-dashboard') return createDashboard();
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
    window.companyDashboard = companyDashboard;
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
      expect(document.getElementById('company-overview-total-value').textContent).toBe('500,000');
      expect(document.getElementById('company-overview-cash-reserves').textContent).toBe('30,000');
      expect(document.getElementById('company-fleet-list').textContent).toContain('Freighter');
      expect(document.getElementById('company-repay-actions').classList.contains('hidden')).toBe(false);
      expect(mockContext.refreshCompanyManagementButtons).toHaveBeenCalled();
      expect(messages.missingKeys).toEqual([]);
    });

    test('fills static labels from the markup data-message attributes', async () => {
      mockCompanyApi(createCompanyState());

      await companyModal.openCompanyManagementModal('Trade Guild');

      expect(document.getElementById('company-tab-profile').textContent).toBe('Profile');
      expect(document.getElementById('company-tab-worlds').textContent).toBe('Worlds');
      expect(document.getElementById('save-company-profile-btn').textContent).toBe('Save Profile');
      expect(document.getElementById('company-borrow-btn').textContent).not.toBe('');
      expect(messages.missingKeys).toEqual([]);
    });

    test('shows empty-state lines when the company owns nothing, and no repay controls when it owes nothing', async () => {
      mockCompanyApi(createCompanyState({ ships: [], credit: { ...createCompanyState().credit, debt: 0, weeklyInterest: 0 } }));

      await companyModal.openCompanyManagementModal('Trade Guild');

      expect(document.getElementById('company-worlds-list').textContent).toBe('This company owns no worlds.');
      expect(document.getElementById('company-fleet-list').textContent).toBe('No ships owned.');
      expect(document.getElementById('company-repay-actions').classList.contains('hidden')).toBe(true);
    });

    test('leaves fields empty when the company state is unavailable', async () => {
      mockCompanyApi(null);

      await companyModal.openCompanyManagementModal('Missing Co');

      expect(document.getElementById('company-name-input').value).toBe('');
      expect(mockContext.refreshCompanyManagementButtons).not.toHaveBeenCalled();
      expect(document.getElementById('game-modal').classList.contains('visible')).toBe(true);
    });

    test('opens on the dashboard and switches tabs on click (M1.10)', async () => {
      mockCompanyApi(createCompanyState());

      await companyModal.openCompanyManagementModal('Trade Guild');

      expect(document.getElementById('company-tab-content-dashboard').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('company-tab-content-credit').classList.contains('hidden')).toBe(true);

      document.getElementById('company-tab-credit').click();

      expect(document.getElementById('company-tab-content-credit').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('company-tab-content-dashboard').classList.contains('hidden')).toBe(true);
      expect(document.getElementById('company-tab-credit').getAttribute('aria-selected')).toBe('true');
    });

    test('arrow keys move between tabs and wrap around', async () => {
      mockCompanyApi(createCompanyState());

      await companyModal.openCompanyManagementModal('Trade Guild');

      const dashboardTab = document.getElementById('company-tab-dashboard');
      dashboardTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));

      expect(document.getElementById('company-tab-content-credit').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('company-tab-credit').getAttribute('tabindex')).toBe('0');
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
      expect(document.getElementById('company-tab-credit').getAttribute('aria-selected')).toBe('true');

      financeTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      expect(document.getElementById('company-tab-dashboard').getAttribute('aria-selected')).toBe('true');

      financeTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      expect(document.getElementById('company-tab-credit').getAttribute('aria-selected')).toBe('true');

      financeTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      expect(document.getElementById('company-tab-credit').getAttribute('aria-selected')).toBe('true');
    });

    test.each([
      ['set-company-dividend-btn', 'company-dividend-rate-input', '4', 'update-company-dividend-rate', { dividendRate: '4' }],
      ['issue-company-shares-btn', 'company-issue-shares-input', '100', 'issue-company-shares', { shares: '100' }],
      ['company-borrow-btn', 'company-borrow-amount-input', '9000', 'borrow-from-bank', { amount: '9000' }]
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
      document.getElementById('company-borrow-btn').click();
      await flush();

      expect(mockApi.invoke).toHaveBeenCalledWith('borrow-from-bank', expect.objectContaining({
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
        if (channel === 'borrow-from-bank') {
          return { success: false, reason: 'bank_reserves_short', message: 'The bank can lend at most 10 cr right now.' };
        }
        if (channel === 'get-company-management-state') return createCompanyState();
        return { success: true };
      });

      document.getElementById('company-borrow-btn').click();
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

    describe('Dashboard tab (M1.10)', () => {
      const text = (id) => document.getElementById(id).textContent;

      test('is filled from the main process, and asks again after an action', async () => {
        mockCompanyApi(createCompanyState());
        await companyModal.openCompanyManagementModal('Trade Guild');
        expect(mockApi.invoke).toHaveBeenCalledWith('get-company-dashboard', { companyName: 'Trade Guild' });
        expect(text('dashboard-cash')).toContain('30,000');
        expect(messages.missingKeys).toEqual([]);

        mockApi.invoke.mockClear();
        document.getElementById('invest-in-company-btn').click();
        await flush();
        expect(mockApi.invoke).toHaveBeenCalledWith('get-company-dashboard', { companyName: 'Trade Guild' });
      });

      test('says so when it can\'t be loaded, and the rest of the window still fills', async () => {
        mockApi.invoke.mockImplementation(async (channel) => {
          if (channel === 'get-company-management-state') return createCompanyState();
          if (channel === 'get-company-dashboard') throw new Error('ipc down');
          return { success: true };
        });
        await companyModal.openCompanyManagementModal('Trade Guild');
        expect(text('dashboard-average')).toBe('The dashboard could not be loaded.');
        expect(text('company-credit-rating')).toBe('AA');
      });
    });

    test('the dividend and share controls stay hidden until the stock market (D-149)', async () => {
      mockCompanyApi(createCompanyState());
      await companyModal.openCompanyManagementModal('Trade Guild');
      const section = document.getElementById('company-shares-section');
      expect(section.classList.contains('hidden')).toBe(true);
      expect(section.contains(document.getElementById('set-company-dividend-btn'))).toBe(true);
      expect(section.contains(document.getElementById('issue-company-shares-btn'))).toBe(true);
    });

    describe('Credit tab (M1.9)', () => {
      const text = (id) => document.getElementById(id).textContent;

      test('shows the credit line, with the limit rule spelled out', async () => {
        mockCompanyApi(createCompanyState());
        await companyModal.openCompanyManagementModal('Trade Guild');
        expect(text('company-tab-credit')).toBe('Credit');
        expect(text('company-outstanding-debt')).toBe('40,000');
        expect(text('company-credit-limit')).toBe('120,000');
        expect(text('company-credit-available')).toBe('80,000');
        expect(text('company-credit-rating')).toBe('AA');
        expect(text('company-interest-rate')).toBe('1.5%');
        expect(text('company-weekly-interest')).toBe('608');
        expect(text('company-rate-reason'))
          .toBe('1.5% a week: you owe 17% of your worlds, buildings and stock, and the bank has lent 12% of its money.');
        expect(text('company-credit-help')).toContain('up to 50% of the value of your worlds');
        expect(messages.missingKeys).toEqual([]);
      });

      test('says why the rate is what it is only while something is owed (M3.4)', async () => {
        const reason = () => document.getElementById('company-rate-reason');
        const { credit } = createCompanyState();
        mockCompanyApi(createCompanyState({ credit: { ...credit, debt: 0, owedShare: 0 } }));
        await companyModal.openCompanyManagementModal('Trade Guild');
        expect(reason().classList.contains('hidden')).toBe(true);

        mockCompanyApi(createCompanyState({ credit: { ...credit, owedShare: null } }));
        await companyModal.openCompanyManagementModal('Trade Guild');
        expect(reason().classList.contains('hidden')).toBe(false);
        expect(reason().textContent).toContain('you owe >100% of');
      });

      test('shows how much of what it owns the company owes, and the bank\'s warning only while one stands (M3.2)', async () => {
        const isHidden = () => document.getElementById('company-bank-warning').classList.contains('hidden');
        mockCompanyApi(createCompanyState());
        await companyModal.openCompanyManagementModal('Trade Guild');
        expect(text('company-debt-share')).toBe('16%');
        expect(text('company-solvency-help')).toContain('Above 65% of all assets, including cash, the bank warns you.');
        expect(text('company-solvency-help')).toContain('Above 75%, a missed payment costs you worlds.');
        expect(isHidden()).toBe(true);

        const solvency = { ...createCompanyState().solvency, share: 0.812, inTrouble: true, atRisk: true, warnings: 1 };
        mockCompanyApi(createCompanyState({ solvency }));
        await companyModal.openCompanyManagementModal('Trade Guild');
        expect(text('company-debt-share')).toBe('81%');
        expect(isHidden()).toBe(false);
        expect(text('company-bank-warning')).toContain('you owe more than 65% of all assets');

        mockCompanyApi(createCompanyState({ solvency: { ...solvency, share: null } }));
        await companyModal.openCompanyManagementModal('Trade Guild');
        expect(text('company-debt-share')).toBe('>100%');
        expect(messages.missingKeys).toEqual([]);
      });

      test('repaying sends the amount, then refreshes', async () => {
        mockCompanyApi(createCompanyState());
        await companyModal.openCompanyManagementModal('Trade Guild');
        mockApi.invoke.mockClear();
        document.getElementById('company-repay-amount-input').value = '500';
        document.getElementById('company-repay-btn').click();
        await flush();

        expect(mockApi.invoke).toHaveBeenCalledWith('repay-bank', { companyName: 'Trade Guild', amount: '500' });
        expect(mockApi.invoke).toHaveBeenCalledWith('get-company-management-state', { companyName: 'Trade Guild' });
      });

      test('paying off asks the main process to pay whatever is owed', async () => {
        mockCompanyApi(createCompanyState());
        await companyModal.openCompanyManagementModal('Trade Guild');
        document.getElementById('company-pay-off-btn').click();
        await flush();

        expect(mockApi.invoke).toHaveBeenCalledWith('repay-bank', { companyName: 'Trade Guild', payOff: true });
      });
    });
  });

  describe('Worlds tab (M1.8, D-138)', () => {
    const world = {
      id: 10, name: 'Harvest', className: 'Farm World', systemName: 'Helios', value: 240000,
      slots: { used: 3, limit: 36 }, distanceTicks: 17
    };

    /**
     * Open the company window with get-company-worlds answering as given.
     * @param {*} answer - What the channel resolves to, or an Error to reject with.
     * @returns {Promise<HTMLElement>} The worlds list.
     */
    async function openWith(answer) {
      mockApi.invoke.mockImplementation(async (channel) => {
        if (channel === 'get-company-management-state') return createCompanyState();
        if (channel === 'get-company-worlds' && answer instanceof Error) throw answer;
        return answer;
      });
      await companyModal.openCompanyManagementModal('Trade Guild');
      return document.getElementById('company-worlds-list');
    }

    test('shows each world and how far away it is, with nothing to change there', async () => {
      const list = await openWith({
        worlds: [{ ...world, isHome: true }, { ...world, id: 11, distanceTicks: 0 }, { ...world, id: 12, distanceTicks: null }]
      });

      expect(mockApi.invoke).toHaveBeenCalledWith('get-company-worlds', { companyName: 'Trade Guild' });
      expect(list.querySelector('.company-world-title').textContent).toBe('Harvest (Farm World)');
      const flags = [...list.querySelectorAll('.home-world-flag')];
      expect(flags[0].textContent).toBe('Home world');
      expect(flags.map(flag => flag.classList.contains('hidden'))).toEqual([false, true, true]);
      expect(list.querySelector('.company-world-details').textContent)
        .toBe('System: Helios | Value: 240,000 cr | Buildings: 3 of 36');
      expect([...list.querySelectorAll('.company-world-distance')].map(line => line.textContent)).toEqual([
        '17 ticks away by the shortest route.', 'In this system.', 'No route reaches this world.'
      ]);
      expect(list.querySelectorAll('button, select, input')).toHaveLength(0);
      expect(messages.missingKeys).toEqual([]);
    });

    test('says so when the worlds can\'t be loaded', async () => {
      expect((await openWith(new Error('ipc down'))).textContent).toBe('The list of worlds could not be loaded.');
    });
  });
});
