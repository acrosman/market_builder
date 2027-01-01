(function () {
  // Context set by modalManager.init(): api, addMessage, resolveMessageText, updateLocationDisplay,
  // updateShipStatus, refreshCompanyManagementButtons, plus the manager's shared loadModal and closeModal.
  let _ctx = {};

  /**
   * Receive the shared modal context. Called by modalManager.init().
   * @param {Object} context - Shared context.
   * @returns {void}
   * @example
   * window.buyWorldModal.init({ api, addMessage, resolveMessageText, updateLocationDisplay, updateShipStatus, loadModal, closeModal });
   */
  function init(context) {
    _ctx = context || {};
  }

  /**
   * Format a whole number for display.
   * @param {number} amount - Whole number.
   * @returns {string} With thousands separators.
   * @example
   * formatNumber(48200); // '48,200'
   */
  function formatNumber(amount) {
    return Number(amount || 0).toLocaleString();
  }

  /**
   * Show a line of the window, or hide it.
   * @param {string} id - Element id.
   * @param {string|null} text - Text to show; nothing hides the line.
   * @returns {void}
   * @example
   * showText('buy-world-message', result.reason);
   */
  function showText(id, text) {
    const line = document.getElementById(id);
    line.textContent = text || '';
    line.classList.toggle('hidden', !text);
  }

  /**
   * Ask the main process, turning a failed call into a refusal the window can show.
   * @param {string} channel - Invoke channel.
   * @param {Object} [request] - What to send.
   * @param {string} [errorKey='acquisition.error'] - Message for a call that fails.
   * @returns {Promise<Object>} The answer, or `{ success: false, reason }`.
   * @example
   * const offer = await ask('get-world-offer');
   */
  async function ask(channel, request, errorKey = 'acquisition.error') {
    try {
      return await _ctx.api.invoke(channel, request);
    } catch (error) {
      window.gameHelpers.logClientError(`Error calling ${channel}:`, error);
      return { success: false, reason: await _ctx.resolveMessageText(errorKey) };
    }
  }

  /**
   * Fill the window from an offer: the world, who pays what, the loan, and the cash left to build with.
   * @param {Object} offer - From `get-world-offer`.
   * @returns {Promise<void>}
   * @example
   * await renderOffer(offer);
   */
  async function renderOffer(offer) {
    const { companyName, affordable } = offer;
    const say = (key, vars) => _ctx.resolveMessageText(`acquisition.${key}`, vars);
    const sayIf = (shown, key, vars) => (shown ? say(key, vars) : null);

    showText('buy-world-heading', await say('heading', { worldName: offer.worldName, price: formatNumber(offer.price) }));
    showText('buy-world-details', await say(offer.population > 0 ? 'details' : 'no_people', {
      className: offer.className,
      population: formatNumber(offer.population),
      wallet: formatNumber(offer.wallet),
      used: offer.slots.used,
      limit: offer.slots.limit
    }));
    showText('buy-world-no-market', await sayIf(!offer.hasMarket, 'no_market'));
    showText('buy-world-company-pays', await sayIf(affordable && offer.companyPays > 0, 'company_pays',
      { companyName, amount: formatNumber(offer.companyPays) }));
    showText('buy-world-player-pays', await sayIf(affordable && offer.investorPays > 0, 'player_pays',
      { amount: formatNumber(offer.investorPays) }));
    showText('buy-world-borrows', await sayIf(affordable && offer.borrows > 0, 'borrows', {
      companyName,
      amount: formatNumber(offer.borrows),
      debt: formatNumber(offer.debtAfter),
      rating: offer.rating,
      interest: formatNumber(offer.weeklyInterest)
    }));
    showText('buy-world-cash-after', await sayIf(affordable, 'cash_after',
      { companyName, cash: formatNumber(offer.cashAfter), credit: formatNumber(offer.creditAfter) }));
    showText('buy-world-reserve', await sayIf(Boolean(offer.reserveWarning), 'reserve_warning',
      { reserve: formatNumber(offer.reserveWarning?.reserve) }));
    const { before = 0, after = 0 } = offer.administration || {};
    showText('buy-world-administration', await sayIf(after > 0, 'administration',
      { companyName, before: formatNumber(before), after: formatNumber(after) }));
    showText('buy-world-needs', await sayIf(offer.buildingsNeeded > 0, offer.buildingsNeeded === 1 ? 'building_needed' : 'buildings_needed',
      { buildings: offer.buildingsNeeded, weeks: offer.graceWeeks }));
    showText('buy-world-seller', await sayIf(offer.population > 0, 'seller'));
  }

  /**
   * Load the window with an offer.
   * @param {Object} offer - From `get-world-offer`.
   * @param {string|null} [notice=null] - Why it is shown again, such as a changed price.
   * @returns {Promise<void>}
   * @example
   * await showOffer(result.offer, result.reason);
   */
  async function showOffer(offer, notice = null) {
    const title = await _ctx.resolveMessageText('acquisition.modal_title');
    await _ctx.loadModal(title, './modals/buy-world.html', async () => {
      showText('buy-world-message', notice || offer.reason);
      await renderOffer(offer);
      const buyButton = document.getElementById('buy-world-btn');
      buyButton.disabled = !offer.affordable;
      buyButton.addEventListener('click', () => buy(offer));
      document.getElementById('buy-world-cancel-btn').addEventListener('click', () => _ctx.closeModal());
    });
  }

  /**
   * Open the purchase window for the world the ship is at (M3.1). Nothing is paid until the player confirms.
   * @returns {Promise<void>}
   * @example
   * await window.modalManager.openBuyWorldModal();
   */
  async function openBuyWorldModal() {
    const offer = await ask('get-world-offer');
    if (!offer?.success) {
      _ctx.addMessage('message:acquisition.failed', { reason: offer?.reason });
      return;
    }
    await showOffer(offer);
  }

  /**
   * Buy on the terms on screen. A refusal stays in the window; changed terms are shown for another look.
   * @param {Object} offer - The offer the player agreed to.
   * @returns {Promise<void>}
   * @example
   * await buy(offer);
   */
  async function buy(offer) {
    const buyButton = document.getElementById('buy-world-btn');
    buyButton.disabled = true; // a second click would be refused with a confusing message

    const result = await ask('buy-world', { worldId: offer.worldId, agreedPrice: offer.price, agreedLoan: offer.borrows });
    if (result?.changed && result.offer?.success) {
      await showOffer(result.offer, result.reason);
      return;
    }
    if (!result?.success) {
      showText('buy-world-message', result?.reason);
      _ctx.addMessage('message:acquisition.failed', { reason: result?.reason });
      buyButton.disabled = false;
      return;
    }

    _ctx.closeModal();
    _ctx.addMessage(result.borrows > 0 ? 'message:acquisition.success_loan' : 'message:acquisition.success', {
      companyName: result.companyName,
      worldName: result.worldName,
      price: formatNumber(result.price),
      loan: formatNumber(result.borrows)
    });
    await redraw();
  }

  /**
   * Redraw what a world changing hands changes: the buttons in port, and the player's own credits, which may have topped the
   * company up.
   * @returns {Promise<void>}
   * @example
   * await redraw();
   */
  async function redraw() {
    try {
      await _ctx.updateLocationDisplay();
      await _ctx.updateShipStatus();
    } catch (error) {
      window.gameHelpers.logClientError('Error redrawing after a world changed hands:', error);
    }
  }

  /**
   * Fill the sale window: what the people pay, what is lost, and what it does to the debt, the home world and administration.
   * @param {Object} offer - From `get-world-sale-offer`.
   * @returns {Promise<void>}
   * @example
   * await renderSale(offer);
   */
  async function renderSale(offer) {
    const { companyName, worldName, price, administration } = offer;
    const say = (key, vars) => _ctx.resolveMessageText(`world_sale.${key}`, vars);
    const sayIf = (shown, key, vars) => (shown ? say(key, vars) : null);
    const ending = price > 0 ? '' : '_abandon';

    showText('sell-world-heading', await say(`heading${ending}`, { worldName, price: formatNumber(price) }));
    showText('sell-world-terms', await say(`terms${ending}`,
      { worth: formatNumber(offer.worth), walletPercent: offer.walletPercent }));
    showText('sell-world-lost', await sayIf(offer.buildings > 0 || offer.stock > 0, 'lost',
      { companyName, buildings: offer.buildings, stock: formatNumber(offer.stock) }));
    showText('sell-world-to-bank', await sayIf(offer.toBank > 0, 'to_bank',
      { companyName, amount: formatNumber(offer.toBank) }));
    showText('sell-world-over-limit', await sayIf(offer.debtAfter > offer.limitAfter, 'over_limit',
      { companyName, debt: formatNumber(offer.debtAfter), limit: formatNumber(offer.limitAfter) }));
    showText('sell-world-new-home', await sayIf(Boolean(offer.newHome), 'new_home', { newHome: offer.newHome }));
    showText('sell-world-administration', await sayIf(administration.before > administration.after, 'administration',
      { before: formatNumber(administration.before), after: formatNumber(administration.after) }));
    document.getElementById('sell-world-btn').textContent = await say(`confirm${ending}`);
  }

  /**
   * Load the sale window with an offer.
   * @param {Object} offer - From `get-world-sale-offer`.
   * @param {string|null} [notice=null] - Why it is shown again, such as a changed price.
   * @returns {Promise<void>}
   * @example
   * await showSale(result.offer, result.reason);
   */
  async function showSale(offer, notice = null) {
    const title = await _ctx.resolveMessageText('world_sale.modal_title');
    await _ctx.loadModal(title, './modals/sell-world.html', async () => {
      showText('sell-world-message', notice);
      await renderSale(offer);
      document.getElementById('sell-world-btn').addEventListener('click', () => sell(offer));
      document.getElementById('sell-world-cancel-btn').addEventListener('click', () => _ctx.closeModal());
    });
  }

  /**
   * Open the sale window for the world the ship is at (M4.1c). Nothing is sold until the player confirms.
   * @returns {Promise<void>}
   * @example
   * await window.modalManager.openSellWorldModal();
   */
  async function openSellWorldModal() {
    const offer = await ask('get-world-sale-offer', undefined, 'world_sale.error');
    if (!offer?.success) {
      _ctx.addMessage('message:world_sale.failed', { reason: offer?.reason });
      return;
    }
    await showSale(offer);
  }

  /**
   * Sell on the terms on screen, or abandon the world. A refusal stays in the window; a lower price is shown for another look.
   * @param {Object} offer - The offer the player agreed to.
   * @returns {Promise<void>}
   * @example
   * await sell(offer);
   */
  async function sell(offer) {
    const sellButton = document.getElementById('sell-world-btn');
    sellButton.disabled = true;
    const result = await ask('sell-world', { worldId: offer.worldId, agreedPrice: offer.price }, 'world_sale.error');
    if (result?.changed && result.offer?.success) {
      await showSale(result.offer, result.reason);
      return;
    }
    if (!result?.success) {
      showText('sell-world-message', result?.reason);
      _ctx.addMessage('message:world_sale.failed', { reason: result?.reason });
      sellButton.disabled = false;
      return;
    }
    _ctx.closeModal();
    let key = 'success_abandoned';
    if (result.price > 0) key = result.toBank > 0 ? 'success_bank' : 'success';
    _ctx.addMessage(`message:world_sale.${key}`, {
      companyName: result.companyName,
      worldName: result.worldName,
      price: formatNumber(result.price),
      toBank: formatNumber(result.toBank)
    });
    if (result.newHome) {
      _ctx.addMessage('message:world_sale.home_moved', { companyName: result.companyName, newHome: result.newHome });
    }
    await redraw();
  }

  const api = { init, openBuyWorldModal, openSellWorldModal };

  if (typeof window !== 'undefined') {
    window.buyWorldModal = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
