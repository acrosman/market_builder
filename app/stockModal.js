(function () {
  // Context set by modalManager.init(): api, addMessage, resolveMessageText, updateLocationDisplay,
  // updateShipStatus, plus the manager's shared loadModal and closeModal.
  let _ctx = {};

  /**
   * Receive the shared modal context. Called by modalManager.init().
   * @param {Object} context - Shared context.
   * @param {Object} context.api - window.api IPC bridge.
   * @param {Function} context.addMessage - Display a message in the console.
   * @param {Function} context.resolveMessageText - Resolve a localized message string.
   * @param {Function} context.updateShipStatus - Refresh the ship status panel.
   * @param {Function} context.loadModal - modalManager.loadModal.
   * @param {Function} context.closeModal - modalManager.closeModal.
   * @returns {void}
   * @example
   * window.stockModal.init({ api, addMessage, resolveMessageText, updateShipStatus, loadModal, closeModal });
   */
  function init(context) {
    _ctx = context || {};
  }

  /**
   * Open the company stock modal (M2.2, D-98) at the world the player is docked at or landed on: storage, hold
   * settings, loading and unloading, and which buildings stopped because their market is full; and a Retail tab
   * (M2.4, D-119) with the world's basket and how the last day's was sold. Every action is checked in the main
   * process; this only shows its state and sends requests.
   * @param {Object} stellarObject - The world, from the location state.
   * @returns {Promise<void>}
   * @example
   * await window.stockModal.openStockModal(currentObject);
   */
  async function openStockModal(stellarObject) {
    const resolveMessageText = _ctx.resolveMessageText;
    const title = await resolveMessageText('company_stock.modal_title');

    await _ctx.loadModal(title, './modals/company-stock.html', async () => {
      const modalContent = document.querySelector('.modal-content');
      if (modalContent) {
        modalContent.classList.add('wide');
      }

      let rowTemplate = '';
      let retailTemplate = '';
      try {
        rowTemplate = await window.gameHelpers.loadTemplate('./templates/stock-item.html');
        retailTemplate = await window.gameHelpers.loadTemplate('./templates/retail-item.html');
      } catch (error) {
        window.logger.error('Error loading stock row template:', error);
      }

      const modalRoot = document.querySelector('.stock-modal');
      if (modalRoot) {
        modalRoot.querySelectorAll('[role="tab"][data-tab]').forEach((button) => {
          button.addEventListener('click', () => window.gameHelpers.selectTab(modalRoot, button.dataset.tab));
        });
      }

      /**
       * Show an action's result on the modal's status line and in the console.
       * @param {string} text - Localized result.
       * @param {boolean} isError - True for a refusal.
       * @returns {void}
       */
      function showResult(text, isError) {
        const status = document.getElementById('stock-action-message');
        if (status) {
          status.textContent = text;
          status.classList.toggle('is-error', isError);
          status.classList.remove('hidden');
        }
        _ctx.addMessage(text);
      }

      /**
       * Ask the main process for the panel's state. A refusal or an IPC failure comes back as
       * `{ success: false, reason }`.
       * @returns {Promise<Object>} The state.
       */
      async function fetchState() {
        try {
          const state = await _ctx.api.invoke('get-company-stock');
          if (state) return state;
        } catch (error) {
          window.logger.error('Error loading company stock:', error);
        }
        return { success: false, reason: await resolveMessageText('company_stock.load_error') };
      }

      /**
       * Send one stock action and show its result; on success refresh the ship panel and this modal.
       * @param {string} channel - IPC channel.
       * @param {Object} request - Request payload.
       * @returns {Promise<void>}
       */
      async function runAction(channel, request) {
        let result;
        try {
          result = await _ctx.api.invoke(channel, request);
        } catch (error) {
          window.logger.error(`Error in ${channel}:`, error);
        }
        if (!result) {
          result = { success: false, reason: await resolveMessageText('company_stock.action_error') };
        }
        if (!result.success) {
          showResult(result.reason, true);
          // Redraw from the main process's state, so a refused hold toggle shows its real setting again.
          await render();
          return;
        }
        showResult(result.message, false);
        await _ctx.updateShipStatus();
        await render();
      }

      /**
       * Build one good's row.
       * @param {Object} good - `{ goodName, label, stock, held, companyCargo, playerCargo }`.
       * @returns {HTMLElement|null} The row, or null without a template.
       */
      function buildRow(good) {
        if (!rowTemplate) return null;
        const wrapper = document.createElement('div');
        wrapper.innerHTML = rowTemplate;
        const row = wrapper.firstElementChild;
        row.dataset.good = good.goodName;
        row.querySelector('.stock-good').textContent = good.label;
        row.querySelector('.stock-units').textContent = String(good.stock);
        row.querySelector('.stock-company-cargo').textContent = String(good.companyCargo);
        row.querySelector('.stock-player-cargo').textContent = String(good.playerCargo);

        const hold = row.querySelector('.stock-hold');
        hold.checked = good.held;
        hold.addEventListener('change', () => runAction('set-stock-hold', { goodName: good.goodName, held: hold.checked }));

        const quantityInput = row.querySelector('.stock-quantity');
        const quantity = () => Number(quantityInput.value);
        const buttons = [
          ['.stock-load', good.stock, () => runAction('load-company-stock', { goodName: good.goodName, quantity: quantity() })],
          ['.stock-unload', good.companyCargo, () => runAction('unload-to-company-stock',
            { goodName: good.goodName, quantity: quantity(), source: 'company' })],
          ['.stock-invest', good.playerCargo, () => runAction('unload-to-company-stock',
            { goodName: good.goodName, quantity: quantity(), source: 'player' })]
        ];
        for (const [selector, available, onClick] of buttons) {
          const button = row.querySelector(selector);
          button.disabled = !(available > 0);
          button.addEventListener('click', onClick);
        }
        return row;
      }

      /**
       * Fill the Retail tab (M2.4, D-119): one row per basket good with today's demand and the last day's sales,
       * and one line per Retail Center.
       * @param {Object} retail - `state.retail` from the main process.
       * @returns {Promise<void>}
       */
      async function renderRetail(retail) {
        if (!retail) return;
        document.getElementById('retail-help').textContent = await resolveMessageText('company_stock.retail.help', {
          share: retail.sharePercent
        });
        const goodsDiv = document.getElementById('retail-goods');
        goodsDiv.innerHTML = '';
        for (const good of retail.goods || []) {
          if (!retailTemplate) break;
          const wrapper = document.createElement('div');
          wrapper.innerHTML = retailTemplate;
          const row = wrapper.firstElementChild;
          row.dataset.good = good.goodName;
          row.querySelector('.retail-tier').textContent = await resolveMessageText(`company_stock.retail.tiers.${good.tier}`);
          row.querySelector('.retail-good').textContent = good.label;
          row.querySelector('.retail-today').textContent = String(good.today);
          row.querySelector('.retail-centers').textContent = retail.hasLastDay ? String(good.centers) : '';
          row.querySelector('.retail-builtin').textContent = retail.hasLastDay ? String(good.builtIn) : '';
          row.querySelector('.retail-short').textContent = retail.hasLastDay ? String(good.short) : '';
          goodsDiv.appendChild(row);
        }
        document.getElementById('retail-no-day').classList.toggle('hidden', retail.hasLastDay);
        document.getElementById('retail-day-note').classList.toggle('hidden', !retail.hasLastDay);

        const centersList = document.getElementById('retail-centers');
        centersList.innerHTML = '';
        for (const center of retail.centers || []) {
          const item = document.createElement('li');
          item.textContent = await resolveMessageText('company_stock.retail.center_line', center);
          centersList.appendChild(item);
        }
        document.getElementById('retail-no-centers').classList.toggle('hidden', retail.centerCount > 0);
      }

      /**
       * Fill the modal from the main process's state.
       * @returns {Promise<void>}
       */
      async function render() {
        const state = await fetchState();
        if (!state.success) {
          showResult(state.reason, true);
          return;
        }

        document.getElementById('stock-heading').textContent = await resolveMessageText('company_stock.heading', {
          companyName: state.companyName, objectName: state.objectName || stellarObject?.name || ''
        });
        document.getElementById('stock-capacity').textContent = await resolveMessageText('company_stock.capacity', {
          used: state.used, capacity: state.capacity
        });
        document.getElementById('stock-cargo-space').textContent = await resolveMessageText('company_stock.cargo_space', {
          free: Number(state.cargoSpaceLeft || 0).toFixed(2)
        });

        const goodsDiv = document.getElementById('stock-goods');
        goodsDiv.innerHTML = '';
        for (const good of state.goods || []) {
          const row = buildRow(good);
          if (row) goodsDiv.appendChild(row);
        }
        await window.gameHelpers.applyMessageLabels(goodsDiv, resolveMessageText);
        document.getElementById('stock-empty').classList.toggle('hidden', state.used > 0);

        const buildingsList = document.getElementById('stock-buildings');
        buildingsList.innerHTML = '';
        for (const building of state.buildings || []) {
          const item = document.createElement('li');
          const vars = { buildingType: building.label, buildingId: building.id, productLabel: building.productLabel };
          item.textContent = await resolveMessageText(
            `company_stock.${building.mothballed ? 'mothballed' : building.marketFull ? 'market_full' : 'building_line'}`, vars);
          item.classList.toggle('market-full', building.marketFull);
          buildingsList.appendChild(item);
        }
        await renderRetail(state.retail);
      }

      await render();
    });
  }

  const api = {
    init,
    openStockModal
  };

  if (typeof window !== 'undefined') {
    window.stockModal = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
