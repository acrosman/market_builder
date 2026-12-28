(function () {
  // Context set by modalManager.init(): api, addMessage, resolveMessageText, updateLocationDisplay,
  // updateShipStatus, plus the manager's shared loadModal, closeModal and openBuildingsModal.
  let _ctx = {};

  /**
   * Receive the shared modal context. Called by modalManager.init().
   * @param {Object} context - Shared context.
   * @param {Object} context.api - window.api IPC bridge.
   * @param {Function} context.addMessage - Display a message in the console.
   * @param {Function} context.resolveMessageText - Resolve a localized message string.
   * @param {Function} context.updateLocationDisplay - Refresh the location display.
   * @param {Function} context.updateShipStatus - Refresh the ship status panel, which shows the player's credits.
   * @param {Function} context.openBuildingsModal - Open the build menu again when the player cancels.
   * @param {Function} context.loadModal - modalManager.loadModal.
   * @param {Function} context.closeModal - modalManager.closeModal.
   * @returns {void}
   * @example
   * window.buildConfirmModal.init({ api, addMessage, resolveMessageText, updateLocationDisplay, updateShipStatus, openBuildingsModal, loadModal, closeModal });
   */
  function init(context) {
    _ctx = context || {};
  }

  /**
   * Format credits for display.
   * @param {number} amount - Whole credits.
   * @returns {string} With thousands separators.
   * @example
   * formatCredits(6408); // '6,408'
   */
  function formatCredits(amount) {
    return Number(amount || 0).toLocaleString();
  }

  /**
   * Show a line of text, or hide it when there is none.
   * @param {string} id - Element id.
   * @param {string|null} text - Text to show.
   * @returns {void}
   * @example
   * showLine('build-confirm-message', result.reason);
   */
  function showLine(id, text) {
    const line = document.getElementById(id);
    line.textContent = text || '';
    line.classList.toggle('hidden', !text);
  }

  /**
   * Ask the player to confirm a build before anything is bought (#70, D-132): each good's local and imported cost,
   * the total, who pays, and when it arrives. Confirming sends the total shown, which the main process never
   * exceeds; if the price has risen, the window shows the new one. Cancelling goes back to the build menu.
   * @param {{worldId: number, buildingType: string, product: (string|undefined)}} request - The build.
   * @returns {Promise<void>}
   * @example
   * await window.modalManager.openBuildConfirmModal({ worldId: 3, buildingType: 'Farm', product: 'cotton' });
   */
  async function openBuildConfirmModal(request) {
    let quote;
    try {
      quote = await _ctx.api.invoke('get-build-quote', request);
    } catch (error) {
      window.gameHelpers.logClientError('Error loading the build quote:', error);
      quote = { success: false, reason: await _ctx.resolveMessageText('orders.load_error') };
    }
    if (!quote?.success) {
      _ctx.closeModal();
      _ctx.addMessage('message:navigation.build_failed', { reason: quote?.reason });
      return;
    }
    await showQuote(request, quote, null);
  }

  /**
   * Fill the table with what the build buys.
   * @param {Object} quote - From `get-build-quote`.
   * @param {Function} resolveMessageText - Message resolver.
   * @returns {Promise<void>}
   * @example
   * await renderCosts(quote, resolveMessageText);
   */
  async function renderCosts(quote, resolveMessageText) {
    const rowTemplate = await window.gameHelpers.loadTemplate('./templates/build-confirm-row.html');
    const none = await resolveMessageText('orders.confirm.none');
    const amount = (credits) => resolveMessageText('orders.confirm.amount', { amount: formatCredits(credits) });
    const part = (units, cost) => (units > 0
      ? resolveMessageText('orders.confirm.part', { units, cost: formatCredits(cost) })
      : none);

    const goodsBody = document.getElementById('build-confirm-goods');
    for (const good of quote.goods) {
      const holder = document.createElement('tbody');
      holder.innerHTML = rowTemplate;
      const row = holder.firstElementChild;
      row.querySelector('.build-confirm-good').textContent =
        await resolveMessageText('orders.confirm.good_name', { quantity: good.quantity, goodName: good.label });
      row.querySelector('.build-confirm-local').textContent = await part(good.localQuantity, good.localTotal);
      row.querySelector('.build-confirm-import').textContent = await part(good.importedQuantity, good.importTotal);
      row.querySelector('.build-confirm-cost').textContent = await amount(good.total);
      goodsBody.appendChild(row);
    }
    document.getElementById('build-confirm-credits').textContent = await amount(quote.buildCredits);
    document.getElementById('build-confirm-total').textContent = await amount(quote.total);
  }

  /**
   * Say who pays: the company, topped up from the player's own credits when it is short.
   * @param {Object} quote - From `get-build-quote`.
   * @param {Function} resolveMessageText - Message resolver.
   * @returns {Promise<void>}
   * @example
   * await renderPayers(quote, resolveMessageText);
   */
  async function renderPayers({ companyName, companyPays, playerPays }, resolveMessageText) {
    showLine('build-confirm-company-pays', companyPays > 0
      ? await resolveMessageText('orders.confirm.company_pays', { companyName, amount: formatCredits(companyPays) })
      : null);
    const playerKey = companyName ? 'orders.confirm.player_pays' : 'orders.confirm.player_pays_all';
    showLine('build-confirm-player-pays', playerPays > 0
      ? await resolveMessageText(playerKey, { companyName, amount: formatCredits(playerPays) })
      : null);
  }

  /**
   * Load the window with a quote.
   * @param {Object} request - The build.
   * @param {Object} quote - From `get-build-quote`.
   * @param {string|null} notice - Why it is being shown again, such as a price rise.
   * @returns {Promise<void>}
   * @example
   * await showQuote(request, result.quote, result.reason);
   */
  async function showQuote(request, quote, notice) {
    const resolveMessageText = _ctx.resolveMessageText;
    const title = await resolveMessageText('orders.confirm.modal_title');

    await _ctx.loadModal(title, './modals/build-confirm.html', async () => {
      document.getElementById('build-confirm-heading').textContent = await resolveMessageText(
        quote.productLabel ? 'orders.confirm.heading_making' : 'orders.confirm.heading',
        { buildingType: quote.buildingLabel, productLabel: quote.productLabel, objectName: quote.worldName });
      showLine('build-confirm-message', notice || quote.reason);
      await renderCosts(quote, resolveMessageText);
      if (quote.affordable) {
        await renderPayers(quote, resolveMessageText);
      }
      document.getElementById('build-confirm-timing').textContent = await resolveMessageText(
        quote.delayTicks > 0 ? 'orders.confirm.ready_remote' : 'orders.confirm.ready_local',
        { buildTicks: quote.buildTicks, ticks: quote.delayTicks, ...quote.arrival });

      const confirmButton = document.getElementById('build-confirm-btn');
      confirmButton.disabled = !quote.affordable;
      confirmButton.addEventListener('click', () => confirmBuild(request, quote));
      document.getElementById('build-cancel-btn')
        .addEventListener('click', () => _ctx.openBuildingsModal({ id: request.worldId }));
    });
  }

  /**
   * Place the build at the total on screen. A refusal stays in the window; a price rise shows the new price.
   * @param {Object} request - The build.
   * @param {Object} quote - The quote the player agreed to.
   * @returns {Promise<void>}
   * @example
   * await confirmBuild(request, quote);
   */
  async function confirmBuild(request, quote) {
    const confirmButton = document.getElementById('build-confirm-btn');
    confirmButton.disabled = true; // a second click would order a second building

    let result;
    try {
      result = await _ctx.api.invoke('place-build-order', { ...request, agreedTotal: quote.total });
    } catch (error) {
      window.gameHelpers.logClientError('Error placing the build order:', error);
      result = { success: false, reason: await _ctx.resolveMessageText('orders.action_error') };
    }

    if (result?.priceRisen && result.quote?.success) {
      await showQuote(request, result.quote, result.reason);
      return;
    }
    if (!result?.success) {
      showLine('build-confirm-message', result?.reason);
      _ctx.addMessage('message:navigation.build_failed', { reason: result?.reason });
      confirmButton.disabled = false;
      return;
    }

    _ctx.closeModal();
    _ctx.addMessage(result.message);
    try {
      await _ctx.updateLocationDisplay();
      // Construction may be paid from the player's own credits.
      await _ctx.updateShipStatus();
    } catch (error) {
      window.gameHelpers.logClientError('Error redrawing after a build:', error);
    }
  }

  const api = { init, openBuildConfirmModal };

  if (typeof window !== 'undefined') {
    window.buildConfirmModal = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
