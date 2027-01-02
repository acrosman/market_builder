(function () {
  /**
   * Format whole credits for display.
   * @param {number} amount - Credits.
   * @returns {string} With thousands separators.
   * @example
   * credits(6408); // '6,408'
   */
  function credits(amount) {
    return Number(amount || 0).toLocaleString();
  }

  /**
   * Build an element from a one-element template.
   * @param {string} template - Template HTML.
   * @param {string} [holder='div'] - Tag to parse it in; 'tbody' for a table row.
   * @returns {HTMLElement} The element.
   * @example
   * const row = fromTemplate(rowTemplate, 'tbody');
   */
  function fromTemplate(template, holder = 'div') {
    const wrapper = document.createElement(holder);
    wrapper.innerHTML = template;
    return wrapper.firstElementChild;
  }

  /**
   * Fill one building's row. Goods passed between the company's own buildings are shown as one signed amount.
   * @param {string} template - `templates/dashboard-building.html`.
   * @param {Object} building - From `get-company-dashboard`.
   * @param {Function} resolveMessageText - Message resolver.
   * @returns {Promise<HTMLElement>} The row.
   * @example
   * tbody.appendChild(await buildingRow(template, world.buildings[0], resolveMessageText));
   */
  async function buildingRow(template, building, resolveMessageText) {
    const row = fromTemplate(template, 'tbody');
    const set = (name, text) => { row.querySelector(`.dashboard-${name}`).textContent = text; };
    set('building', await resolveMessageText(
      building.productLabel ? 'company_dashboard.building_making' : 'company_dashboard.building', building));
    if (building.days === 0) {
      set('running', await resolveMessageText(`company_dashboard.${building.mothballed ? 'mothballed' : 'no_days'}`));
      return row;
    }
    const running = building.running === null ? 'not_running' : 'running';
    set('running', await resolveMessageText(
      `company_dashboard.${building.mothballed ? 'mothballed' : running}`, building));
    set('sales', credits(building.sales));
    set('inputs', credits(building.inputs));
    set('upkeep', credits(building.upkeep));
    set('passed', window.gameHelpers.formatSigned(building.passedOut - building.passedIn));
    set('net', window.gameHelpers.formatSigned(building.net));
    row.querySelector('.dashboard-net').classList.toggle('is-loss', building.net < 0);
    return row;
  }

  /**
   * Fill the company window's Dashboard tab (M1.10): what the company has, its days on average, what needs attention,
   * and what each world and building earns.
   * @param {Object} dashboard - From `get-company-dashboard`.
   * @param {Function} resolveMessageText - Message resolver.
   * @returns {Promise<void>}
   * @example
   * await window.companyDashboard.render(dashboard, _ctx.resolveMessageText);
   */
  async function render(dashboard, resolveMessageText) {
    const { formatSigned } = window.gameHelpers;
    const setLine = async (id, key, vars) => {
      document.getElementById(id).textContent = await resolveMessageText(`company_dashboard.${key}`, vars);
    };
    await setLine('dashboard-cash', 'cash', {
      cash: credits(dashboard.cash), change: formatSigned(dashboard.week.cashChange) });
    await setLine('dashboard-net-worth', 'net_worth', {
      netWorth: credits(dashboard.netWorth), change: formatSigned(dashboard.week.netWorthChange) });
    await setLine('dashboard-debt', 'debt', { debt: credits(dashboard.debt) });
    const held = dashboard.administration?.worlds || 0;
    await setLine('dashboard-administration', held === 1 ? 'administration_one' : 'administration',
      { worlds: held, weekly: credits(dashboard.administration?.weekly) });
    document.getElementById('dashboard-administration').classList.toggle('hidden', held === 0);
    const { days, sales, inputs, upkeep, administration, interest, net } = dashboard.average;
    const averageKey = administration > 0 ? 'average_administration' : 'average';
    await setLine('dashboard-average', days > 0 ? averageKey : 'average_none', { days, administration: credits(administration), sales: credits(sales),
      inputs: credits(inputs), upkeep: credits(upkeep), interest: credits(interest), net: formatSigned(net) });

    const attentionList = document.getElementById('dashboard-attention');
    attentionList.replaceChildren();
    for (const { messageKey, vars } of window.gameHelpers.describeAlerts(dashboard.attention)) {
      const item = document.createElement('li');
      item.textContent = await resolveMessageText(messageKey, vars);
      attentionList.appendChild(item);
    }
    document.getElementById('dashboard-attention-none').classList.toggle('hidden', dashboard.attention.length > 0);

    const worldTemplate = await window.gameHelpers.loadTemplate('./templates/dashboard-world.html');
    const buildingTemplate = await window.gameHelpers.loadTemplate('./templates/dashboard-building.html');
    const worldsEl = document.getElementById('dashboard-worlds');
    worldsEl.replaceChildren();
    for (const world of dashboard.worlds) {
      const section = fromTemplate(worldTemplate);
      section.querySelector('.dashboard-world-name').textContent =
        await resolveMessageText('company_dashboard.world_name', world);
      section.querySelector('.home-world-flag').classList.toggle('hidden', !world.isHome);
      section.querySelector('.dashboard-world-net').textContent = await resolveMessageText(
        world.days > 0 ? 'company_dashboard.world_net' : 'company_dashboard.no_days', { net: formatSigned(world.net) });
      if (world.care && world.care.status !== 'fine') {
        const careEl = section.querySelector('.dashboard-world-care');
        careEl.textContent = await resolveMessageText(`company_dashboard.care.${world.care.status}`, world.care);
        careEl.classList.remove('hidden');
        careEl.classList.toggle('is-loss', world.care.status === 'neglected');
      }
      if (world.stockSales > 0) {
        const stockEl = section.querySelector('.dashboard-world-stock');
        stockEl.textContent = await resolveMessageText('company_dashboard.stock_sales',
          { stockSales: credits(world.stockSales) });
        stockEl.classList.remove('hidden');
      }
      const body = section.querySelector('tbody');
      for (const building of world.buildings) {
        body.appendChild(await buildingRow(buildingTemplate, building, resolveMessageText));
      }
      await window.gameHelpers.applyMessageLabels(section, resolveMessageText);
      worldsEl.appendChild(section);
    }
    document.getElementById('dashboard-worlds-none').classList.toggle('hidden', dashboard.worlds.length > 0);
  }

  const api = { render };

  if (typeof window !== 'undefined') {
    window.companyDashboard = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
