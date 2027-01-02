(function () {
  /** Waits and trips shorter than this many days print a line for each day (D-145). */
  const DAY_LINES_BELOW = 7;

  // Context references set during init()
  let _api;
  let _commandParser;
  let _commandAliases;
  let _addMessage;
  let _resolveMessageText;
  let _updateLocationDisplay;
  let _updateShipStatus;
  let _displayStellarObjectProperties;
  let _closeModal;
  let _openTradeModal;
  let _openBuildingsModal;
  let _openBuyWorldModal;
  let _openSellWorldModal;
  let _openStockModal;
  let _refreshCompanyManagementButtons;

  // True while an action (jump, jump sequence, dock, land, take off, wait) is in flight. Buttons
  // rendered during it stay disabled, so a re-render mid-sequence can't re-enable them.
  let _busy = false;

  // Set while a jump sequence waits for its current hop; the one jump-result listener hands the result to it.
  let _pendingJumpResolve = null;

  // The advance controls in game.html and the request each sends to advance-time (checked again in main).
  const ADVANCE_BUTTONS = [
    ['advance-day-btn', { mode: 'days', days: 1 }],
    ['advance-week-btn', { mode: 'days', days: 7 }],
    ['advance-until-btn', { mode: 'until' }]
  ];

  /**
   * Initialize the navigation handlers module with shared game context.
   * Registers IPC receive handlers for all navigation results.
   * @param {Object} context - Shared game context.
   * @param {Object} context.api - window.api IPC bridge.
   * @param {Object} context.commandParser - Parsed command utilities.
   * @param {Object} context.commandAliases - Command alias map.
   * @param {Function} context.addMessage - Display a message in the console.
   * @param {Function} context.resolveMessageText - Resolve a localized message string.
   * @param {Function} context.updateLocationDisplay - Refresh the location display.
   * @param {Function} context.updateShipStatus - Refresh the ship status panel.
   * @param {Function} context.displayStellarObjectProperties - Display object details.
   * @param {Function} context.closeModal - Close the currently open modal.
   * @param {Function} context.openTradeModal - Open the trade modal for an object.
   * @param {Function} context.openBuildingsModal - Open the buildings modal for an object.
   * @param {Function} context.openBuyWorldModal - Open the purchase window for the world the ship is at (M3.1).
   * @param {Function} context.openSellWorldModal - Open the sale window for it (M4.1c).
   * @param {Function} [context.openStockModal] - Open the company stock modal for an object (M2.2).
   * @param {Function} [context.refreshCompanyManagementButtons] - Rebuild the companies' buttons (M3.2).
   */
  function init(context) {
    _api = context.api;
    _commandParser = context.commandParser;
    _commandAliases = context.commandAliases;
    _addMessage = context.addMessage;
    _resolveMessageText = context.resolveMessageText;
    _updateLocationDisplay = context.updateLocationDisplay;
    _updateShipStatus = context.updateShipStatus;
    _displayStellarObjectProperties = context.displayStellarObjectProperties;
    _closeModal = context.closeModal;
    _openTradeModal = context.openTradeModal;
    _openBuildingsModal = context.openBuildingsModal;
    _openBuyWorldModal = context.openBuyWorldModal;
    _openSellWorldModal = context.openSellWorldModal;
    _openStockModal = context.openStockModal;
    _refreshCompanyManagementButtons = context.refreshCompanyManagementButtons || (() => {});
    _busy = false;
    _pendingJumpResolve = null;

    _api.receive('jump-result', async (result) => {
      // A jump sequence handles its own hops, and finishes the action only when the whole route is done.
      if (_pendingJumpResolve) {
        const resolve = _pendingJumpResolve;
        _pendingJumpResolve = null;
        resolve(result);
        return;
      }

      if (result.success) {
        _addMessage('message:navigation.jump_success', { systemName: result.locationState.system.name });
        _showTimeReport(result);
        await _updateLocationDisplay();
        await _updateShipStatus();
      } else {
        _addMessage('message:navigation.jump_failed', { reason: result.reason });
      }
      _finishAction();
    });

    _api.receive('dock-result', async (result) => {
      if (result.success) {
        _addMessage('message:navigation.dock_success', { objectName: result.dockedObject.name });
        if (result.dockedObject.description) {
          _addMessage(result.dockedObject.description);
        }
        await _displayStellarObjectProperties(result.dockedObject);
        _showTimeReport(result);
        await _updateLocationDisplay();
        await _updateShipStatus();
      } else {
        _addMessage('message:navigation.dock_failed', { reason: result.reason });
      }
      _finishAction();
    });

    _api.receive('land-result', async (result) => {
      if (result.success) {
        _addMessage('message:navigation.land_success', { objectName: result.landedObject.name });
        if (result.landedObject.description) {
          _addMessage(result.landedObject.description);
        }
        await _displayStellarObjectProperties(result.landedObject);
        _showTimeReport(result);
        await _updateLocationDisplay();
        await _updateShipStatus();
      } else {
        _addMessage('message:navigation.land_failed', { reason: result.reason });
      }
      _finishAction();
    });

    _api.receive('takeoff-result', async (result) => {
      if (result.success) {
        _addMessage('message:navigation.takeoff_success');
        _showTimeReport(result);
        await _updateLocationDisplay();
        await _updateShipStatus();
      } else {
        _addMessage('message:navigation.takeoff_failed', { reason: result.reason });
      }
      _finishAction();
    });

    ADVANCE_BUTTONS.forEach(([buttonId, request]) => {
      const button = document.getElementById(buttonId);
      if (button) {
        button.addEventListener('click', () => handleAdvance(request));
      }
    });
  }

  /**
   * Show what happened while an action spent time: each notice (such as construction finishing), then for each day that
   * ended a line with what the player's worlds earned and paid, any new warning, and at a week's end its summary.
   * Waits of a week or more leave out the daily lines (D-145) and gather each week's warnings together. Days on which
   * the player has no buildings running have no daily line.
   * @param {{notices?: Object[], days?: Object[]}} result - An action result from the main process.
   * @example
   * _showTimeReport(jumpResult);
   */
  function _showTimeReport(result) {
    const days = result?.days || [];
    const showDays = days.length < DAY_LINES_BELOW;
    let warnings = [];
    const showWarnings = () => {
      _showAlerts(warnings);
      warnings = [];
    };
    const summaries = days.flatMap((day) => day?.weekly || []);
    const inSummary = (alert, { week }) => summaries.some((summary) => summary.week === week &&
      summary.companyName === alert.companyName && summary.attention.some(({ key }) => key === alert.key));
    (result?.notices || []).forEach((notice) => {
      _addMessage(`message:time.notices.${notice.type}`, notice);
    });
    days.forEach((day) => {
      if (showDays && day?.player?.buildings > 0) {
        // Days the company's factories bought inputs name that cost too (M2.3)
        const inputs = day.player.inputs || 0;
        _addMessage(inputs > 0 ? 'message:time.day_summary_factories' : 'message:time.day_summary', {
          dayOfWeek: day.dayOfWeek,
          week: day.week,
          revenue: day.player.revenue,
          upkeep: day.player.upkeep,
          inputs,
          net: day.player.net
        });
      }
      // A warning still true when its week ends in this same wait is left to that week's summary
      warnings.push(...(day?.alerts || []).filter((alert) => !inSummary(alert, day)));
      if (showDays || day?.weekly?.length > 0) {
        showWarnings();
      }
      (day?.weekly || []).forEach(_showWeek);
      _showSolvency(day?.solvency);
    });
    showWarnings();
  }

  /**
   * Show what the bank did about the player's companies at a week's end (M3.2): overdrafts covered, warnings, seizures. A
   * dissolved company's button goes away.
   * @param {Object[]} [events=[]] - `solvency` from a day's report.
   * @returns {void}
   * @example
   * _showSolvency(day.solvency);
   */
  function _showSolvency(events = []) {
    const own = events.filter(({ isPlayer }) => isPlayer);
    own.forEach((event) => {
      const { messageKey, vars } = window.gameHelpers.describeBankEvent(event);
      _addMessage(`message:${messageKey}`, vars);
    });
    if (own.some(({ type }) => type === 'company_dissolved')) {
      _refreshCompanyManagementButtons();
    }
  }

  /**
   * Show warnings about the player's companies (D-144), one line for each world.
   * @param {Object[]} alerts - `{ key, type, ... }` from a day's report or a weekly summary.
   * @returns {void}
   * @example
   * _showAlerts(day.alerts);
   */
  function _showAlerts(alerts) {
    window.gameHelpers.describeAlerts(alerts).forEach(({ messageKey, vars }) => _addMessage(`message:${messageKey}`, vars));
  }

  /**
   * Show a company's week: what it sold and spent, how its cash and net worth changed, and what needs attention (D-145).
   * @param {Object} summary - From a day's report, on the last day of a week.
   * @returns {void}
   * @example
   * _showWeek(day.weekly[0]);
   */
  function _showWeek(summary) {
    const { formatSigned } = window.gameHelpers;
    const amount = key => Number(summary[key]).toLocaleString();
    const key = summary.administration > 0 ? 'week_summary_administration' : 'week_summary';
    _addMessage(`message:time.${key}`, {
      week: summary.week,
      companyName: summary.companyName,
      sales: amount('sales'),
      inputs: amount('inputs'),
      upkeep: amount('upkeep'),
      administration: Number(summary.administration || 0).toLocaleString(),
      interest: amount('interest'),
      net: formatSigned(summary.net),
      cash: amount('cash'),
      cashChange: formatSigned(summary.cashChange),
      netWorth: amount('netWorth'),
      netWorthChange: formatSigned(summary.netWorthChange)
    });
    _showAlerts(summary.attention);
  }

  /**
   * Re-enable action buttons after an operation completes. Buttons marked `data-unavailable="true"` (a
   * jump while docked or landed, a feature not built yet) stay disabled (#71).
   */
  function _enableAllButtons() {
    document.querySelectorAll('.action-btn').forEach(btn => {
      btn.disabled = btn.dataset.unavailable === 'true';
    });
  }

  /**
   * Disable all action buttons while an operation is in progress.
   */
  function _disableAllButtons() {
    document.querySelectorAll('.action-btn').forEach(btn => {
      btn.disabled = true;
    });
  }

  /**
   * Apply the busy state for command-driven actions.
   */
  function _startAction() {
    _busy = true;
    _disableAllButtons();
    setCommandInputBusy(true);
  }

  /**
   * Clear busy state after command-driven actions complete.
   */
  function _finishAction() {
    _busy = false;
    _enableAllButtons();
    setCommandInputBusy(false);
  }

  /**
   * Enable or disable the command input while an action is in progress.
   * @param {boolean} isBusy - True when command input should be disabled.
   */
  function setCommandInputBusy(isBusy) {
    const input = document.getElementById('game-input');
    if (input) {
      input.disabled = isBusy;
    }
  }

  /**
   * Return all command-addressable buttons from the game interface.
   * @returns {HTMLButtonElement[]} List of command buttons.
   */
  function getCommandButtons() {
    const selectors = [
      '#jump-planner-btn',
      '#universe-map-btn',
      '#economy-btn',
      '#leaderboard-btn',
      '#save-game-btn',
      '#load-game-btn',
      '#player-status-btn',
      '#game-settings-btn',
      '#jump-buttons .action-btn',
      '#local-buttons .action-btn',
      '#time-buttons .action-btn'
    ];
    return selectors.flatMap((selector) => Array.from(document.querySelectorAll(selector)));
  }

  /**
   * Click a button if available; display an unavailable message if disabled.
   * @param {HTMLButtonElement|null} button - Button to execute.
   * @returns {boolean} True when a matching button was found.
   */
  function executeCommandButton(button) {
    if (!button) {
      return false;
    }

    const commandLabel = button.textContent.trim();
    if (button.disabled) {
      _addMessage('message:commands.unavailable', { command: commandLabel });
      return true;
    }

    button.click();
    return true;
  }

  /**
   * Execute the first available local action button matching the given action name.
   * @param {string} actionName - Local action dataset name (e.g. 'dock', 'land').
   * @returns {boolean} True if a matching local action button was found.
   */
  function executeLocalActionShortcut(actionName) {
    const localButtons = Array.from(document.querySelectorAll('#local-buttons .action-btn'))
      .filter((button) => button.dataset.action === actionName);

    if (localButtons.length === 0) {
      _addMessage('message:commands.no_action_available', { action: actionName });
      return true;
    }

    const availableButton = localButtons.find((button) => !button.disabled) || localButtons[0];
    return executeCommandButton(availableButton);
  }

  /**
   * Initiate a jump to the target system.
   * @param {number} targetSystemId - Destination system ID.
   */
  function handleJump(targetSystemId) {
    _addMessage('message:navigation.jumping', { systemId: targetSystemId });
    _startAction();
    _api.send('jump-to-system', targetSystemId);
  }

  /**
   * Request docking at the specified station.
   * @param {number|string} objectId - Station object ID.
   * @param {string} objectName - Station display name.
   */
  function handleDock(objectId, objectName) {
    _addMessage('message:navigation.docking_request', { objectName });
    _startAction();
    _api.send('dock-at-station', objectId);
  }

  /**
   * Request landing on the specified planet or asteroid.
   * @param {number|string} objectId - Stellar object ID.
   * @param {string} objectName - Object display name.
   */
  function handleLand(objectId, objectName) {
    _addMessage('message:navigation.landing_request', { objectName });
    _startAction();
    const numericObjectId = typeof objectId === 'string' ? parseInt(objectId, 10) : objectId;
    _api.send('land-on-surface', numericObjectId);
  }

  /**
   * Initiate takeoff from current docked or landed position.
   */
  function handleTakeOff() {
    _addMessage('message:navigation.taking_off');
    _startAction();
    _api.send('take-off');
  }

  /**
   * Pass time: a number of days, or until something happens. The advance controls (like every action
   * button) stay disabled until the main process answers.
   * @param {{mode: string, days?: number}} request - Sent to `advance-time`; the main process validates it.
   * @returns {Promise<void>}
   * @example
   * await handleAdvance({ mode: 'days', days: 1 });
   */
  async function handleAdvance(request) {
    _addMessage('message:time.waiting');
    _startAction();
    try {
      const result = await _api.invoke('advance-time', request);
      if (result?.success) {
        _showTimeReport(result);
        _addMessage('message:time.advanced', {
          days: result.daysAdvanced,
          dayOfWeek: result.clock.dayOfWeek,
          week: result.clock.week
        });
        if (result.mode === 'until') {
          _addMessage(`message:time.stop_reasons.${result.stopReason}`);
        }
        await _updateLocationDisplay();
        await _updateShipStatus();
      } else {
        _addMessage('message:time.advance_failed', { reason: result?.reason });
      }
    } catch (error) {
      window.gameHelpers.logClientError('Error advancing time:', error);
      _addMessage('message:time.advance_error');
    } finally {
      _finishAction();
    }
  }

  /**
   * Validate a destination, calculate route, prompt for confirmation, then jump.
   * @param {number} destinationId - Destination system ID.
   */
  async function offerRouteAndJump(destinationId) {
    const locationState = await _api.getLocationState();
    if (!locationState) {
      return;
    }

    const dockedAt = locationState.playerState?.dockedAt;
    const landedOn = locationState.playerState?.landedOn;
    if ((dockedAt !== null && dockedAt !== undefined) || (landedOn !== null && landedOn !== undefined)) {
      _addMessage('message:commands.takeoff_required');
      return;
    }

    const currentSystemId = locationState.playerState.location;
    if (destinationId === currentSystemId) {
      _addMessage('message:commands.already_here', { systemId: destinationId });
      return;
    }

    const allSystems = await _api.invoke('get-all-systems');
    const destinationExists = Array.isArray(allSystems) && allSystems.some((system) => system.id === destinationId);
    if (!destinationExists) {
      _addMessage('message:commands.system_not_found', { systemId: destinationId });
      return;
    }

    const routeResult = await _api.invoke('calculate-jump-route', {
      start: currentSystemId,
      destination: destinationId
    });

    if (!routeResult.success) {
      _addMessage('message:commands.route_failed', { reason: routeResult.reason });
      return;
    }

    const routeJumps = routeResult.route.length - 1;
    const confirmPrompt = await _resolveMessageText(
      'commands.route_confirm_prompt',
      {
        destinationId,
        jumps: routeJumps,
        cost: routeResult.cost
      },
      `Plot route to System ${destinationId} (${routeJumps} jumps, ${routeResult.cost} ticks) and start jump sequence?`
    );

    if (!window.confirm(confirmPrompt)) {
      _addMessage('message:commands.route_cancelled', { systemId: destinationId });
      return;
    }

    _closeModal();
    await executeJumpSequence(routeResult.route);
  }

  /**
   * Execute a multi-jump sequence, advancing one hop at a time.
   * @param {number[]} route - Ordered array of system IDs, starting with current location.
   */
  async function executeJumpSequence(route) {
    _addMessage('message:jump_planner.sequence_start', { destinationId: route[route.length - 1] });
    _addMessage('message:jump_planner.route_display', { route: route.join(' → ') });

    _startAction();

    for (let i = 1; i < route.length; i++) {
      const targetSystemId = route[i];
      _addMessage('message:jump_planner.jump_progress', {
        systemId: targetSystemId,
        current: i,
        total: route.length - 1
      });

      // The jump-result listener registered in init() resolves this; no listener is added per hop.
      const result = await new Promise((resolve) => {
        _pendingJumpResolve = resolve;
        _api.send('jump-to-system', targetSystemId);
      });

      if (!result.success) {
        _addMessage('message:jump_planner.sequence_failed', {
          systemId: targetSystemId,
          reason: result.reason
        });
        _finishAction();
        return;
      }

      _addMessage('message:jump_planner.arrived', { systemId: targetSystemId });
      _showTimeReport(result);
      await _updateLocationDisplay();
      await _updateShipStatus();

      if (i < route.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }

    _addMessage('message:jump_planner.sequence_complete', { destinationId: route[route.length - 1] });
    _finishAction();
  }

  /**
   * Render dynamic action buttons based on the current location state.
   * Creates jump buttons for connected systems and dock/land/trade/takeoff
   * buttons based on available objects and player status.
   *
   * The buttons exist as soon as this is called; their localized labels are filled in before the
   * returned promise resolves. Typed commands match button labels, so await it before relying on them.
   * @param {Object} locationState - Current location state from the game.
   * @param {Object[]} buildableBuildings - Build options for the current local object; when there are any, the
   *   Buildings button shows.
   * @returns {Promise<void>} Resolves once every label is set.
   * @example
   * await window.navigationHandlers.updateAvailableActions(locationState, buildableBuildings);
   */
  async function updateAvailableActions(locationState, buildableBuildings = []) {
    const jumpButtons = document.getElementById('jump-buttons');
    const localButtons = document.getElementById('local-buttons');

    jumpButtons.innerHTML = '';
    localButtons.innerHTML = '';

    const dockedAt = locationState.playerState?.dockedAt;
    const landedOn = locationState.playerState?.landedOn;
    const isDocked = dockedAt !== null && dockedAt !== undefined;
    const isLanded = landedOn !== null && landedOn !== undefined;

    // [button, message key, vars]; labels are resolved together once every button exists.
    const labels = [];

    /**
     * Create an action button and queue its label.
     * @param {HTMLElement} container - Where the button goes.
     * @param {string} action - data-action value.
     * @param {string} messageKey - Label key under navigation.actions.
     * @param {Object} vars - Label token values.
     * @param {Function} onClick - Click handler.
     * @returns {HTMLButtonElement} The button.
     */
    function addActionButton(container, action, messageKey, vars, onClick) {
      const button = document.createElement('button');
      button.className = 'action-btn';
      button.dataset.action = action;
      button.addEventListener('click', onClick);
      container.appendChild(button);
      labels.push([button, messageKey, vars]);
      return button;
    }

    Object.keys(locationState.system.connections).forEach(systemId => {
      const numSystemId = Number(systemId);
      const button = addActionButton(jumpButtons, 'jump', 'navigation.actions.jump', { systemId: numSystemId },
        () => handleJump(numSystemId));
      button.dataset.targetSystem = numSystemId;
      // A docked or landed ship must take off first (#71); _finishAction leaves unavailable buttons disabled.
      if (isDocked || isLanded) {
        button.dataset.unavailable = 'true';
      }
      button.disabled = isDocked || isLanded || _busy;
    });

    if (isDocked || isLanded) {
      const currentObjectId = isDocked ? locationState.playerState.dockedAt : locationState.playerState.landedOn;
      const currentObject = locationState.objects.find(obj => obj.id === currentObjectId);

      if (currentObject && currentObject.capabilities?.market) {
        addActionButton(localButtons, 'trade', 'navigation.actions.trade', {}, () => _openTradeModal(currentObject));
      }

      if (Array.isArray(buildableBuildings) && buildableBuildings.length > 0) {
        addActionButton(localButtons, 'buildings', 'navigation.actions.buildings', {},
          () => _openBuildingsModal(currentObject, buildableBuildings));
        // A build menu means the player's company controls this world, so it has stock here (M2.2, D-98).
        if (typeof _openStockModal === 'function') {
          addActionButton(localButtons, 'company-stock', 'navigation.actions.company_stock', {},
            () => _openStockModal(currentObject));
        }
      }

      if (currentObject?.forSale) {
        addActionButton(localButtons, 'buy-world', 'navigation.actions.buy_world', {}, () => _openBuyWorldModal());
      }
      if (currentObject?.canSell) {
        addActionButton(localButtons, 'sell-world', 'navigation.actions.sell_world', {}, () => _openSellWorldModal());
      }

      addActionButton(localButtons, 'takeoff', 'navigation.actions.take_off', {}, handleTakeOff);
    } else {
      locationState.objects.forEach(obj => {
        if (obj.type === 'Space Station') {
          const dockButton = addActionButton(localButtons, 'dock', 'navigation.actions.dock', { objectName: obj.name },
            () => handleDock(obj.id, obj.name));
          dockButton.dataset.objectId = obj.id;
        } else if (obj.type === 'Planet' || obj.type === 'Asteroid') {
          const landButton = addActionButton(localButtons, 'land', 'navigation.actions.land', { objectName: obj.name },
            () => handleLand(obj.id, obj.name));
          landButton.dataset.objectId = obj.id;
        }
      });
    }

    // Buttons rendered while an action is in flight (a hop of a jump sequence) start disabled.
    if (_busy) {
      localButtons.querySelectorAll('.action-btn').forEach((button) => {
        button.disabled = true;
      });
    }

    await Promise.all(labels.map(async ([button, messageKey, vars]) => {
      button.textContent = await _resolveMessageText(messageKey, vars);
    }));
  }

  /**
   * Parse and execute a typed command from the game console.
   * Handles numeric system IDs, jump commands, dock/land shortcuts,
   * and button label matching.
   * @param {string} rawCommand - Raw command text from the input field.
   */
  async function executeInputCommand(rawCommand) {
    const normalizedCommand = _commandParser.normalizeCommandText(rawCommand);
    if (!normalizedCommand) {
      return;
    }

    const numericSystemId = _commandParser.parseNumericSystemId(normalizedCommand);
    if (numericSystemId !== null) {
      await offerRouteAndJump(numericSystemId);
      return;
    }

    const canonicalCommand = _commandParser.applyAlias(normalizedCommand, _commandAliases);
    const jumpTargetSystemId = _commandParser.parseJumpSystemId(canonicalCommand);
    if (jumpTargetSystemId !== null) {
      const directJumpButton = document.querySelector(`#jump-buttons .action-btn[data-target-system="${jumpTargetSystemId}"]`);
      if (!executeCommandButton(directJumpButton)) {
        await offerRouteAndJump(jumpTargetSystemId);
      }
      return;
    }

    if (canonicalCommand === 'dock') {
      executeLocalActionShortcut('dock');
      return;
    }

    if (canonicalCommand === 'land') {
      executeLocalActionShortcut('land');
      return;
    }

    if (canonicalCommand === 'build') {
      executeLocalActionShortcut('buildings');
      return;
    }

    const commandButtons = getCommandButtons();
    const exactMatch = commandButtons.find((button) => {
      return _commandParser.normalizeCommandText(button.textContent) === canonicalCommand;
    });
    if (executeCommandButton(exactMatch)) {
      return;
    }

    const labels = commandButtons.map((button) => button.textContent);
    const uniqueMatchLabel = _commandParser.resolveUniqueFirstWord(canonicalCommand, labels);
    if (uniqueMatchLabel) {
      const uniqueMatchButton = commandButtons.find((button) => {
        return _commandParser.normalizeCommandText(button.textContent) === uniqueMatchLabel;
      });
      if (executeCommandButton(uniqueMatchButton)) {
        return;
      }
    }

    _addMessage('message:commands.unknown', { command: rawCommand.trim() });
  }

  const api = {
    init,
    setCommandInputBusy,
    getCommandButtons,
    executeCommandButton,
    executeLocalActionShortcut,
    handleJump,
    handleDock,
    handleLand,
    handleTakeOff,
    handleAdvance,
    offerRouteAndJump,
    executeJumpSequence,
    updateAvailableActions,
    executeInputCommand
  };

  if (typeof window !== 'undefined') {
    window.navigationHandlers = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
