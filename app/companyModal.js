(function () {
  // Context set by modalManager.init(): api, resolveMessageText, refreshCompanyManagementButtons,
  // plus the manager's shared loadModal and closeModal.
  let _ctx = {};

  /**
   * Building effect fields shown in the build menu, in display order, with their message keys.
   * `cannonBurstOutput` is a [min, max] pair; the menu shows the max.
   */
  const BUILDING_BENEFITS = [
    ['storage', 'storage'],
    ['energyStorage', 'energy_storage'],
    ['shieldsMaxCharge', 'shield_capacity'],
    ['shieldsChargeRate', 'shield_recharge'],
    ['cannonBurstOutput', 'cannon_output'],
    ['bankSavings', 'savings_rate'],
    ['bankLoans', 'loan_capacity'],
    ['manufactorUnits', 'factory_units'],
    ['farming', 'farming'],
    ['mining', 'mining'],
    ['recycling', 'recycling'],
    ['waterPurification', 'water_purification'],
    ['airPurification', 'air_purification']
  ];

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
   * window.companyModal.init({ api, resolveMessageText, refreshCompanyManagementButtons, loadModal, closeModal });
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
       * @param {string} tabName - Tab name key.
       */
      function setActiveTab(tabName) {
        const tabNames = ['profile', 'finance', 'loans', 'trade-routes'];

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
       * Render owned stellar objects in company management profile tab.
       * @param {Object[]} stellarObjects - Owned stellar object entries.
       * @returns {Promise<void>}
       */
      async function renderOwnedStellarObjects(stellarObjects) {
        const stellarObjectsList = document.getElementById('company-owned-stellar-objects-list');
        if (!stellarObjectsList) {
          return;
        }

        stellarObjectsList.innerHTML = '';

        if (!Array.isArray(stellarObjects) || stellarObjects.length === 0) {
          const noObjectsMessage = document.createElement('p');
          noObjectsMessage.textContent = await _ctx.resolveMessageText('company_management.assets.none_stellar_objects');
          stellarObjectsList.appendChild(noObjectsMessage);
          return;
        }

        for (const stellarObject of stellarObjects) {
          const objectLine = document.createElement('p');
          objectLine.textContent = await _ctx.resolveMessageText('company_management.assets.stellar_object_line', {
            name: stellarObject.name || '',
            className: stellarObject.className || '',
            location: stellarObject.locationName || stellarObject.location || '',
            value: Number(stellarObject.value || 0).toLocaleString()
          });
          stellarObjectsList.appendChild(objectLine);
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

        await renderOwnedStellarObjects(companyState.ownedStellarObjects || []);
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

  /**
   * Format the build cost text shown in the buildings modal: the build credits, then each good with its
   * label, and what those goods cost now, including any imported from the galaxy because this market is short.
   * @param {Object} building - Build option from the main process ({ buildCost, goodsCost, goodsTotal,
   *   goodsImportTotal }).
   * @param {Function} resolveMessageText - Async message resolver.
   * @returns {Promise<string>} Localized build cost string.
   * @example
   * await formatBuildingCost({ buildCost: { credits: 500 }, goodsCost: [{ label: 'Refined Metal', quantity: 10 }], goodsTotal: 920 }, resolveMessageText);
   * // '500 cr, 10 Refined Metal (about 920 cr here)'
   */
  async function formatBuildingCost(building, resolveMessageText) {
    const credits = Number(building?.buildCost?.credits || 0).toLocaleString();
    const goodParts = await Promise.all(
      (building?.goodsCost || []).map(({ label, quantity }) =>
        resolveMessageText('construction.menu.cost_good', { quantity, goodName: label }))
    );

    if (goodParts.length === 0) {
      return resolveMessageText('construction.menu.cost_credits', { credits });
    }
    const goods = goodParts.join(', ');
    if (building.goodsTotal === null || building.goodsTotal === undefined) {
      return resolveMessageText('construction.menu.cost_goods_unavailable', { credits, goods });
    }
    const goodsTotal = Number(building.goodsTotal).toLocaleString();
    if (Number(building.goodsImportTotal) > 0) {
      return resolveMessageText('construction.menu.cost_goods_imported', {
        credits,
        goods,
        goodsTotal,
        importTotal: Number(building.goodsImportTotal).toLocaleString()
      });
    }
    return resolveMessageText('construction.menu.cost_goods_total', { credits, goods, goodsTotal });
  }

  /**
   * Build a short description of what a building provides.
   * @param {Object} buildingData - Building definition data.
   * @param {Function} resolveMessageText - Async message resolver.
   * @returns {Promise<string>} Localized summary of non-zero effects.
   * @example
   * await formatBuildingBenefits({ storage: 1000, mining: 5 }, resolveMessageText); // 'Storage +1000 • Mining +5'
   */
  async function formatBuildingBenefits(buildingData, resolveMessageText) {
    const effects = BUILDING_BENEFITS
      .map(([field, messageKey]) => {
        const raw = buildingData?.[field];
        const amount = Array.isArray(raw) ? Number(raw[1] || 0) : Number(raw || 0);
        return { amount, messageKey };
      })
      .filter(({ amount }) => amount > 0);

    if (effects.length === 0) {
      return resolveMessageText('construction.menu.no_benefits');
    }

    const parts = await Promise.all(effects.map(({ amount, messageKey }) =>
      resolveMessageText(`construction.menu.benefits.${messageKey}`, { amount })));
    return parts.join(' • ');
  }

  /**
   * Resolve image path for building thumbnails.
   * @param {string} imagePath - Relative image path from building data.
   * @param {string} dataDirectory - Configured game data directory.
   * @returns {string} Path suitable for renderer image src.
   * @example
   * getBuildingImageSrc('images/buildings/mine.jpg', 'data/default/en-us'); // '../data/default/en-us/images/buildings/mine.jpg'
   */
  function getBuildingImageSrc(imagePath, dataDirectory) {
    if (!imagePath) {
      return '';
    }
    return `../${dataDirectory}/${imagePath}`;
  }

  /**
   * Fill a product picker with every product a building can make, set to one of them.
   * @param {HTMLSelectElement} select - The picker.
   * @param {{goodName: string, label: string}[]} products - What the building can make.
   * @param {string|null} selected - Good id to select; the first product when missing.
   * @returns {void}
   * @example
   * fillProductOptions(select, building.products, 'wheat');
   */
  function fillProductOptions(select, products, selected) {
    for (const { goodName, label } of products) {
      const option = document.createElement('option');
      option.value = goodName;
      option.textContent = label || goodName;
      select.appendChild(option);
    }
    select.value = selected || products[0].goodName;
  }

  /**
   * Fill a build menu item's picker for what a new building would make (D-50). Shown only for a production
   * building that can still be built here; it can't be changed when there is only one product.
   * @param {HTMLElement} item - The building item from `templates/building-item.html`.
   * @param {Object} building - Build option from the main process (`products`, `canBuild`, ...).
   * @returns {HTMLSelectElement|null} The picker, or null when it isn't shown.
   * @example
   * const productSelect = fillProductPicker(item, building);
   */
  function fillProductPicker(item, building) {
    const products = Array.isArray(building.products) ? building.products : [];
    const productRow = item.querySelector('.building-product');
    const productSelect = item.querySelector('.building-product-select');
    if (products.length === 0 || !building.canBuild || !productRow || !productSelect) {
      return null;
    }
    fillProductOptions(productSelect, products, null);
    productSelect.disabled = products.length < 2;
    productRow.classList.remove('hidden');
    return productSelect;
  }

  /**
   * Build one row for a building of this type at the world (D-72): its name and number, then either the time
   * left to build it or what it makes, with a Switch button when it could make something else.
   * @param {string} template - `templates/building-instance.html`.
   * @param {Object} building - Build option from the main process.
   * @param {Object} instance - One of `building.instances` (`id`, `number`, `product`, `built`, `ticksRemaining`).
   * @param {Function} resolveMessageText - Message resolver.
   * @returns {Promise<HTMLElement>} The row.
   * @example
   * const row = await createInstanceRow(template, building, building.instances[0], resolveMessageText);
   */
  async function createInstanceRow(template, building, instance, resolveMessageText) {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = template;
    const row = wrapper.firstElementChild;
    const label = building.label || building.type;
    row.dataset.buildingId = String(instance.id);
    row.querySelector('.building-instance-name').textContent =
      await resolveMessageText('construction.menu.instance_name', { label, number: instance.number });

    if (!instance.built) {
      const status = row.querySelector('.building-instance-status');
      status.textContent = await resolveMessageText('construction.menu.instance_ticks',
        { ticksRemaining: instance.ticksRemaining });
      status.classList.remove('hidden');
    }

    const products = Array.isArray(building.products) ? building.products : [];
    if (products.length > 0) {
      const productRow = row.querySelector('.building-instance-product');
      const select = row.querySelector('.building-instance-select');
      fillProductOptions(select, products, instance.product);
      select.disabled = !instance.built || products.length < 2;
      productRow.classList.remove('hidden');
      if (instance.built && products.length > 1) {
        const switchButton = row.querySelector('.building-instance-switch');
        switchButton.classList.remove('hidden');
        switchButton.addEventListener('click', () => switchBuildingProduct(instance.id, select.value));
      }
    }
    return row;
  }

  /**
   * Ask the main process to switch what one finished building makes, close the build menu, and show the result
   * in the console.
   * @param {number} buildingId - The building's instance id at this world.
   * @param {string} product - Good id to make from tomorrow.
   * @returns {Promise<void>}
   * @example
   * await switchBuildingProduct(2, 'cotton');
   */
  async function switchBuildingProduct(buildingId, product) {
    _ctx.closeModal();
    try {
      const result = await _ctx.api.invoke('set-building-product', { buildingId, product });
      _ctx.addMessage(result?.success ? result.message : result?.reason);
    } catch (error) {
      window.gameHelpers.logClientError('Error switching building product:', error);
      _ctx.addMessage(await _ctx.resolveMessageText('construction.product_error'));
    }
  }

  /**
   * Open the buildings modal for the current local object.
   * @param {Object} stellarObject - Current docked or landed stellar object.
   * @param {Object[]} buildableBuildings - Buildable building metadata.
   * @returns {Promise<void>}
   * @example
   * await window.companyModal.openBuildingsModal(stellarObject, buildableBuildings);
   */
  async function openBuildingsModal(stellarObject, buildableBuildings = []) {
    const resolveMessageText = _ctx.resolveMessageText;
    const title = await resolveMessageText('construction.menu.modal_title');

    await _ctx.loadModal(title, './modals/buildings.html', async () => {
      const headingEl = document.getElementById('buildings-heading');
      if (headingEl) {
        headingEl.textContent = await resolveMessageText('construction.menu.heading', {
          locationName: stellarObject?.name || ''
        });
      }
      const slotsEl = document.getElementById('buildings-slots');
      if (slotsEl) {
        const slots = stellarObject?.buildingSlots || { used: 0, limit: stellarObject?.buildingLimit || 0 };
        slotsEl.textContent = await resolveMessageText('construction.menu.slots', slots);
      }

      const buildingsList = document.getElementById('buildings-list');
      if (!buildingsList) {
        return;
      }

      buildingsList.innerHTML = '';

      if (!Array.isArray(buildableBuildings) || buildableBuildings.length === 0) {
        const noBuildings = document.createElement('p');
        noBuildings.textContent = await resolveMessageText('construction.menu.none_available');
        buildingsList.appendChild(noBuildings);
        return;
      }

      let dataDirectory = 'data/default/en-us';
      try {
        const settings = await _ctx.api.getGameSettings();
        if (settings?.data_directory) {
          dataDirectory = settings.data_directory;
        }
      } catch (error) {
        window.logger.error('Error loading game settings for building images:', error);
      }

      const buildingItemTemplate = await window.gameHelpers.loadTemplate('./templates/building-item.html');
      const instanceTemplate = await window.gameHelpers.loadTemplate('./templates/building-instance.html');

      for (const building of buildableBuildings) {
        const wrapper = document.createElement('div');
        wrapper.innerHTML = buildingItemTemplate;
        const item = wrapper.firstElementChild;

        item.querySelector('.building-name').textContent = building.label || building.type;
        item.querySelector('.building-cost').textContent = await formatBuildingCost(building, resolveMessageText);
        item.querySelector('.building-benefits').textContent = await formatBuildingBenefits(building.data || {}, resolveMessageText);

        const imageEl = item.querySelector('.building-image');
        const imageSrc = getBuildingImageSrc(building.image, dataDirectory);
        if (imageSrc) {
          imageEl.src = imageSrc;
          imageEl.alt = await resolveMessageText('construction.menu.image_alt', { buildingType: building.label || building.type });
        } else {
          imageEl.classList.add('hidden');
        }

        item.querySelector('.building-count').textContent = await resolveMessageText('construction.menu.type_count', {
          count: building.count || 0,
          max: building.maxPerWorld ?? 1
        });
        const instancesEl = item.querySelector('.building-instances');
        for (const instance of building.instances || []) {
          instancesEl.appendChild(await createInstanceRow(instanceTemplate, building, instance, resolveMessageText));
        }

        const productSelect = fillProductPicker(item, building);
        const buildButton = item.querySelector('.building-build-btn');
        if (building.canBuild) {
          buildButton.classList.remove('hidden');
          buildButton.addEventListener('click', () => {
            _ctx.closeModal();
            const product = productSelect?.value || undefined;
            if (window.navigationHandlers?.handleBuild) {
              window.navigationHandlers.handleBuild(building.type, building.label || building.type, product);
            } else {
              _ctx.api.send('construct-building', product ? { buildingType: building.type, product } : building.type);
            }
          });
        } else if (building.refusal) {
          // The main process says why one more can't be built here: the type or the world is full.
          const refusalEl = item.querySelector('.building-refusal');
          refusalEl.textContent = building.refusal;
          refusalEl.classList.remove('hidden');
        }

        buildingsList.appendChild(item);
      }
    });
  }

  const api = {
    init,
    openCompanyManagementModal,
    openBuildingsModal,
    formatBuildingCost,
    formatBuildingBenefits,
    getBuildingImageSrc,
    fillProductPicker,
    createInstanceRow,
    switchBuildingProduct
  };

  if (typeof window !== 'undefined') {
    window.companyModal = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
