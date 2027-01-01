(function () {
  // Context set by modalManager.init(): api, resolveMessageText, refreshCompanyManagementButtons,
  // plus the manager's shared loadModal and closeModal.
  let _ctx = {};

  /**
   * Receive the shared modal context. Called by modalManager.init().
   * @param {Object} context - Shared context.
   * @param {Object} context.api - window.api IPC bridge.
   * @param {Function} context.resolveMessageText - Resolve a localized message string.
   * @param {Function} context.refreshCompanyManagementButtons - Refresh company management buttons.
   * @param {Function} context.loadModal - modalManager.loadModal.
   * @param {Function} context.closeModal - modalManager.closeModal.
   * @returns {void}
   * @example
   * window.companyModal.init({ api, resolveMessageText, refreshCompanyManagementButtons, openBuildingsModal, loadModal, closeModal });
   */
  function init(context) {
    _ctx = context || {};
  }

  /**
   * Open company management modal for a selected player-controlled company.
   * Static labels come from the markup's data-message attributes, filled by loadModal.
   * @param {string} companyName - Company name to manage.
   * @returns {Promise<void>}
   * @example
   * await window.companyModal.openCompanyManagementModal('Trade Guild');
   */
  async function openCompanyManagementModal(companyName) {
    const companyManagementTitle = await _ctx.resolveMessageText('company_management.modal_title');

    await _ctx.loadModal(companyManagementTitle, './modals/company-management.html', async () => {
      let selectedCompanyName = companyName;

      document.querySelector('.modal-content')?.classList.add('wide');
      const tabsRoot = document.getElementById('modal-body');
      const setActiveTab = tabName => window.gameHelpers.selectTab(tabsRoot, tabName);

      /**
       * Fill the Dashboard tab (M1.10), or say it couldn't be loaded.
       * @returns {Promise<void>}
       */
      async function renderDashboard() {
        try {
          const dashboard = await _ctx.api.invoke('get-company-dashboard', { companyName: selectedCompanyName });
          if (!dashboard?.success) throw new Error('No dashboard for this company');
          await window.companyDashboard.render(dashboard, _ctx.resolveMessageText);
        } catch (error) {
          window.gameHelpers.logClientError('Error loading the company dashboard:', error);
          const line = document.getElementById('dashboard-average');
          if (line) line.textContent = await _ctx.resolveMessageText('company_dashboard.load_error');
        }
      }

      /**
       * Fill the Worlds tab (M1.8, D-138): each world the company runs and how far away it is. View only; the
       * player goes to a world to change what is built there.
       * @returns {Promise<void>}
       */
      async function renderWorlds() {
        const worldsList = document.getElementById('company-worlds-list');
        if (!worldsList) {
          return;
        }

        let worlds = [];
        let template;
        let emptyKey = 'company_management.worlds.none';
        try {
          const state = await _ctx.api.invoke('get-company-worlds', { companyName: selectedCompanyName });
          worlds = state?.worlds || [];
          template = await window.gameHelpers.loadTemplate('./templates/company-world.html');
        } catch (error) {
          window.gameHelpers.logClientError('Error loading company worlds:', error);
          worlds = [];
          emptyKey = 'company_management.worlds.load_error';
        }

        worldsList.replaceChildren();
        if (worlds.length === 0) {
          const message = document.createElement('p');
          message.textContent = await _ctx.resolveMessageText(emptyKey);
          worldsList.appendChild(message);
          return;
        }

        for (const world of worlds) {
          const wrapper = document.createElement('div');
          wrapper.innerHTML = template;
          const item = wrapper.firstElementChild;
          item.querySelector('.company-world-title').textContent =
            await _ctx.resolveMessageText('company_management.worlds.name', world);
          item.querySelector('.home-world-flag').classList.toggle('hidden', !world.isHome);
          item.querySelector('.company-world-details').textContent =
            await _ctx.resolveMessageText('company_management.worlds.details', {
              systemName: world.systemName,
              value: Number(world.value || 0).toLocaleString(),
              ...world.slots
            });
          const distanceKey = { null: 'unreachable', 0: 'here' }[world.distanceTicks] || 'distance';
          item.querySelector('.company-world-distance').textContent =
            await _ctx.resolveMessageText(`company_management.worlds.${distanceKey}`, { ticks: world.distanceTicks });
          await window.gameHelpers.applyMessageLabels(item, _ctx.resolveMessageText);
          worldsList.appendChild(item);
        }
      }

      /**
       * Render owned fleet entries in company management profile tab.
       * @param {string[]} ships - Owned ship identifiers.
       * @returns {Promise<void>}
       */
      async function renderFleetList(ships) {
        const fleetList = document.getElementById('company-fleet-list');
        if (!fleetList) {
          return;
        }

        fleetList.innerHTML = '';

        if (!Array.isArray(ships) || ships.length === 0) {
          const noShipsMessage = document.createElement('p');
          noShipsMessage.textContent = await _ctx.resolveMessageText('company_management.assets.none_ships');
          fleetList.appendChild(noShipsMessage);
          return;
        }

        for (const shipName of ships) {
          const shipLine = document.createElement('p');
          shipLine.textContent = await _ctx.resolveMessageText('company_management.assets.ship_line', {
            shipName
          });
          fleetList.appendChild(shipLine);
        }
      }

      /**
       * Fill the Credit tab (M1.9): what the company owes, what it may still borrow, what it pays and why (M3.4). The
       * repay controls and the reason for the rate show only while something is owed.
       * @param {Object} [credit] - `credit` from the company state (`describeCredit()` in src/bank.js).
       * @returns {Promise<void>}
       * @example
       * await renderCredit(companyState.credit);
       */
      async function renderCredit(credit) {
        document.getElementById('company-repay-actions')?.classList.toggle('hidden', !(credit?.debt > 0));
        if (!credit) {
          return;
        }
        const rate = `${(credit.weeklyRate * 100).toFixed(1)}%`;
        const values = {
          'company-outstanding-debt': credit.debt.toLocaleString(),
          'company-credit-limit': credit.limit.toLocaleString(),
          'company-credit-available': credit.available.toLocaleString(),
          'company-credit-rating': credit.rating,
          'company-interest-rate': rate,
          'company-weekly-interest': credit.weeklyInterest.toLocaleString()
        };
        for (const [id, text] of Object.entries(values)) {
          const element = document.getElementById(id);
          if (element) {
            element.textContent = text;
          }
        }
        const help = document.getElementById('company-credit-help');
        if (help) {
          help.textContent = await _ctx.resolveMessageText('company_management.loans.help', {
            limitShare: Math.round(credit.limitShare * 100)
          });
        }
        const reason = document.getElementById('company-rate-reason');
        if (reason) {
          reason.classList.toggle('hidden', !(credit.debt > 0));
          reason.textContent = await _ctx.resolveMessageText('company_management.loans.rate_reason', {
            rate,
            // Null when nothing backs the debt
            owedShare: credit.owedShare === null ? '>100' : Math.round(credit.owedShare * 100),
            lentShare: Math.round(credit.lentShare * 100)
          });
        }
      }

      /**
       * Fill the Credit tab's part about solvency (M3.2): how much of what the company owns it owes, what the bank does
       * about too much, and its warning while one stands.
       * @param {Object} [solvency] - `solvency` from the company state (`describeSolvency()` in src/solvency.js).
       * @returns {Promise<void>}
       * @example
       * await renderSolvency(companyState.solvency);
       */
      async function renderSolvency(solvency) {
        const warning = document.getElementById('company-bank-warning');
        warning?.classList.toggle('hidden', !(solvency?.warnings > 0));
        if (!solvency) {
          return;
        }
        const vars = {
          warningShare: Math.round(solvency.warningShare * 100),
          seizureShare: Math.round(solvency.seizureShare * 100)
        };
        const share = document.getElementById('company-debt-share');
        if (share) {
          // Null when the company owns nothing to set the debt against
          share.textContent = `${solvency.share === null ? '>100' : Math.round(solvency.share * 100)}%`;
        }
        const help = document.getElementById('company-solvency-help');
        if (help) {
          help.textContent = await _ctx.resolveMessageText('company_management.loans.debt_share_help', vars);
        }
        if (warning) {
          warning.textContent = await _ctx.resolveMessageText('company_management.loans.bank_warning', vars);
        }
      }

      /**
       * Show the result of an action in the company window's status line and in the game console, so it
       * is seen whichever the player is looking at. Refusals and failures use the error style.
       * @param {string} text - Localized message.
       * @param {boolean} [isError=false] - Whether the action was refused or failed.
       * @returns {void}
       * @example
       * showActionResult('You put 500 cr into Acme.', false);
       */
      function showActionResult(text, isError = false) {
        const status = document.getElementById('company-action-message');
        if (status) {
          status.textContent = text;
          status.classList.toggle('is-error', isError);
          status.classList.remove('hidden');
        }
        _ctx.addMessage(text);
      }

      /**
       * Hide the status line after an action that has nothing to report.
       * @returns {void}
       * @example
       * clearActionResult();
       */
      function clearActionResult() {
        const status = document.getElementById('company-action-message');
        if (status) {
          status.textContent = '';
          status.classList.add('hidden');
        }
      }

      /**
       * Populate modal fields from company management state.
       * @returns {Promise<void>}
       */
      async function refreshCompanyState() {
        const companyState = await _ctx.api.invoke('get-company-management-state', {
          companyName: selectedCompanyName
        });

        if (!companyState) {
          return;
        }

        const previousCompanyName = selectedCompanyName;
        selectedCompanyName = companyState.name || previousCompanyName;

        const companyNameInput = document.getElementById('company-name-input');
        if (companyNameInput) {
          companyNameInput.value = companyState.name;
        }

        const companyDescriptionInput = document.getElementById('company-description-input');
        if (companyDescriptionInput) {
          companyDescriptionInput.value = companyState.description || '';
        }

        const companyValue = document.getElementById('company-value');
        if (companyValue) {
          companyValue.textContent = companyState.value.toLocaleString();
        }

        const companyOverviewTotalValue = document.getElementById('company-overview-total-value');
        if (companyOverviewTotalValue) {
          companyOverviewTotalValue.textContent = companyState.value.toLocaleString();
        }

        const companyCashReserves = document.getElementById('company-cash-reserves');
        if (companyCashReserves) {
          companyCashReserves.textContent = companyState.totalCashReserves.toLocaleString();
        }

        const companyOverviewCashReserves = document.getElementById('company-overview-cash-reserves');
        if (companyOverviewCashReserves) {
          companyOverviewCashReserves.textContent = companyState.totalCashReserves.toLocaleString();
        }

        // Factories stop buying inputs below this (M2.3, D-110); the main process fills in the default.
        const factoryReserveInput = document.getElementById('company-factory-reserve-input');
        if (factoryReserveInput && Number.isFinite(companyState.factoryCashReserve)) {
          factoryReserveInput.value = String(companyState.factoryCashReserve);
        }

        const companySharesIssued = document.getElementById('company-shares-issued');
        if (companySharesIssued) {
          companySharesIssued.textContent = companyState.sharesIssued.toLocaleString();
        }

        const companyDividendRateInput = document.getElementById('company-dividend-rate-input');
        if (companyDividendRateInput) {
          companyDividendRateInput.value = String(companyState.dividendRate);
        }

        await renderDashboard();
        await renderWorlds();
        await renderFleetList(companyState.ships || []);
        await renderCredit(companyState.credit);
        await renderSolvency(companyState.solvency);

        if (typeof _ctx.refreshCompanyManagementButtons === 'function') {
          await _ctx.refreshCompanyManagementButtons();
        }
      }

      /**
       * Handle keyboard navigation across company management tabs.
       * @param {KeyboardEvent} event - Keyboard event from tab button.
       * @param {HTMLButtonElement[]} tabButtons - Ordered tab button list.
       * @param {number} currentIndex - Current tab index.
       */
      function handleCompanyTabKeydown(event, tabButtons, currentIndex) {
        const tabCount = tabButtons.length;
        if (tabCount === 0) {
          return;
        }

        let nextIndex = currentIndex;
        if (event.key === 'ArrowRight') {
          nextIndex = (currentIndex + 1) % tabCount;
        } else if (event.key === 'ArrowLeft') {
          nextIndex = (currentIndex - 1 + tabCount) % tabCount;
        } else if (event.key === 'Home') {
          nextIndex = 0;
        } else if (event.key === 'End') {
          nextIndex = tabCount - 1;
        } else {
          return;
        }

        event.preventDefault();
        const nextTabButton = tabButtons[nextIndex];
        if (!nextTabButton) {
          return;
        }

        nextTabButton.focus();
        setActiveTab(nextTabButton.getAttribute('data-tab'));
      }

      const companyTabButtons = Array.from(document.querySelectorAll('.company-management-tabs [data-tab]'));
      companyTabButtons.forEach((button, index) => {
        button.addEventListener('click', () => {
          setActiveTab(button.getAttribute('data-tab'));
        });

        button.addEventListener('keydown', (event) => {
          handleCompanyTabKeydown(event, companyTabButtons, index);
        });
      });

      const saveCompanyProfileBtn = document.getElementById('save-company-profile-btn');
      if (saveCompanyProfileBtn) {
        saveCompanyProfileBtn.addEventListener('click', async () => {
          const companyNameInput = document.getElementById('company-name-input');
          const companyDescriptionInput = document.getElementById('company-description-input');

          try {
            const result = await _ctx.api.invoke('update-company-profile', {
              currentName: selectedCompanyName,
              name: companyNameInput ? companyNameInput.value : '',
              description: companyDescriptionInput ? companyDescriptionInput.value : ''
            });

            if (result?.success && result.company?.name) {
              // The main process looks companies up by name, so follow a rename.
              selectedCompanyName = result.company.name;
              clearActionResult();
            } else if (result?.success === false && result.message) {
              // The main process already localized why the name was refused.
              showActionResult(result.message, true);
            }
          } catch (error) {
            window.gameHelpers.logClientError('Error saving company profile:', error);
            showActionResult(await _ctx.resolveMessageText('company_management.profile.save_failed'), true);
          }

          await refreshCompanyState();
        });
      }

      const setCompanyDividendBtn = document.getElementById('set-company-dividend-btn');
      if (setCompanyDividendBtn) {
        setCompanyDividendBtn.addEventListener('click', async () => {
          const companyDividendRateInput = document.getElementById('company-dividend-rate-input');
          await _ctx.api.invoke('update-company-dividend-rate', {
            companyName: selectedCompanyName,
            dividendRate: companyDividendRateInput ? companyDividendRateInput.value : ''
          });
          await refreshCompanyState();
        });
      }

      const issueCompanySharesBtn = document.getElementById('issue-company-shares-btn');
      if (issueCompanySharesBtn) {
        issueCompanySharesBtn.addEventListener('click', async () => {
          const companyIssueSharesInput = document.getElementById('company-issue-shares-input');
          await _ctx.api.invoke('issue-company-shares', {
            companyName: selectedCompanyName,
            shares: companyIssueSharesInput ? companyIssueSharesInput.value : ''
          });
          await refreshCompanyState();
        });
      }

      /**
       * Run a money action (invest, borrow, repay) and show its localized result in the console.
       * @param {string} channel - IPC channel.
       * @param {Object} payload - Request fields, besides the company name.
       * @returns {Promise<void>}
       * @example
       * await runMoneyAction('transfer-to-company', { amount: '500' });
       */
      async function runMoneyAction(channel, payload) {
        try {
          const result = await _ctx.api.invoke(channel, { companyName: selectedCompanyName, ...payload });
          if (result?.message) {
            showActionResult(result.message, result.success === false);
          }
        } catch (error) {
          window.gameHelpers.logClientError(`Error running ${channel}:`, error);
          showActionResult(await _ctx.resolveMessageText('company_management.results.request_failed'), true);
        }
        await refreshCompanyState();
      }

      const investBtn = document.getElementById('invest-in-company-btn');
      if (investBtn) {
        investBtn.addEventListener('click', async () => {
          const investInput = document.getElementById('company-invest-amount-input');
          await runMoneyAction('transfer-to-company', { amount: investInput ? investInput.value : '' });
        });
      }

      const factoryReserveBtn = document.getElementById('set-company-factory-reserve-btn');
      if (factoryReserveBtn) {
        factoryReserveBtn.addEventListener('click', async () => {
          const reserveInput = document.getElementById('company-factory-reserve-input');
          await runMoneyAction('set-company-cash-reserve', { amount: reserveInput ? reserveInput.value : '' });
        });
      }

      const borrowBtn = document.getElementById('company-borrow-btn');
      if (borrowBtn) {
        borrowBtn.addEventListener('click', async () => {
          const borrowInput = document.getElementById('company-borrow-amount-input');
          await runMoneyAction('borrow-from-bank', {
            amount: borrowInput ? borrowInput.value : ''
          });
        });
      }

      document.getElementById('company-repay-btn')?.addEventListener('click', async () => {
        const repayInput = document.getElementById('company-repay-amount-input');
        await runMoneyAction('repay-bank', { amount: repayInput ? repayInput.value : '' });
      });

      document.getElementById('company-pay-off-btn')?.addEventListener('click', async () => {
        // The main process pays whatever is owed, so a stale figure on screen can't underpay.
        await runMoneyAction('repay-bank', { payOff: true });
      });

      setActiveTab('dashboard');
      await refreshCompanyState();
    });
  }

  const api = {
    init,
    openCompanyManagementModal
  };

  if (typeof window !== 'undefined') {
    window.companyModal = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
