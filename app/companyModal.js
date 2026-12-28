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
   * @param {Function} context.openBuildingsModal - Open the build menu for one of the company's worlds.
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
      let currentLoans = [];

      /**
       * Switch the active company tab.
       * TODO(M2.4): move to window.gameHelpers.selectTab() (data-tab / data-tab-panel markup), as the Owner
       * Stockpile's tabs do; kept here to leave this modal's markup and keyboard handling untouched.
       * @param {string} tabName - Tab name key.
       */
      function setActiveTab(tabName) {
        const tabNames = ['profile', 'worlds', 'finance', 'loans'];

        tabNames.forEach((name) => {
          const tabButton = document.getElementById(`company-tab-${name}`);
          const tabContent = document.getElementById(`company-tab-content-${name}`);

          if (tabButton) {
            const isActiveTab = name === tabName;
            tabButton.setAttribute('aria-selected', isActiveTab ? 'true' : 'false');
            tabButton.setAttribute('tabindex', isActiveTab ? '0' : '-1');
          }

          if (tabContent) {
            if (name === tabName) {
              tabContent.classList.remove('hidden');
            } else {
              tabContent.classList.add('hidden');
            }
          }
        });
      }

      /**
       * Replace options in a loan selector with current loan data.
       * @param {HTMLSelectElement} selectEl - Select element to populate.
       * @param {Object[]} loans - Loan entries.
       * @returns {Promise<void>}
       */
      async function populateLoanSelect(selectEl, loans) {
        if (!selectEl) {
          return;
        }

        while (selectEl.firstChild) {
          selectEl.removeChild(selectEl.firstChild);
        }
        for (const loan of loans) {
          const option = document.createElement('option');
          option.value = String(loan.id);
          option.textContent = await _ctx.resolveMessageText(
            'company_management.loans.loan_option',
            {
              loanId: loan.id,
              balance: loan.remainingBalance.toLocaleString()
            }
          );
          selectEl.appendChild(option);
        }
      }

      /**
       * Render outstanding loan items in the modal.
       * @param {Object[]} loans - Loan entries.
       * @returns {Promise<void>}
       */
      async function renderLoanList(loans) {
        const loansList = document.getElementById('company-loans-list');
        if (!loansList) {
          return;
        }

        loansList.innerHTML = '';

        if (!Array.isArray(loans) || loans.length === 0) {
          const noLoansMessage = document.createElement('p');
          noLoansMessage.textContent = await _ctx.resolveMessageText('company_management.loans.none_outstanding');
          loansList.appendChild(noLoansMessage);
          return;
        }

        for (const loan of loans) {
          const loanLine = document.createElement('p');
          loanLine.textContent = await _ctx.resolveMessageText('company_management.loans.loan_line', {
            loanId: loan.id,
            principal: loan.principal.toLocaleString(),
            remaining: loan.remainingBalance.toLocaleString(),
            interestRate: loan.interestRate.toFixed(2),
            repaymentRate: loan.repaymentRate.toFixed(2)
          });
          loansList.appendChild(loanLine);
        }
      }

      /**
       * Fill the Worlds tab (M1.8, D-134): each world the company runs, how long an order takes to reach it, the
       * orders on their way, and a button to manage its buildings from here.
       * @returns {Promise<void>}
       */
      async function renderWorlds() {
        const worldsList = document.getElementById('company-worlds-list');
        if (!worldsList) {
          return;
        }

        let state;
        let template;
        try {
          state = await _ctx.api.invoke('get-company-worlds', { companyName: selectedCompanyName });
          template = await window.gameHelpers.loadTemplate('./templates/company-world.html');
        } catch (error) {
          window.gameHelpers.logClientError('Error loading company worlds:', error);
          state = { success: false, reason: await _ctx.resolveMessageText('orders.load_error') };
        }

        worldsList.replaceChildren();
        const worlds = state?.worlds || [];
        if (worlds.length === 0) {
          const message = document.createElement('p');
          message.textContent = state?.reason || await _ctx.resolveMessageText('company_management.worlds.none');
          worldsList.appendChild(message);
          return;
        }

        for (const world of worlds) {
          const wrapper = document.createElement('div');
          wrapper.innerHTML = template;
          const item = wrapper.firstElementChild;
          item.dataset.worldId = String(world.id);
          item.querySelector('.company-world-name').textContent =
            await _ctx.resolveMessageText('company_management.worlds.name', world);
          item.querySelector('.company-world-details').textContent =
            await _ctx.resolveMessageText('company_management.worlds.details', {
              systemName: world.systemName,
              value: Number(world.value || 0).toLocaleString(),
              ...world.slots
            });
          await window.gameHelpers.showTravelAndOrders(item, world, _ctx.resolveMessageText);
          const manageButton = item.querySelector('.company-world-manage');
          manageButton.disabled = world.delayTicks === null;
          manageButton.addEventListener('click', () => _ctx.openBuildingsModal(world));
          worldsList.appendChild(item);
        }
        await window.gameHelpers.applyMessageLabels(worldsList, _ctx.resolveMessageText);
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
       * Fit the loan value field to the chosen action: an amount to pay, the remaining balance (read-only)
       * for paying off in full, or the loan's repayment rate.
       * @param {Object} [options={}] - Options.
       * @param {boolean} [options.clearAmount=false] - Empty the field when switching back to paying an amount.
       * @returns {Promise<void>}
       * @example
       * await syncLoanValueField({ clearAmount: true });
       */
      async function syncLoanValueField({ clearAmount = false } = {}) {
        const action = document.getElementById('company-loan-action-select')?.value || 'pay_amount';
        const label = document.getElementById('company-loan-value-label');
        const input = document.getElementById('company-loan-value-input');
        if (!label || !input) {
          return;
        }
        const loanId = document.getElementById('company-loan-select')?.value;
        const loan = currentLoans.find(entry => String(entry.id) === loanId);

        const labelKey = action === 'set_rate'
          ? 'company_management.loans.repayment_rate'
          : 'company_management.loans.payment_amount';
        label.dataset.message = labelKey;
        label.textContent = await _ctx.resolveMessageText(labelKey);

        input.disabled = action === 'pay_off';
        input.step = action === 'set_rate' ? '0.1' : '1';
        input.min = action === 'set_rate' ? '0' : '1';
        if (action === 'pay_off') {
          input.value = loan ? String(loan.remainingBalance) : '';
        } else if (action === 'set_rate') {
          input.value = loan ? String(loan.repaymentRate) : '';
        } else if (clearAmount) {
          input.value = '';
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

        const companyCreditRating = document.getElementById('company-credit-rating');
        if (companyCreditRating) {
          companyCreditRating.textContent = companyState.creditRating;
        }

        const companyInterestRate = document.getElementById('company-interest-rate');
        if (companyInterestRate) {
          companyInterestRate.textContent = `${companyState.interestRate.toFixed(2)}%`;
        }

        const companyOutstandingDebt = document.getElementById('company-outstanding-debt');
        if (companyOutstandingDebt) {
          companyOutstandingDebt.textContent = companyState.outstandingDebt.toLocaleString();
        }

        await renderWorlds();
        await renderFleetList(companyState.ships || []);
        await renderLoanList(companyState.loans || []);
        currentLoans = companyState.loans || [];
        const loanSelect = document.getElementById('company-loan-select');
        const previousLoanId = loanSelect?.value;
        await populateLoanSelect(loanSelect, currentLoans);
        if (loanSelect && currentLoans.some(loan => String(loan.id) === previousLoanId)) {
          loanSelect.value = previousLoanId;
        }
        document.getElementById('company-loan-actions')?.classList.toggle('hidden', currentLoans.length === 0);
        await syncLoanValueField();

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

      const takeCompanyLoanBtn = document.getElementById('take-company-loan-btn');
      if (takeCompanyLoanBtn) {
        takeCompanyLoanBtn.addEventListener('click', async () => {
          const companyLoanAmountInput = document.getElementById('company-loan-amount-input');
          await runMoneyAction('take-company-loan', {
            amount: companyLoanAmountInput ? companyLoanAmountInput.value : ''
          });
        });
      }

      document.getElementById('company-loan-select')?.addEventListener('change', () => syncLoanValueField());
      document.getElementById('company-loan-action-select')
        ?.addEventListener('change', () => syncLoanValueField({ clearAmount: true }));

      const loanApplyBtn = document.getElementById('company-loan-apply-btn');
      if (loanApplyBtn) {
        loanApplyBtn.addEventListener('click', async () => {
          const loanId = document.getElementById('company-loan-select')?.value || '';
          const action = document.getElementById('company-loan-action-select')?.value;
          const value = document.getElementById('company-loan-value-input')?.value || '';
          if (action === 'set_rate') {
            await runMoneyAction('set-company-loan-repayment-rate', { loanId, repaymentRate: value });
          } else if (action === 'pay_off') {
            // The main process pays whatever remains, so a stale amount on screen can't overpay.
            await runMoneyAction('make-company-loan-payment', { loanId, payOff: true });
          } else {
            await runMoneyAction('make-company-loan-payment', { loanId, amount: value });
          }
        });
      }

      setActiveTab('profile');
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
