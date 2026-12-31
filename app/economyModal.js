(function () {
  // Context set by modalManager.init(): api, resolveMessageText, plus the manager's shared loadModal.
  let _ctx = {};

  /**
   * Receive the shared modal context. Called by modalManager.init().
   * @param {Object} context - Shared context.
   * @param {Object} context.api - window.api IPC bridge.
   * @param {Function} context.resolveMessageText - Resolve a localized message string.
   * @param {Function} context.loadModal - modalManager.loadModal.
   * @returns {void}
   * @example
   * window.economyModal.init({ api, resolveMessageText, loadModal });
   */
  function init(context) {
    _ctx = context || {};
  }

  /**
   * Ask the main process for figures. A refusal or a failure is shown in the window.
   * @param {string} channel - IPC channel.
   * @param {Object} [request] - Request.
   * @returns {Promise<Object|null>} The reply, or null when there is nothing to show.
   * @example
   * const state = await fetchFigures('get-world-economy', { worldId: 3 });
   */
  async function fetchFigures(channel, request) {
    let reply;
    try {
      reply = await _ctx.api.invoke(channel, request);
    } catch (error) {
      window.gameHelpers.logClientError(`Error in ${channel}:`, error);
    }
    const message = document.getElementById('economy-message');
    message?.classList.toggle('hidden', Boolean(reply?.success));
    if (reply?.success) return reply;
    if (message) message.textContent = reply?.reason || await _ctx.resolveMessageText('economy.unavailable');
    return null;
  }

  /**
   * Add an option to a picker.
   * @param {HTMLSelectElement} select - The picker.
   * @param {string} value - Option value.
   * @param {string} text - Option text.
   * @returns {void}
   * @example
   * addOption(select, '3', 'Vivant');
   */
  function addOption(select, value, text) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    select.appendChild(option);
  }

  /**
   * Describe a world and how far away it is, for a picker or a table.
   * @param {Object} world - From the main process.
   * @returns {Promise<string>} Text.
   * @example
   * await worldText({ name: 'Vivant', systemName: 'Alpha', distanceTicks: 33, isOwn: true });
   */
  function worldText(world) {
    const distanceKey = { null: 'unreachable', 0: 'here' }[world.distanceTicks] || 'distance';
    return _ctx.resolveMessageText(`economy.world_${world.isOwn ? 'own_' : ''}${distanceKey}`, world);
  }

  /**
   * Say what a good is worth across the galaxy and which way it is going.
   * @param {string} form - 'cell' for a table, 'summary' for a sentence.
   * @param {Object} galaxy - `{ price, usual, changePercent, trend }`, from the main process.
   * @returns {Promise<string>} Text.
   * @example
   * await galaxyText('cell', { price: 42.3, usual: 46, changePercent: -8, trend: 'falling' }); // '42.3 (-8%, falling)'
   */
  async function galaxyText(form, { price, usual, changePercent, trend }) {
    const side = changePercent < 0 ? 'below' : 'above';
    return _ctx.resolveMessageText(`economy.galaxy.${form}_${changePercent === 0 && trend === 'steady' ? 'usual' : side}`, {
      price: price.toLocaleString(),
      usual: usual.toLocaleString(),
      percent: Math.abs(changePercent),
      trend: await _ctx.resolveMessageText(`economy.galaxy.trends.${trend}`)
    });
  }

  /**
   * Show a good's galaxy price and its last days as a chart.
   * @param {Object} galaxy - From `get-good-economy`, with `history`.
   * @returns {Promise<void>}
   * @example
   * await showGalaxyPrice(state.galaxy);
   */
  async function showGalaxyPrice(galaxy) {
    const summary = await galaxyText('summary', galaxy);
    const label = (key, vars) => _ctx.resolveMessageText(`economy.galaxy.chart.${key}`, vars);
    const labels = {
      summary,
      usual: await label('usual', { usual: galaxy.usual.toLocaleString() }),
      start: await label(galaxy.history.length === 2 ? 'start_yesterday' : 'start', { days: galaxy.history.length - 1 }),
      end: await label('end')
    };
    document.getElementById('economy-galaxy-price').textContent = summary;
    window.priceChart.render(document.getElementById('economy-price-chart'), {
      prices: galaxy.history,
      usual: galaxy.usual,
      labels,
      describeDay: (daysAgo, price) => label({ 0: 'today', 1: 'yesterday' }[daysAgo] || 'day', { daysAgo, price: price.toLocaleString() })
    });
  }

  /**
   * Fill a table with goods or worlds. The galaxy price column is dropped where a good carries none.
   * @param {string} bodyId - The table body's id.
   * @param {{name: string, good: Object}[]} rows - First column, and the good's figures.
   * @returns {Promise<void>}
   * @example
   * await fillTable('economy-world-goods', goods.map(good => ({ name: good.label, good })));
   */
  async function fillTable(bodyId, rows) {
    const template = await window.gameHelpers.loadTemplate('./templates/economy-row.html');
    const built = [];
    for (const { name, good } of rows) {
      const holder = document.createElement('tbody');
      holder.innerHTML = template;
      const row = holder.firstElementChild;
      const values = { name, buy: good.buyPrice, sell: good.sellPrice, people: good.peopleUse, factories: good.factoryUse };
      for (const [column, value] of Object.entries(values)) {
        row.querySelector(`.economy-${column}`).textContent = value.toLocaleString();
      }
      const stock = row.querySelector('.economy-stock');
      stock.textContent = await _ctx.resolveMessageText(good.full ? 'economy.stock_full' : 'economy.stock',
        { stock: good.stock.toLocaleString(), ideal: good.idealStock.toLocaleString() });
      stock.classList.toggle('market-full', good.full);
      const galaxy = row.querySelector('.economy-galaxy');
      if (good.galaxy) {
        galaxy.textContent = await galaxyText('cell', good.galaxy);
      } else {
        galaxy.remove();
      }
      built.push(row);
    }
    document.getElementById(bodyId)?.replaceChildren(...built);
  }

  /**
   * Show what the building picked would earn on the world picked.
   * @returns {Promise<void>}
   * @example
   * buildingSelect.addEventListener('change', showEstimate);
   */
  async function showEstimate() {
    const picked = document.getElementById('economy-building-select');
    const element = document.getElementById('economy-estimate');
    if (!picked?.value) {
      window.buildingEstimate.clearEstimate(element);
      return;
    }
    await window.buildingEstimate.showEstimate(element,
      { worldId: Number(document.getElementById('economy-world-select').value), ...JSON.parse(picked.value) }, _ctx);
  }

  /**
   * Show the world picked: its market, and the buildings that could earn there.
   * @returns {Promise<void>}
   * @example
   * worldSelect.addEventListener('change', showWorld);
   */
  async function showWorld() {
    const worldSelect = document.getElementById('economy-world-select');
    const asked = worldSelect.value;
    const state = await fetchFigures('get-world-economy', { worldId: Number(asked) });
    if (!state || worldSelect.value !== asked) return;
    document.getElementById('economy-world-details').textContent =
      await _ctx.resolveMessageText('economy.world_details', state.world);
    const priceLine = document.getElementById('economy-world-price');
    const forSale = Number.isFinite(state.world.askingPrice);
    priceLine.textContent = forSale
      ? await _ctx.resolveMessageText('economy.asking_price', { price: state.world.askingPrice.toLocaleString() })
      : '';
    priceLine.classList.toggle('hidden', !forSale);
    await fillTable('economy-world-goods', state.goods.map(good => ({ name: good.label, good })));

    const buildingSelect = document.getElementById('economy-building-select');
    buildingSelect.replaceChildren();
    addOption(buildingSelect, '', await _ctx.resolveMessageText('economy.estimate.pick'));
    for (const { type, label, products } of state.buildings) {
      if (products.length === 0) {
        addOption(buildingSelect, JSON.stringify({ buildingType: type }), label);
      }
      for (const product of products) {
        addOption(buildingSelect, JSON.stringify({ buildingType: type, product: product.goodName }),
          await _ctx.resolveMessageText('economy.estimate.option', { building: label, product: product.label }));
      }
    }
    document.getElementById('economy-estimate-section').classList.toggle('hidden', state.buildings.length === 0);
    await showEstimate();
  }

  /**
   * Show the good picked on every world the player may see.
   * @returns {Promise<void>}
   * @example
   * goodSelect.addEventListener('change', showGood);
   */
  async function showGood() {
    const goodSelect = document.getElementById('economy-good-select');
    const asked = goodSelect.value;
    const state = await fetchFigures('get-good-economy', { goodName: asked });
    if (!state || goodSelect.value !== asked) return;
    await showGalaxyPrice(state.galaxy);
    const rows = [];
    for (const world of state.worlds) {
      rows.push({ name: await worldText(world), good: world.good });
    }
    await fillTable('economy-good-worlds', rows);
  }

  /**
   * Open the world economy window (M1.10, D-146): markets in explored systems, by world and by good, and what a building
   * would earn. View only; building needs the ship at the world (D-136).
   * @returns {Promise<void>}
   * @example
   * await window.modalManager.openEconomyModal();
   */
  async function openEconomyModal() {
    const title = await _ctx.resolveMessageText('economy.modal_title');
    await _ctx.loadModal(title, './modals/economy.html', async () => {
      document.querySelector('.modal-content')?.classList.add('wide');
      const root = document.querySelector('.economy-modal');
      root.querySelectorAll('[role="tab"][data-tab]').forEach((button) => {
        button.addEventListener('click', () => window.gameHelpers.selectTab(root, button.dataset.tab));
      });

      const overview = await fetchFigures('get-economy-overview');
      if (!overview) return;
      const worldSelect = document.getElementById('economy-world-select');
      for (const world of overview.worlds) {
        addOption(worldSelect, String(world.id), await worldText(world));
      }
      const goodSelect = document.getElementById('economy-good-select');
      overview.goods.forEach(({ goodName, label }) => addOption(goodSelect, goodName, label));

      worldSelect.addEventListener('change', showWorld);
      goodSelect.addEventListener('change', showGood);
      document.getElementById('economy-building-select').addEventListener('change', showEstimate);
      if (overview.worlds.length > 0) {
        await showWorld();
        await showGood();
      }
    });
  }

  const api = { init, openEconomyModal };

  if (typeof window !== 'undefined') {
    window.economyModal = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
