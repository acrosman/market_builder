(function () {
  // Each modal lives in its own module (see app/CLAUDE.md). The page loads them before this file;
  // under Jest they are required. Callers keep going through window.modalManager.
  const companyModal = typeof window !== 'undefined' && window.companyModal
    ? window.companyModal
    : require('./companyModal');
  const buildingsModal = typeof window !== 'undefined' && window.buildingsModal
    ? window.buildingsModal
    : require('./buildingsModal');
  const buildConfirmModal = typeof window !== 'undefined' && window.buildConfirmModal
    ? window.buildConfirmModal
    : require('./buildConfirmModal');
  const buyWorldModal = typeof window !== 'undefined' && window.buyWorldModal
    ? window.buyWorldModal
    : require('./buyWorldModal');
  const tradeModal = typeof window !== 'undefined' && window.tradeModal
    ? window.tradeModal
    : require('./tradeModal');
  const stockModal = typeof window !== 'undefined' && window.stockModal
    ? window.stockModal
    : require('./stockModal');
  const economyModal = typeof window !== 'undefined' && window.economyModal
    ? window.economyModal
    : require('./economyModal');
  const leaderboardModal = typeof window !== 'undefined' && window.leaderboardModal
    ? window.leaderboardModal
    : require('./leaderboardModal');

  // Context references set during init()
  let _api;
  let _addMessage;
  let _resolveMessageText;
  let _executeJumpSequence;

  // Modal DOM references cached after init()
  let _gameModal;
  let _modalTitle;
  let _modalBody;

  /**
   * Initialize the modal manager with shared game context, and pass that context (plus loadModal
   * and closeModal) to each modal module. Registers close-modal event listeners.
   * @param {Object} context - Shared game context.
   * @param {Object} context.api - window.api IPC bridge.
   * @param {Function} context.addMessage - Display a message in the console.
   * @param {Function} context.resolveMessageText - Resolve a localized message string.
   * @param {Function} context.updateLocationDisplay - Refresh the location display.
   * @param {Function} context.updateShipStatus - Refresh the ship status panel.
   * @param {Function} context.executeJumpSequence - Execute a multi-hop jump sequence.
   * @param {Function} context.refreshCompanyManagementButtons - Refresh company management buttons.
   * @example
   * window.modalManager.init({ api: window.api, addMessage, resolveMessageText, ... });
   */
  function init(context) {
    _api = context.api;
    _addMessage = context.addMessage;
    _resolveMessageText = context.resolveMessageText;
    _executeJumpSequence = context.executeJumpSequence;

    const modalContext = {
      ...context,
      loadModal,
      closeModal,
      // The build menu opens its confirmation (M1.8, #70)
      openBuildConfirmModal: (request, onCancel) => buildConfirmModal.openBuildConfirmModal(request, onCancel)
    };
    companyModal.init(modalContext);
    buildingsModal.init(modalContext);
    buildConfirmModal.init(modalContext);
    buyWorldModal.init(modalContext);
    tradeModal.init(modalContext);
    stockModal.init(modalContext);
    economyModal.init(modalContext);
    leaderboardModal.init(modalContext);

    _gameModal = document.getElementById('game-modal');
    _modalTitle = document.getElementById('modal-title');
    _modalBody = document.getElementById('modal-body');

    const modalCloseBtn = document.getElementById('modal-close-btn');
    if (modalCloseBtn) {
      modalCloseBtn.addEventListener('click', closeModal);
    }

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && _gameModal && _gameModal.classList.contains('visible')) {
        closeModal();
      }
    });

    if (_gameModal) {
      _gameModal.addEventListener('click', (event) => {
        if (event.target === _gameModal) {
          closeModal();
        }
      });
    }
  }

  /**
   * Load and display a modal with the specified title and content file.
   * After `onLoad` runs, every `[data-message]` element in the modal body gets its localized text,
   * including rows `onLoad` appended. Content added later must call
   * `window.gameHelpers.applyMessageLabels()` itself.
   * @param {string} title - Title to display in the modal header.
   * @param {string} contentFile - Path to the HTML content file (relative to app/).
   * @param {Function} onLoad - Optional callback called after content is loaded.
   * @example
   * await loadModal(title, './modals/trade.html', async () => { ... });
   */
  async function loadModal(title, contentFile, onLoad) {
    try {
      const html = await window.gameHelpers.loadTemplate(contentFile);

      _modalTitle.textContent = title;
      _modalBody.innerHTML = html;

      if (onLoad && typeof onLoad === 'function') {
        await onLoad();
      }

      await window.gameHelpers.applyMessageLabels(_modalBody, _resolveMessageText);

      _gameModal.classList.add('visible');
    } catch (error) {
      window.logger.error('Error loading modal:', error);
    }
  }

  /**
   * Close the currently displayed modal.
   */
  function closeModal() {
    _gameModal.classList.remove('visible');
    _modalBody.innerHTML = '';
    const modalContent = document.querySelector('.modal-content');
    if (modalContent) {
      modalContent.classList.remove('wide');
    }
  }

  /**
   * Load and display an error message using the error template.
   * @param {HTMLElement} container - Container element for the error message.
   * @param {string} message - Error message text.
   */
  async function displayErrorMessage(container, message) {
    try {
      const template = await window.gameHelpers.loadTemplate('./templates/error-message.html');
      container.innerHTML = template;
      const textEl = document.getElementById('error-message-text');
      if (textEl) {
        textEl.textContent = message;
      }
    } catch (error) {
      window.logger.error('Error loading error message template:', error);
      const p = document.createElement('p');
      p.className = 'error-message';
      p.textContent = message;
      container.appendChild(p);
    }
  }

  /**
   * Open the player status modal and populate it with current player data.
   */
  async function openPlayerStatusModal() {
    await loadModal(await _resolveMessageText('ui.modal_titles.player_status'), './modals/player-status.html', async () => {
      const locationState = await _api.getLocationState();
      if (!locationState) return;

      const playerState = locationState.playerState;
      const goodsData = await _api.invoke('get-goods-data');

      // The player's own cargo, then the company's goods in the hold (M2.2, D-96).
      const cargoItems = [];
      for (const [good, quantity] of Object.entries(playerState.cargo || {})) {
        cargoItems.push(good === 'passengers'
          ? await _resolveMessageText('ui.player_status.passengers_item', { quantity })
          : await _resolveMessageText('ui.player_status.cargo_item', { label: goodsData?.[good]?.label || good, quantity }));
      }
      for (const [good, quantity] of Object.entries(playerState.companyCargo || {})) {
        cargoItems.push(await _resolveMessageText('ui.player_status.company_cargo_item',
          { label: goodsData?.[good]?.label || good, quantity }));
      }
      const cargoDisplay = cargoItems.length > 0
        ? cargoItems.join(', ')
        : await _resolveMessageText('ui.player_status.cargo_empty');

      document.getElementById('stat-name').textContent = playerState.name;
      document.getElementById('stat-credits').textContent = playerState.credits.toLocaleString();
      document.getElementById('stat-ship').textContent = playerState.ship;
      document.getElementById('stat-energy').textContent = `${playerState.shipEnergy}/${playerState.shipMaxEnergy}`;
      document.getElementById('stat-cargo').textContent = cargoDisplay;
      document.getElementById('stat-jumps').textContent = playerState.stats.jumps;
      document.getElementById('stat-trades').textContent = playerState.stats.trades;
      document.getElementById('stat-profit').textContent = playerState.stats.profit.toLocaleString();
      document.getElementById('stat-corporation-name').textContent = playerState.corporation.name;
      document.getElementById('stat-corporation-description').textContent = playerState.corporation.description;
      document.getElementById('stat-corporation-value').textContent = playerState.corporation.value.toLocaleString();

      const corpStatusBtn = document.getElementById('btn-corporation-status');
      if (corpStatusBtn) {
        corpStatusBtn.addEventListener('click', openCorporationStatusModal);
      }
    });
  }

  /**
   * Get the depreciated value of a ship by its type (10% depreciation applied).
   * @param {string} shipType - The type/name of the ship.
   * @returns {Promise<number>} Depreciated ship value.
   */
  async function getShipValue(shipType) {
    try {
      const ships = await _api.getGameData('ships');
      const baseValue = ships[shipType]?.value || 0;
      return Math.floor(baseValue * 0.9);
    } catch (error) {
      window.logger.error('Error getting ship value:', error);
      return 0;
    }
  }

  /**
   * Open the corporation status modal and populate it with corporation assets.
   */
  async function openCorporationStatusModal() {
    await loadModal(await _resolveMessageText('ui.modal_titles.corporation_status'), './modals/corporation-status.html', async () => {
      const locationState = await _api.getLocationState();
      if (!locationState) return;

      const playerState = locationState.playerState;
      const corporation = playerState.corporation;

      document.getElementById('corp-name').textContent = corporation.name;
      document.getElementById('corp-description').textContent = corporation.description;
      document.getElementById('corp-value').textContent = corporation.value.toLocaleString();
      const cashTotalElement = document.getElementById('corp-cash-total');
      if (cashTotalElement) {
        cashTotalElement.textContent = corporation.totalCashReserves.toLocaleString();
      }

      const universeState = await _api.getUniverseState();
      const assetItemTemplate = await window.gameHelpers.loadTemplate('./templates/asset-item.html');

      const planetsList = document.getElementById('corp-planets-list');
      if (corporation.stellarObjects && corporation.stellarObjects.length > 0) {
        planetsList.innerHTML = '';
        const items = corporation.stellarObjects
          .map(objId => universeState.stellarObjects.find(obj => obj.id === objId))
          .filter(Boolean);

        if (items.length > 0) {
          for (const stellarObj of items) {
            const div = document.createElement('div');
            div.innerHTML = assetItemTemplate;
            const item = div.firstElementChild;
            item.querySelector('#asset-name').textContent = stellarObj.name;
            item.querySelector('#asset-class').textContent =
              await _resolveMessageText('ui.corporation_status.asset_class', { className: stellarObj.className });
            item.querySelector('#asset-location').textContent =
              await _resolveMessageText('ui.corporation_status.asset_location', { systemId: stellarObj.location });
            item.querySelector('#asset-value').textContent = stellarObj.value.toLocaleString();
            planetsList.appendChild(item);
          }
        } else {
          const p = document.createElement('p');
          p.textContent = await _resolveMessageText('ui.corporation_status.no_planets');
          planetsList.appendChild(p);
        }
      } else {
        const p = document.createElement('p');
        p.textContent = await _resolveMessageText('ui.corporation_status.no_planets');
        planetsList.appendChild(p);
      }

      const shipsList = document.getElementById('corp-ships-list');
      shipsList.innerHTML = '';
      const shipDiv = document.createElement('div');
      shipDiv.innerHTML = assetItemTemplate;
      const shipItem = shipDiv.firstElementChild;
      shipItem.querySelector('#asset-name').textContent = playerState.ship;
      shipItem.querySelector('#asset-class').textContent = '';
      shipItem.querySelector('#asset-location').textContent =
        await _resolveMessageText('ui.corporation_status.ship_location', { systemId: playerState.system });
      shipItem.querySelector('#asset-value').textContent = (await getShipValue(playerState.ship)).toLocaleString();
      shipsList.appendChild(shipItem);

      const backBtn = document.getElementById('btn-player-status');
      if (backBtn) {
        backBtn.addEventListener('click', openPlayerStatusModal);
      }
    });
  }

  /**
   * Open the universe map modal and display the universe visualization.
   */
  async function openUniverseMapModal() {
    await loadModal(await _resolveMessageText('ui.modal_titles.universe_map'), './modals/universe-map.html', async () => {
      const modalContent = document.querySelector('.modal-content');
      if (modalContent) {
        modalContent.classList.add('wide');
      }

      const mapData = await _api.getUniverseMapData();
      if (!mapData) return;

      const { systems, stellarObjects, exploredSystems } = mapData;

      const systemType = {};
      systems.forEach(sys => {
        const objs = stellarObjects.filter(obj => obj.location === sys.id);
        if (objs.length > 0) {
          const typeCounts = {};
          objs.forEach(obj => { typeCounts[obj.type] = (typeCounts[obj.type] || 0) + 1; });
          systemType[sys.id] = Object.entries(typeCounts).sort((a, b) => b[1] - a[1])[0][0];
        } else {
          systemType[sys.id] = null;
        }
      });

      const nodes = systems.map(sys => ({
        id: sys.id,
        name: sys.name,
        type: systemType[sys.id],
        explored: exploredSystems.includes(sys.id)
      }));

      const linkSet = new Set();
      systems.forEach(sys => {
        Object.keys(sys.connections).forEach(connId => {
          const numConnId = Number(connId);
          const key = [Math.min(sys.id, numConnId), Math.max(sys.id, numConnId)].join('-');
          linkSet.add(key);
        });
      });
      const links = Array.from(linkSet).map(key => {
        const [source, target] = key.split('-').map(Number);
        return { source, target };
      });

      renderUniverseMap(nodes, links, systems, stellarObjects, exploredSystems);
    });
  }

  /**
   * Open the jump planner modal for planning multi-hop routes.
   */
  async function openJumpPlanner() {
    const locationState = await _api.getLocationState();
    if (!locationState) return;

    const dockedAt = locationState.playerState?.dockedAt;
    const landedOn = locationState.playerState?.landedOn;
    if ((dockedAt !== null && dockedAt !== undefined) || (landedOn !== null && landedOn !== undefined)) {
      _addMessage('message:jump_planner.docked_or_landed');
      return;
    }

    const allSystems = await _api.invoke('get-all-systems');
    const currentSystemId = locationState.playerState.location;

    if (!allSystems || !Array.isArray(allSystems) || allSystems.length === 0) {
      _addMessage('message:jump_planner.no_systems_data');
      window.logger.error('[DEBUG openJumpPlanner] allSystems:', allSystems);
      return;
    }

    await loadModal(await _resolveMessageText('ui.modal_titles.jump_planner'), './modals/jump-planner.html', async () => {
      document.getElementById('current-system-display').textContent =
        await _resolveMessageText('jump_planner.current_system', { systemId: currentSystemId });

      document.getElementById('calculate-route-btn').addEventListener('click', async () => {
        const destinationId = parseInt(document.getElementById('destination-system').value);
        window.logger.debug('[DEBUG calculate-route] destinationId:', destinationId, 'currentSystemId:', currentSystemId);

        const routeDisplay = document.getElementById('route-display');

        if (isNaN(destinationId) || destinationId < 1) {
          await displayErrorMessage(routeDisplay, await _resolveMessageText('jump_planner.invalid_system'));
          return;
        }

        if (destinationId === currentSystemId) {
          await displayErrorMessage(routeDisplay, await _resolveMessageText('jump_planner.already_here'));
          return;
        }

        const systemExists = allSystems.some(sys => sys.id === destinationId);
        if (!systemExists) {
          await displayErrorMessage(routeDisplay, await _resolveMessageText('jump_planner.unknown_system'));
          return;
        }

        const result = await _api.invoke('calculate-jump-route', {
          start: currentSystemId,
          destination: destinationId
        });
        window.logger.debug('[DEBUG calculate-route] result:', result);

        if (!result.success) {
          await displayErrorMessage(routeDisplay, result.reason);
          return;
        }

        const template = await window.gameHelpers.loadTemplate('./modals/jump-route-display.html');
        document.getElementById('route-display').innerHTML = template;

        const route = result.route;
        const routeStops = await Promise.all(route.map((id, idx) => {
          let key = 'jump_planner.route_stop';
          if (idx === 0) key = 'jump_planner.route_current';
          else if (idx === route.length - 1) key = 'jump_planner.route_destination';
          return _resolveMessageText(key, { systemId: id });
        }));
        const routeText = routeStops.join(' → ');

        document.getElementById('route-path').textContent = routeText;
        document.getElementById('route-jumps').textContent = route.length - 1;
        document.getElementById('route-tick-cost').textContent = result.cost;
        document.getElementById('route-energy-required').textContent = result.energyRequired;
        document.getElementById('route-energy-available').textContent = result.currentEnergy;

        if (result.energyRequired > result.currentEnergy) {
          document.getElementById('route-energy-warning').hidden = false;
          document.getElementById('confirm-jump-route-btn').disabled = true;
        }

        document.getElementById('confirm-jump-route-btn')?.addEventListener('click', () => {
          closeModal();
          _executeJumpSequence(route);
        });

        document.getElementById('cancel-jump-route-btn')?.addEventListener('click', () => {
          closeModal();
        });
      });
    });
  }

  /**
   * Render the universe map with D3.js force simulation.
   * @param {Array} nodes - Array of system nodes.
   * @param {Array} links - Array of connections between systems.
   * @param {Array} systems - Full system data.
   * @param {Array} stellarObjects - All stellar objects.
   * @param {Array} exploredSystems - List of explored system IDs.
   */
  function renderUniverseMap(nodes, links, systems, stellarObjects, exploredSystems) {
    const diagramElement = document.getElementById('universe-map-diagram');
    const width = diagramElement.clientWidth || 600;
    const height = diagramElement.clientHeight || 500;

    const types = Array.from(new Set(stellarObjects.map(obj => obj.type)));
    const color = d3.scaleOrdinal()
      .domain(types)
      .range(d3.schemeCategory10);

    d3.select('#universe-map-diagram').selectAll('*').remove();

    const svg = d3.select('#universe-map-diagram')
      .append('svg')
      .attr('class', 'universe-svg')
      .attr('viewBox', `0 0 ${width} ${height}`)
      .attr('preserveAspectRatio', 'xMidYMid meet')
      .style('width', '100%')
      .style('height', '100%');

    const container = svg.append('g');

    const zoom = d3.zoom()
      .scaleExtent([0.2, 5])
      .on('zoom', (event) => {
        container.attr('transform', event.transform);
      });

    svg.call(zoom);

    const zoomInBtn = document.getElementById('zoom-in');
    const zoomOutBtn = document.getElementById('zoom-out');
    const zoomResetBtn = document.getElementById('zoom-reset');

    if (zoomInBtn) {
      zoomInBtn.addEventListener('click', () => {
        svg.transition().duration(300).call(zoom.scaleBy, 1.3);
      });
    }

    if (zoomOutBtn) {
      zoomOutBtn.addEventListener('click', () => {
        svg.transition().duration(300).call(zoom.scaleBy, 0.7);
      });
    }

    if (zoomResetBtn) {
      zoomResetBtn.addEventListener('click', () => {
        const bounds = container.node().getBBox();
        const dx = bounds.width;
        const dy = bounds.height;
        const x = bounds.x + bounds.width / 2;
        const y = bounds.y + bounds.height / 2;
        const scale = 0.9 / Math.max(dx / width, dy / height);
        const translate = [width / 2 - scale * x, height / 2 - scale * y];
        svg.transition()
          .duration(750)
          .call(zoom.transform, d3.zoomIdentity
            .translate(translate[0], translate[1])
            .scale(scale));
      });
    }

    const simulation = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(links).id(d => d.id).distance(50))
      .force('charge', d3.forceManyBody().strength(-120))
      .force('center', d3.forceCenter(width / 2, height / 2));

    const link = container.append('g')
      .selectAll('line')
      .data(links)
      .join('line')
      .attr('class', 'universe-link');

    const node = container.append('g')
      .selectAll('circle')
      .data(nodes)
      .join('circle')
      .attr('class', 'universe-node')
      .attr('r', 8)
      .attr('fill', d => {
        if (!d.explored) return '#666';
        return d.type ? color(d.type) : '#888';
      })
      .attr('stroke', d => d.explored ? '#fff' : '#333')
      .attr('stroke-width', 2)
      .style('cursor', 'pointer')
      .on('click', (event, d) => {
        showSystemDetails(d, systems, stellarObjects, exploredSystems);
      })
      .call(drag(simulation));

    const label = container.append('g')
      .selectAll('text')
      .data(nodes)
      .join('text')
      .attr('class', 'universe-label')
      .attr('dy', -12)
      .text(d => d.name)
      .style('cursor', 'pointer')
      .on('click', (event, d) => {
        showSystemDetails(d, systems, stellarObjects, exploredSystems);
      });

    simulation.on('tick', () => {
      link
        .attr('x1', d => d.source.x)
        .attr('y1', d => d.source.y)
        .attr('x2', d => d.target.x)
        .attr('y2', d => d.target.y);

      node
        .attr('cx', d => d.x)
        .attr('cy', d => d.y);

      label
        .attr('x', d => d.x)
        .attr('y', d => d.y);
    });

    setTimeout(() => {
      const bounds = container.node().getBBox();
      const dx = bounds.width;
      const dy = bounds.height;
      const x = bounds.x + bounds.width / 2;
      const y = bounds.y + bounds.height / 2;
      const scale = 0.9 / Math.max(dx / width, dy / height);
      const translate = [width / 2 - scale * x, height / 2 - scale * y];
      svg.transition()
        .duration(750)
        .call(zoom.transform, d3.zoomIdentity
          .translate(translate[0], translate[1])
          .scale(scale));
    }, 100);

    /**
     * Create D3 drag behavior for simulation nodes.
     * @param {Object} simulation - D3 force simulation.
     * @returns {Object} D3 drag behavior.
     */
    function drag(simulation) {
      function dragStarted(event, d) {
        if (!event.active) simulation.alphaTarget(0.3).restart();
        d.fx = d.x;
        d.fy = d.y;
      }
      function dragged(event, d) {
        d.fx = event.x;
        d.fy = event.y;
      }
      function dragEnded(event, d) {
        if (!event.active) simulation.alphaTarget(0);
        d.fx = null;
        d.fy = null;
      }
      return d3.drag()
        .on('start', dragStarted)
        .on('drag', dragged)
        .on('end', dragEnded);
    }
  }

  /**
   * Display details about a clicked system in the map sidebar.
   * @param {Object} systemNode - The clicked system node.
   * @param {Array} systems - Full system data.
   * @param {Array} stellarObjects - All stellar objects.
   * @param {Array} exploredSystems - List of explored system IDs.
   */
  async function showSystemDetails(systemNode, systems, stellarObjects, exploredSystems) {
    const detailsDiv = document.getElementById('system-details');
    const system = systems.find(s => s.id === systemNode.id);

    if (!system) {
      detailsDiv.textContent = await _resolveMessageText('ui.system_details.not_found');
      return;
    }

    const template = await window.gameHelpers.loadTemplate('./templates/system-details.html');
    detailsDiv.innerHTML = template;

    document.getElementById('system-name').textContent = system.name;

    if (!exploredSystems.includes(system.id)) {
      document.getElementById('system-status').textContent = await _resolveMessageText('ui.system_details.unexplored');
      document.getElementById('unexplored-message').classList.remove('hidden');
      document.getElementById('explored-content').classList.add('hidden');
      return;
    }

    document.getElementById('system-status').textContent = await _resolveMessageText('ui.system_details.explored');
    document.getElementById('unexplored-message').classList.add('hidden');
    document.getElementById('explored-content').classList.remove('hidden');

    const systemObjects = stellarObjects.filter(obj => obj.location === system.id);
    const objectsList = document.getElementById('stellar-objects-list');
    objectsList.innerHTML = '';

    if (systemObjects.length > 0) {
      const itemTemplate = await window.gameHelpers.loadTemplate('./templates/stellar-object-item.html');
      for (const obj of systemObjects) {
        const itemDiv = document.createElement('div');
        itemDiv.innerHTML = itemTemplate;
        const item = itemDiv.firstElementChild;

        item.querySelector('#object-name').textContent = obj.name;
        item.querySelector('#object-type').textContent = obj.type;
        item.querySelector('#object-class').textContent = obj.className;
        item.querySelector('#object-owner').textContent = obj.owner
          ? await _resolveMessageText('ui.system_details.owner', { owner: obj.owner })
          : await _resolveMessageText('ui.independent_owner');

        objectsList.appendChild(item);
      }
    } else {
      const noObjects = document.createElement('p');
      noObjects.textContent = await _resolveMessageText('ui.system_details.no_objects');
      objectsList.appendChild(noObjects);
    }

    const connections = await Promise.all(Object.keys(system.connections)
      .map(id => _resolveMessageText('ui.system_details.connection', { systemId: id })));
    document.getElementById('system-connections').textContent = connections.length > 0
      ? connections.join(', ')
      : await _resolveMessageText('ui.none');
  }

  const api = {
    init,
    loadModal,
    closeModal,
    displayErrorMessage,
    openPlayerStatusModal,
    openCorporationStatusModal,
    openCompanyManagementModal: (companyName) => companyModal.openCompanyManagementModal(companyName),
    openTradeModal: (stellarObject) => tradeModal.openTradeModal(stellarObject),
    openStockModal: (stellarObject) => stockModal.openStockModal(stellarObject),
    openEconomyModal: () => economyModal.openEconomyModal(),
    openLeaderboardModal: () => leaderboardModal.openLeaderboardModal(),
    openBuildingsModal: (stellarObject, buildableBuildings) =>
      buildingsModal.openBuildingsModal(stellarObject, buildableBuildings),
    openBuildConfirmModal: (request, onCancel) => buildConfirmModal.openBuildConfirmModal(request, onCancel),
    openBuyWorldModal: () => buyWorldModal.openBuyWorldModal(),
    openSellWorldModal: () => buyWorldModal.openSellWorldModal(),
    openUniverseMapModal,
    openJumpPlanner,
    renderUniverseMap,
    showSystemDetails
  };

  if (typeof window !== 'undefined') {
    window.modalManager = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
