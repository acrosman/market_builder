document.addEventListener(
  'DOMContentLoaded',
  async () => {
    const consoleDiv = document.getElementById('game-console');
    const locationStatus = document.getElementById('location-status');
    const shipStatus = document.getElementById('ship-status');
    const locationImage = document.getElementById('location-image');
    const noImagePlaceholder = document.getElementById('no-image-placeholder');
    const jumpPlannerBtn = document.getElementById('jump-planner-btn');
    const universeMapBtn = document.getElementById('universe-map-btn');
    const saveGameBtn = document.getElementById('save-game-btn');
    const loadGameBtn = document.getElementById('load-game-btn');
    const playerStatusBtn = document.getElementById('player-status-btn');
    const gameSettingsBtn = document.getElementById('game-settings-btn');
    const companyManagementButtons = document.getElementById('company-management-buttons');
    const commandParser = window.commandParser;

    const commandAliases = {
      l: 'land',
      d: 'dock',
      b: 'build',
      j: 'jump planner',
      s: 'save game'
    };

    // Store current location state for access in other functions
    let currentDockedAt = null;
    let currentLandedOn = null;

    /**
     * Adds a message to the game console.
     * Supports plain text or message template keys (e.g., 'messages:game_start', 'message:key.subkey').
     * @param {string} msg - The message to display.
     * @param {Object} [vars={}] - Optional variables for template substitution.
     */
    function addMessage(msg, vars = {}) {
      if (typeof msg === 'string' && msg.startsWith('messages:')) {
        const messageKey = msg.replace('messages:', '');
        (async () => {
          try {
            const locationState = await window.api.getLocationState();
            const playerName = locationState?.playerState?.name || await resolveMessageText('ui.default_player_name');
            const corporationName = locationState?.playerState?.corporation?.name ||
              await resolveMessageText('ui.default_corporation_name');

            const messages = await window.api.invoke('get-game-messages', messageKey);
            if (messages) {
              if (messages.title) {
                addMessage(`=== ${messages.title} ===`);
              }

              for (const [, message] of Object.entries(messages).filter(([k]) => k !== 'title')) {
                const processedMessage = window.gameHelpers.replaceMessageVariables(message, { playerName, corporationName });
                addMessage(processedMessage);
              }

              addMessage('');
            }
          } catch (error) {
            window.logger.error('Error loading messages:', error);
            addMessage('Error: Unable to load game messages.');
          }
        })();
        return;
      }

      if (typeof msg === 'string' && msg.startsWith('message:')) {
        const messageKey = msg.replace('message:', '');
        (async () => {
          try {
            const locationState = await window.api.getLocationState();
            const playerName = locationState?.playerState?.name || await resolveMessageText('ui.default_player_name');

            const message = await window.api.invoke('get-game-messages', messageKey);
            if (message && typeof message === 'string') {
              const allVars = { playerName, ...vars };
              const processedMessage = window.gameHelpers.replaceMessageVariables(message, allVars);
              addMessage(processedMessage);
            }
          } catch (error) {
            window.logger.error('Error loading message:', error);
            addMessage('Error: Unable to load message.');
          }
        })();
        return;
      }

      const lines = msg.split('\n');
      lines.forEach(line => {
        const p = document.createElement('p');
        p.textContent = line || '\u00A0';
        consoleDiv.appendChild(p);
      });
      consoleDiv.scrollTop = consoleDiv.scrollHeight;
    }

    /**
     * Resolve a message key to its text, substituting template variables.
     * @param {string} messageKey - Dot-delimited message key (e.g., 'commands.route_confirm_prompt').
     * @param {Object} [vars={}] - Variables for token substitution.
     * @param {string} [fallback=''] - Fallback text when message is unavailable.
     * @returns {Promise<string>} Resolved message text.
     */
    async function resolveMessageText(messageKey, vars = {}, fallback = '') {
      return window.gameHelpers.resolveMessageText(messageKey, vars, fallback);
    }

    /**
     * Format the clock reading from the player state as "Day N · Week W (tick t/10)", with the day of the
     * week and the tick of the day both counted from 1 (D-46, D-49).
     * @param {Object} [clock] - `{ dayOfWeek, week, tickOfDay, ticksPerDay }` from the main process.
     * @returns {Promise<string>} The localized clock text, or an empty string with no reading.
     * @example
     * shipClock.textContent = await formatClock(playerState.clock);
     */
    async function formatClock(clock) {
      if (!clock) {
        return '';
      }
      return resolveMessageText('ui.ship_status.clock', {
        dayOfWeek: clock.dayOfWeek,
        week: clock.week,
        tickOfDay: clock.tickOfDay,
        ticksPerDay: clock.ticksPerDay
      });
    }

    /**
     * Fill the game page's static labels, the command input's placeholder and the location image's alt text
     * from game_messages.json. Typed commands match button labels, so this runs before input is accepted.
     * @returns {Promise<void>}
     * @example
     * await applyPageLabels();
     */
    async function applyPageLabels() {
      await window.gameHelpers.applyMessageLabels(document, resolveMessageText);
      document.title = await resolveMessageText('ui.window_title', {}, document.title);
      const input = document.getElementById('game-input');
      if (input) {
        input.placeholder = await resolveMessageText('ui.layout.command_placeholder');
      }
      if (locationImage) {
        locationImage.alt = await resolveMessageText('ui.layout.system_view');
      }
    }

    /**
     * Tell the player where their company's home world is. The player starts in System 1 and travels
     * there (D-32), so the opening console says which world and system to look for.
     * @returns {Promise<void>}
     * @example
     * await showHomeWorld();
     */
    async function showHomeWorld() {
      try {
        const locationState = await window.api.getLocationState();
        const corporation = locationState?.playerState?.corporation;
        const homeWorld = corporation?.homeWorld;
        if (!homeWorld) {
          return;
        }
        addMessage('message:ui.home_world', {
          corporationName: corporation.name,
          objectName: homeWorld.name,
          systemName: homeWorld.systemName
        });
      } catch (error) {
        window.gameHelpers.logClientError('Error showing the home world:', error);
      }
    }

    /**
     * Add one line of text to a list in the properties panel.
     * @param {HTMLElement} container - The list element.
     * @param {string} className - Class for the line.
     * @param {string} text - The line's text.
     * @returns {void}
     * @example
     * appendPropertyLine(buildingsElement, 'obj-building', 'Farm, making Wheat');
     */
    function appendPropertyLine(container, className, text) {
      const line = document.createElement('div');
      line.className = className;
      line.textContent = text;
      container.appendChild(line);
    }

    /**
     * Display all properties of a stellar object in the console.
     * @param {Object} obj - The stellar object to display.
     * @returns {Promise<void>}
     * @example
     * await displayStellarObjectProperties(locationState.objects[0]);
     */
    async function displayStellarObjectProperties(obj) {
      try {
        const template = await window.gameHelpers.loadTemplate('./templates/stellar-object-properties.html');
        const tempDiv = document.createElement('div');
        tempDiv.innerHTML = template;
        const propertiesElement = tempDiv.firstElementChild;

        propertiesElement.querySelector('.obj-name').textContent = obj.name;
        propertiesElement.querySelector('.obj-type').textContent = obj.type;
        propertiesElement.querySelector('.obj-class').textContent = obj.className;
        propertiesElement.querySelector('.obj-owner').textContent = obj.owner;
        propertiesElement.querySelector('.obj-value').textContent = obj.value.toLocaleString();
        propertiesElement.querySelector('.obj-wallet').textContent = Number(obj.wallet || 0).toLocaleString();

        if (obj.population && obj.population.limit > 0) {
          const popPercent = ((obj.population.current / obj.population.limit) * 100).toFixed(1);
          propertiesElement.querySelector('.obj-population').textContent = obj.population.current.toLocaleString();
          propertiesElement.querySelector('.obj-population-limit').textContent = obj.population.limit.toLocaleString();
          propertiesElement.querySelector('.obj-population-percent').textContent = popPercent;
          propertiesElement.querySelector('.obj-growth-rate').textContent = obj.population.growthRate;
        } else {
          propertiesElement.querySelector('.population-section').classList.add('hidden');
        }

        if (obj.capabilities.buildings) {
          const slots = obj.buildingSlots || { used: 0, limit: obj.buildingLimit || 0 };
          propertiesElement.querySelector('.obj-building-slots').textContent =
            await resolveMessageText('properties.building_slots_value', slots);

          // One line per building type and product, mothballed ones apart, with how many there are (D-52, D-60, M3.3).
          const buildingsElement = propertiesElement.querySelector('.obj-buildings');
          const summary = Array.isArray(obj.buildingSummary) ? obj.buildingSummary : [];
          if (summary.length === 0) {
            buildingsElement.textContent = await resolveMessageText('ui.none');
          }
          for (const building of summary) {
            const key = `properties.${building.productLabel ? 'building_making' : 'building_entry'}${building.count > 1 ? '_count' : ''}`;
            const text = await resolveMessageText(key, building);
            appendPropertyLine(buildingsElement, 'obj-building', building.mothballed
              ? await resolveMessageText('properties.building_mothballed', { building: text })
              : text);
          }

          // One line per building under construction, with the ticks left.
          const construction = Array.isArray(obj.constructionSummary) ? obj.constructionSummary : [];
          const constructionElement = propertiesElement.querySelector('.obj-construction');
          for (const entry of construction) {
            const key = entry.productLabel ? 'properties.construction_making' : 'properties.construction_entry';
            appendPropertyLine(constructionElement, 'obj-construction-entry', await resolveMessageText(key, entry));
          }
          if (construction.length === 0) {
            propertiesElement.querySelector('.construction-list').classList.add('hidden');
          }
        } else {
          propertiesElement.querySelector('.buildings-section').classList.add('hidden');
        }

        const capabilityNames = ['market', 'buildings', 'shipyard', 'shields', 'cannons', 'fighters', 'resistance'];
        const capabilities = [];
        for (const name of capabilityNames) {
          if (obj.capabilities[name]) {
            capabilities.push(await resolveMessageText(`ui.capabilities.${name}`, {}, name));
          }
        }
        // TODO(#43): the list separator is code, not a message (see the build menu's separators too).
        propertiesElement.querySelector('.obj-capabilities').textContent =
          capabilities.join(', ') || await resolveMessageText('ui.none');

        if (obj.capabilities.fighters && obj.fighters > 0) {
          propertiesElement.querySelector('.obj-fighters').textContent = obj.fighters;
        } else {
          propertiesElement.querySelector('.fighters-section').classList.add('hidden');
        }

        if (obj.productivityModifiers) {
          propertiesElement.querySelector('.obj-prod-metal').textContent = obj.productivityModifiers.metal;
          propertiesElement.querySelector('.obj-prod-food').textContent = obj.productivityModifiers.food;
          propertiesElement.querySelector('.obj-prod-chemicals').textContent = obj.productivityModifiers.chemicals;
          propertiesElement.querySelector('.obj-prod-energy').textContent = obj.productivityModifiers.energy;
        }

        if (obj.marketState) {
          const inventoryCount = Object.keys(obj.marketState.inventory || {}).length;
          propertiesElement.querySelector('.obj-market').textContent = inventoryCount > 0
            ? JSON.stringify(obj.marketState.inventory, null, 2)
            : await resolveMessageText('ui.market_empty');
        } else {
          propertiesElement.querySelector('.market-section').classList.add('hidden');
        }

        await window.gameHelpers.applyMessageLabels(propertiesElement, resolveMessageText);
        consoleDiv.appendChild(propertiesElement);
        consoleDiv.scrollTop = consoleDiv.scrollHeight;
      } catch (error) {
        window.logger.error('Error displaying stellar object properties:', error);
        addMessage('message:ui.object_properties_error');
      }
    }

    /**
     * Refresh the location display panel and update navigation buttons.
     */
    async function updateLocationDisplay() {
      const locationState = await window.api.getLocationState();
      if (!locationState) return;

      currentDockedAt = locationState.playerState?.dockedAt ?? null;
      currentLandedOn = locationState.playerState?.landedOn ?? null;

      window.logger.debug('[DEBUG updateLocationDisplay] currentDockedAt:', currentDockedAt);
      window.logger.debug('[DEBUG updateLocationDisplay] currentLandedOn:', currentLandedOn);
      window.logger.debug('[DEBUG updateLocationDisplay] locationState.playerState:', locationState.playerState);

      const system = locationState.system;
      if (!system) return;
      const objects = locationState.objects || [];

      const totalPopulation = objects.reduce((sum, obj) => sum + (obj.population?.current || 0), 0);
      const objectsList = objects.map(obj => `${obj.type} (${obj.className})`).join(', ');

      try {
        const template = await window.gameHelpers.loadTemplate('./templates/location-status.html');
        locationStatus.innerHTML = template;

        document.getElementById('system-name').textContent = system.name;
        document.getElementById('objects-list').textContent = objectsList || await resolveMessageText('ui.none');
        document.getElementById('total-population').textContent = totalPopulation.toLocaleString();

        const statusEl = document.getElementById('current-location-status');
        const locationPopulationEl = document.getElementById('location-population');
        if (currentDockedAt !== null || currentLandedOn !== null) {
          const objectId = currentDockedAt !== null ? currentDockedAt : currentLandedOn;
          const object = objects.find(obj => obj.id === objectId);
          if (object) {
            const status = await resolveMessageText(currentDockedAt !== null ? 'ui.docked_at' : 'ui.landed_on');
            statusEl.classList.remove('hidden');
            document.getElementById('location-type').textContent = status;
            document.getElementById('location-name').textContent = object.name;
            document.getElementById('location-owner').textContent = object.owner ||
              await resolveMessageText('ui.independent_owner');

            if (object.population) {
              locationPopulationEl.classList.remove('hidden');
              document.getElementById('location-population-current').textContent = object.population.current.toLocaleString();
              document.getElementById('location-population-limit').textContent = object.population.limit.toLocaleString();
            } else {
              locationPopulationEl.classList.add('hidden');
            }
          }
        } else {
          statusEl.classList.add('hidden');
          locationPopulationEl.classList.add('hidden');
        }
      } catch (error) {
        window.logger.error('Error loading location status template:', error);
        locationStatus.textContent = await resolveMessageText('ui.location_status_fallback', { systemName: system.name });
      }

      let imageToShow = system.image;
      if (currentDockedAt !== null || currentLandedOn !== null) {
        const objectId = currentDockedAt !== null ? currentDockedAt : currentLandedOn;
        const object = objects.find(obj => obj.id === objectId);
        window.logger.debug('[DEBUG updateLocationDisplay] Landed/Docked object:', object);
        window.logger.debug('[DEBUG updateLocationDisplay] Object landedImage:', object?.landedImage);
        if (object && object.landedImage) {
          imageToShow = object.landedImage;
        }
      }
      window.logger.debug('[DEBUG updateLocationDisplay] Final imageToShow:', imageToShow);

      if (imageToShow) {
        const adjustedPath = imageToShow.startsWith('data/') ? `../${imageToShow}` : imageToShow;
        locationImage.src = adjustedPath;
        locationImage.style.display = 'block';
        if (noImagePlaceholder) noImagePlaceholder.style.display = 'none';
      } else {
        locationImage.src = '';
        locationImage.style.display = 'none';
        if (noImagePlaceholder) noImagePlaceholder.style.display = 'block';
      }

      let buildableBuildings = [];
      try {
        buildableBuildings = await window.api.invoke('get-buildable-buildings');
      } catch (error) {
        window.logger.error('Error loading buildable buildings:', error);
      }
      await window.navigationHandlers.updateAvailableActions(locationState, buildableBuildings || []);
    }

    /**
     * Refresh the ship status panel with current player state.
     */
    async function updateShipStatus() {
      const locationState = await window.api.getLocationState();
      if (!locationState) return;

      const settings = await window.api.getGameSettings();
      const ships = await window.api.getShipData();
      const shipType = settings.initial_ship;
      const shipData = ships[shipType];

      const playerState = locationState.playerState || {
        shipEnergy: shipData.energy,
        shipMaxEnergy: shipData.energy
      };

      const goodsData = await window.api.invoke('get-goods-data');
      // Own cargo and the company's cargo both fill the hold (D-96).
      const cargoUsed = window.gameHelpers.calculateHoldMass(playerState, goodsData);

      let statusText = await resolveMessageText('ui.ship_status.in_space');
      const objects = locationState.objects || [];
      if (playerState.dockedAt !== null) {
        const dockedObject = objects.find(obj => obj.id === playerState.dockedAt);
        const objectName = dockedObject?.name || await resolveMessageText('ui.ship_status.unknown_station');
        statusText = await resolveMessageText('ui.ship_status.docked', { objectName });
      } else if (playerState.landedOn !== null && playerState.landedOn !== undefined) {
        const landedObject = objects.find(obj => obj.id === playerState.landedOn);
        const objectName = landedObject?.name || await resolveMessageText('ui.ship_status.unknown_planet');
        statusText = await resolveMessageText('ui.ship_status.landed', { objectName });
      }

      try {
        const template = await window.gameHelpers.loadTemplate('./templates/ship-status.html');
        shipStatus.innerHTML = template;

        document.getElementById('ship-type').textContent = shipType;
        document.getElementById('ship-status-text').textContent = statusText;
        document.getElementById('ship-clock').textContent = await formatClock(playerState.clock);
        document.getElementById('ship-hp').textContent = shipData.hitPoints;
        document.getElementById('ship-max-hp').textContent = shipData.hitPoints;
        document.getElementById('ship-cargo').textContent = cargoUsed.toFixed(2);
        document.getElementById('ship-max-cargo').textContent = shipData.cargoCapacity;
        document.getElementById('ship-shields').textContent = shipData.shields;
        document.getElementById('ship-max-shields').textContent = shipData.shields;
        document.getElementById('ship-energy').textContent = playerState.shipEnergy;
        document.getElementById('ship-max-energy').textContent = playerState.shipMaxEnergy;
        await window.gameHelpers.applyMessageLabels(shipStatus, resolveMessageText);
      } catch (error) {
        window.logger.error('Error loading ship status template:', error);
        shipStatus.textContent = await resolveMessageText('ui.ship_status_fallback', { shipType });
      }
    }

    /**
     * Refresh company management buttons for all player-controlled companies.
     */
    async function refreshCompanyManagementButtons() {
      if (!companyManagementButtons) {
        return;
      }

      while (companyManagementButtons.firstChild) {
        companyManagementButtons.removeChild(companyManagementButtons.firstChild);
      }

      try {
        const companies = await window.api.invoke('get-player-companies');
        if (!Array.isArray(companies) || companies.length === 0) {
          return;
        }

        companies.forEach((company) => {
          const companyButton = document.createElement('button');
          companyButton.classList.add('action-btn');
          companyButton.textContent = company.name;
          companyButton.addEventListener('click', () => {
            window.modalManager.openCompanyManagementModal(company.name);
          });
          companyManagementButtons.appendChild(companyButton);
        });
      } catch (error) {
        window.logger.error('Error refreshing company management buttons:', error);
      }
    }

    // --- Initialize sub-modules ---

    window.navigationHandlers.init({
      api: window.api,
      commandParser,
      commandAliases,
      addMessage,
      resolveMessageText,
      updateLocationDisplay,
      updateShipStatus,
      displayStellarObjectProperties,
      closeModal: () => window.modalManager.closeModal(),
      openTradeModal: (obj) => window.modalManager.openTradeModal(obj),
      openBuildingsModal: (obj, buildableBuildings) => window.modalManager.openBuildingsModal(obj, buildableBuildings),
      openBuyWorldModal: () => window.modalManager.openBuyWorldModal(),
      openSellWorldModal: () => window.modalManager.openSellWorldModal(),
      openStockModal: (obj) => window.modalManager.openStockModal(obj),
      refreshCompanyManagementButtons
    });

    window.modalManager.init({
      api: window.api,
      addMessage,
      resolveMessageText,
      updateLocationDisplay,
      updateShipStatus,
      executeJumpSequence: (route) => window.navigationHandlers.executeJumpSequence(route),
      refreshCompanyManagementButtons
    });

    // --- Game startup ---

    await applyPageLabels();
    addMessage('messages:game_start');
    addMessage('message:ui.welcome');
    addMessage('message:ui.help_prompt');
    await showHomeWorld();

    await updateLocationDisplay();
    await updateShipStatus();
    await refreshCompanyManagementButtons();

    if (locationImage) {
      locationImage.addEventListener('error', () => {
        locationImage.style.display = 'none';
        if (noImagePlaceholder) noImagePlaceholder.style.display = 'block';
      });

      locationImage.addEventListener('load', () => {
        if (noImagePlaceholder) noImagePlaceholder.style.display = 'none';
        locationImage.style.display = 'block';
      });
    }

    // --- Command input ---

    const input = document.getElementById('game-input');
    let isProcessingInputCommand = false;

    input.addEventListener('keydown', async (event) => {
      if (event.key !== 'Enter') return;
      if (isProcessingInputCommand) return;

      const rawCommand = input.value.trim();
      if (!rawCommand) return;

      isProcessingInputCommand = true;
      input.value = '';

      try {
        await window.navigationHandlers.executeInputCommand(rawCommand);
      } finally {
        isProcessingInputCommand = false;
      }
    });

    // --- Save / Load ---

    saveGameBtn.addEventListener('click', () => {
      addMessage('message:save_load.saving');
      window.api.send('save-game');
    });

    window.api.receive('save-game-result', (result) => {
      if (result.success) {
        addMessage('message:save_load.save_success', { savePath: result.savePath });
      } else {
        addMessage('message:save_load.save_failed', { reason: result.reason });
      }
    });

    loadGameBtn.addEventListener('click', async () => {
      try {
        const result = await window.api.invoke('open-load-game-dialog');
        if (result.success && result.filePath) {
          addMessage('message:save_load.loading');
          window.api.send('load-game', result.filePath);
        }
      } catch (error) {
        window.logger.error('Error opening load game dialog:', error);
        addMessage('message:save_load.load_dialog_error');
      }
    });

    window.api.receive('save-files-list', (saveFiles) => {
      if (saveFiles.length === 0) {
        addMessage('message:save_load.no_saves');
        return;
      }
      const mostRecentSave = saveFiles[saveFiles.length - 1];
      addMessage('message:save_load.load_recent', { savePath: mostRecentSave });
      window.api.send('load-game', mostRecentSave);
    });

    window.api.receive('load-game-error', (result) => {
      addMessage('message:save_load.load_failed', { reason: result.reason });
    });

    window.api.receive('load-game-result', (result) => {
      if (result.success) {
        addMessage('message:save_load.load_success');
        updateLocationDisplay();
        updateShipStatus();
        refreshCompanyManagementButtons();
      } else {
        addMessage('message:save_load.load_failed', { reason: result.reason });
      }
    });

    // --- Static UI button wiring ---

    playerStatusBtn.addEventListener('click', () => window.modalManager.openPlayerStatusModal());
    universeMapBtn.addEventListener('click', () => window.modalManager.openUniverseMapModal());
    document.getElementById('economy-btn')?.addEventListener('click', () => window.modalManager.openEconomyModal());
    document.getElementById('leaderboard-btn')?.addEventListener('click', () => window.modalManager.openLeaderboardModal());
    jumpPlannerBtn.addEventListener('click', () => window.modalManager.openJumpPlanner());

    gameSettingsBtn.addEventListener('click', () => {
      addMessage('message:settings.not_implemented');
    });
  },
  { once: true }
);
