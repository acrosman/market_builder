const navigationHandlers = require('./navigationHandlers');
const { createMessageResolver, createIpcMock } = require('./testFixtures');

describe('navigationHandlers', () => {
  let mockApi;
  let mockContext;

  beforeEach(() => {
    window.gameHelpers = { ...require('./gameHelpers'), logClientError: jest.fn() };
    document.body.innerHTML = `
      <div id="game-console"></div>
      <input id="game-input" />
      <div id="jump-buttons"></div>
      <div id="local-buttons"></div>
      <button id="jump-planner-btn">Jump Planner</button>
      <button id="universe-map-btn">Universe Map</button>
      <button id="save-game-btn">Save Game</button>
      <button id="load-game-btn">Load Game</button>
      <button id="player-status-btn">Player Status</button>
      <button id="game-settings-btn">Game Settings</button>
    `;

    mockApi = {
      send: jest.fn(),
      invoke: jest.fn(),
      receive: jest.fn(),
      getLocationState: jest.fn()
    };

    mockContext = {
      api: mockApi,
      commandParser: {
        normalizeCommandText: jest.fn(text => (text || '').trim().toLowerCase()),
        parseNumericSystemId: jest.fn(() => null),
        parseJumpSystemId: jest.fn(() => null),
        applyAlias: jest.fn(cmd => cmd),
        resolveUniqueFirstWord: jest.fn(() => null)
      },
      commandAliases: { l: 'land', d: 'dock', b: 'build' },
      addMessage: jest.fn(),
      resolveMessageText: jest.fn().mockResolvedValue(''),
      updateLocationDisplay: jest.fn().mockResolvedValue(undefined),
      updateShipStatus: jest.fn().mockResolvedValue(undefined),
      displayStellarObjectProperties: jest.fn().mockResolvedValue(undefined),
      refreshCompanyManagementButtons: jest.fn(),
      closeModal: jest.fn(),
      openTradeModal: jest.fn(),
      openBuildingsModal: jest.fn(),
      openBuyWorldModal: jest.fn(),
      openSellWorldModal: jest.fn(),
      openStockModal: jest.fn()
    };

    navigationHandlers.init(mockContext);

    global.fetch = jest.fn();
    jest.clearAllMocks();

    // Re-init after clearing mocks so receive handlers are registered
    navigationHandlers.init(mockContext);
  });

  afterEach(() => {
    jest.clearAllMocks();
    document.body.innerHTML = '';
  });

  describe('setCommandInputBusy', () => {
    test('disables input when isBusy is true', () => {
      const input = document.getElementById('game-input');
      navigationHandlers.setCommandInputBusy(true);
      expect(input.disabled).toBe(true);
    });

    test('enables input when isBusy is false', () => {
      const input = document.getElementById('game-input');
      input.disabled = true;
      navigationHandlers.setCommandInputBusy(false);
      expect(input.disabled).toBe(false);
    });

    test('does not throw when game-input is absent', () => {
      document.getElementById('game-input').remove();
      expect(() => navigationHandlers.setCommandInputBusy(true)).not.toThrow();
    });
  });

  describe('getCommandButtons', () => {
    test('returns static UI buttons', () => {
      const buttons = navigationHandlers.getCommandButtons();
      const ids = buttons.map(b => b.id);
      expect(ids).toContain('jump-planner-btn');
      expect(ids).toContain('save-game-btn');
      expect(ids).toContain('player-status-btn');
    });

    test('includes dynamically added action buttons', () => {
      const btn = document.createElement('button');
      btn.className = 'action-btn';
      document.getElementById('jump-buttons').appendChild(btn);
      const buttons = navigationHandlers.getCommandButtons();
      expect(buttons).toContain(btn);
    });
  });

  describe('executeCommandButton', () => {
    test('returns false for null button', () => {
      expect(navigationHandlers.executeCommandButton(null)).toBe(false);
    });

    test('clicks enabled button and returns true', () => {
      const btn = document.createElement('button');
      btn.textContent = 'Jump to System 2';
      btn.disabled = false;
      const clickSpy = jest.fn();
      btn.addEventListener('click', clickSpy);
      document.body.appendChild(btn);

      expect(navigationHandlers.executeCommandButton(btn)).toBe(true);
      expect(clickSpy).toHaveBeenCalled();
    });

    test('shows unavailable message for disabled button and returns true', () => {
      const btn = document.createElement('button');
      btn.textContent = 'Jump to System 2';
      btn.disabled = true;
      document.body.appendChild(btn);

      expect(navigationHandlers.executeCommandButton(btn)).toBe(true);
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:commands.unavailable', { command: 'Jump to System 2' });
    });
  });

  describe('executeLocalActionShortcut', () => {
    test('shows no_action_available when no matching button exists', () => {
      navigationHandlers.executeLocalActionShortcut('dock');
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:commands.no_action_available', { action: 'dock' });
    });

    test('clicks first available matching button', () => {
      const btn = document.createElement('button');
      btn.className = 'action-btn';
      btn.dataset.action = 'dock';
      btn.textContent = 'Dock at Station Alpha';
      btn.disabled = false;
      const clickSpy = jest.fn();
      btn.addEventListener('click', clickSpy);
      document.getElementById('local-buttons').appendChild(btn);

      navigationHandlers.executeLocalActionShortcut('dock');
      expect(clickSpy).toHaveBeenCalled();
    });

    test('falls back to first disabled button if all disabled', () => {
      const btn = document.createElement('button');
      btn.className = 'action-btn';
      btn.dataset.action = 'land';
      btn.textContent = 'Land on Terra';
      btn.disabled = true;
      document.getElementById('local-buttons').appendChild(btn);

      // Will call executeCommandButton on the disabled button → shows unavailable
      navigationHandlers.executeLocalActionShortcut('land');
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:commands.unavailable', { command: 'Land on Terra' });
    });
  });

  describe('handleJump', () => {
    test('sends jump-to-system IPC message', () => {
      navigationHandlers.handleJump(5);
      expect(mockApi.send).toHaveBeenCalledWith('jump-to-system', 5);
    });

    test('displays navigation message', () => {
      navigationHandlers.handleJump(5);
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:navigation.jumping', { systemId: 5 });
    });

    test('disables action buttons', () => {
      const btn = document.createElement('button');
      btn.className = 'action-btn';
      btn.disabled = false;
      document.getElementById('jump-buttons').appendChild(btn);

      navigationHandlers.handleJump(5);
      expect(btn.disabled).toBe(true);
    });

    test('disables command input', () => {
      navigationHandlers.handleJump(5);
      expect(document.getElementById('game-input').disabled).toBe(true);
    });
  });

  describe('handleDock', () => {
    test('sends dock-at-station IPC message', () => {
      navigationHandlers.handleDock(42, 'Station Alpha');
      expect(mockApi.send).toHaveBeenCalledWith('dock-at-station', 42);
    });

    test('displays docking request message', () => {
      navigationHandlers.handleDock(42, 'Station Alpha');
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:navigation.docking_request', { objectName: 'Station Alpha' });
    });

    test('disables command input', () => {
      navigationHandlers.handleDock(42, 'Station Alpha');
      expect(document.getElementById('game-input').disabled).toBe(true);
    });
  });

  describe('handleLand', () => {
    test('sends land-on-surface with numeric ID', () => {
      navigationHandlers.handleLand('101', 'New Terra');
      expect(mockApi.send).toHaveBeenCalledWith('land-on-surface', 101);
    });

    test('passes numeric ID as-is when already a number', () => {
      navigationHandlers.handleLand(101, 'New Terra');
      expect(mockApi.send).toHaveBeenCalledWith('land-on-surface', 101);
    });

    test('displays landing request message', () => {
      navigationHandlers.handleLand(101, 'New Terra');
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:navigation.landing_request', { objectName: 'New Terra' });
    });
  });

  describe('handleTakeOff', () => {
    test('sends take-off IPC message', () => {
      navigationHandlers.handleTakeOff();
      expect(mockApi.send).toHaveBeenCalledWith('take-off');
    });

    test('displays taking off message', () => {
      navigationHandlers.handleTakeOff();
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:navigation.taking_off');
    });

    test('disables command input', () => {
      navigationHandlers.handleTakeOff();
      expect(document.getElementById('game-input').disabled).toBe(true);
    });
  });

  describe('offerRouteAndJump', () => {
    test('shows takeoff_required when player is docked', async () => {
      mockApi.getLocationState.mockResolvedValue({
        playerState: { dockedAt: 5, landedOn: null, location: 1 }
      });
      await navigationHandlers.offerRouteAndJump(3);
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:commands.takeoff_required');
    });

    test('shows takeoff_required when player is landed', async () => {
      mockApi.getLocationState.mockResolvedValue({
        playerState: { dockedAt: null, landedOn: 10, location: 1 }
      });
      await navigationHandlers.offerRouteAndJump(3);
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:commands.takeoff_required');
    });

    test('shows already_here when destination equals current system', async () => {
      mockApi.getLocationState.mockResolvedValue({
        playerState: { dockedAt: null, landedOn: null, location: 3 }
      });
      await navigationHandlers.offerRouteAndJump(3);
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:commands.already_here', { systemId: 3 });
    });

    test('shows system_not_found when destination does not exist', async () => {
      mockApi.getLocationState.mockResolvedValue({
        playerState: { dockedAt: null, landedOn: null, location: 1 }
      });
      mockApi.invoke.mockResolvedValueOnce([{ id: 1 }, { id: 2 }]); // get-all-systems
      await navigationHandlers.offerRouteAndJump(99);
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:commands.system_not_found', { systemId: 99 });
    });

    test('shows route_failed when route calculation fails', async () => {
      mockApi.getLocationState.mockResolvedValue({
        playerState: { dockedAt: null, landedOn: null, location: 1 }
      });
      mockApi.invoke
        .mockResolvedValueOnce([{ id: 1 }, { id: 3 }]) // get-all-systems
        .mockResolvedValueOnce({ success: false, reason: 'No path' }); // calculate-jump-route
      await navigationHandlers.offerRouteAndJump(3);
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:commands.route_failed', { reason: 'No path' });
    });

    test('cancels when user declines confirm dialog', async () => {
      mockApi.getLocationState.mockResolvedValue({
        playerState: { dockedAt: null, landedOn: null, location: 1 }
      });
      mockApi.invoke
        .mockResolvedValueOnce([{ id: 1 }, { id: 3 }]) // get-all-systems
        .mockResolvedValueOnce({ success: true, route: [1, 3], cost: 5, energyRequired: 10, currentEnergy: 20 }); // calculate-jump-route
      mockContext.resolveMessageText.mockResolvedValue('Confirm?');
      window.confirm = jest.fn().mockReturnValue(false);

      await navigationHandlers.offerRouteAndJump(3);
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:commands.route_cancelled', { systemId: 3 });
    });

    test('returns early when locationState is null', async () => {
      mockApi.getLocationState.mockResolvedValue(null);
      await navigationHandlers.offerRouteAndJump(3);
      expect(mockContext.addMessage).not.toHaveBeenCalled();
    });
  });

  describe('updateAvailableActions', () => {
    const baseLocationState = {
      playerState: { dockedAt: null, landedOn: null },
      system: { connections: { 2: {}, 3: {} } },
      objects: []
    };
    let messages;

    beforeEach(() => {
      messages = createMessageResolver();
      mockContext.resolveMessageText.mockImplementation(messages.resolve);
    });

    test('creates jump buttons for each connected system', async () => {
      await navigationHandlers.updateAvailableActions(baseLocationState);
      const buttons = document.querySelectorAll('#jump-buttons .action-btn');
      expect(buttons.length).toBe(2);
      expect(buttons[0].textContent).toBe('Jump to System 2');
      expect(buttons[0].dataset.targetSystem).toBe('2');
    });

    test('creates the buttons before their labels arrive', () => {
      const pending = navigationHandlers.updateAvailableActions(baseLocationState);
      expect(document.querySelectorAll('#jump-buttons .action-btn')).toHaveLength(2);
      return pending;
    });

    test('labels the trade and take off buttons when landed', async () => {
      const state = {
        ...baseLocationState,
        playerState: { dockedAt: null, landedOn: 10 },
        objects: [{ id: 10, type: 'Planet', name: 'Market World', capabilities: { market: true } }]
      };
      await navigationHandlers.updateAvailableActions(state);
      expect(document.querySelector('[data-action="trade"]').textContent).toBe('Trade');
      expect(document.querySelector('[data-action="takeoff"]').textContent).toBe('Take Off');
      expect(messages.missingKeys).toEqual([]);
    });

    test('jump buttons are enabled when in space', async () => {
      await navigationHandlers.updateAvailableActions(baseLocationState);
      document.querySelectorAll('#jump-buttons .action-btn').forEach(btn => {
        expect(btn.disabled).toBe(false);
      });
    });

    test('jump buttons are disabled when docked', async () => {
      const state = { ...baseLocationState, playerState: { dockedAt: 5, landedOn: null } };
      state.objects = [{ id: 5, type: 'Space Station', name: 'Station', capabilities: {} }];
      await navigationHandlers.updateAvailableActions(state);
      document.querySelectorAll('#jump-buttons .action-btn').forEach(btn => {
        expect(btn.disabled).toBe(true);
      });
    });

    test('creates dock button for Space Station when in space', async () => {
      const state = {
        ...baseLocationState,
        objects: [{ id: 5, type: 'Space Station', name: 'Station Alpha', capabilities: {} }]
      };
      await navigationHandlers.updateAvailableActions(state);
      const dockBtn = document.querySelector('#local-buttons [data-action="dock"]');
      expect(dockBtn).not.toBeNull();
      expect(dockBtn.textContent).toBe('Dock at Station Alpha');
      expect(messages.missingKeys).toEqual([]);
    });

    test('creates land button for Planet when in space', async () => {
      const state = {
        ...baseLocationState,
        objects: [{ id: 10, type: 'Planet', name: 'New Terra', capabilities: {} }]
      };
      await navigationHandlers.updateAvailableActions(state);
      const landBtn = document.querySelector('#local-buttons [data-action="land"]');
      expect(landBtn).not.toBeNull();
      expect(landBtn.textContent).toBe('Land on New Terra');
    });

    test('creates land button for Asteroid when in space', async () => {
      const state = {
        ...baseLocationState,
        objects: [{ id: 11, type: 'Asteroid', name: 'Rock Omega', capabilities: {} }]
      };
      await navigationHandlers.updateAvailableActions(state);
      const landBtn = document.querySelector('#local-buttons [data-action="land"]');
      expect(landBtn).not.toBeNull();
    });

    test('creates takeoff button when docked', async () => {
      const state = {
        ...baseLocationState,
        playerState: { dockedAt: 5, landedOn: null },
        objects: [{ id: 5, type: 'Space Station', name: 'Station', capabilities: {} }]
      };
      await navigationHandlers.updateAvailableActions(state);
      const takeoffBtn = document.querySelector('#local-buttons [data-action="takeoff"]');
      expect(takeoffBtn).not.toBeNull();
    });

    test('shows trade button when landed on market-capable object', async () => {
      const state = {
        ...baseLocationState,
        playerState: { dockedAt: null, landedOn: 10 },
        objects: [{ id: 10, type: 'Planet', name: 'Market World', capabilities: { market: true } }]
      };
      await navigationHandlers.updateAvailableActions(state);
      const tradeBtn = document.querySelector('#local-buttons [data-action="trade"]');
      expect(tradeBtn).not.toBeNull();
    });

    test('shows trade button when docked at a station with a market', async () => {
      const state = {
        ...baseLocationState,
        playerState: { dockedAt: 5, landedOn: null },
        objects: [{ id: 5, type: 'Space Station', name: 'Trading Post', capabilities: { market: true } }]
      };
      await navigationHandlers.updateAvailableActions(state);
      const tradeBtn = document.querySelector('#local-buttons [data-action="trade"]');
      expect(tradeBtn).not.toBeNull();

      tradeBtn.click();
      expect(mockContext.openTradeModal).toHaveBeenCalledWith(state.objects[0]);
    });

    test('does not show trade button when landed on non-market object', async () => {
      const state = {
        ...baseLocationState,
        playerState: { dockedAt: null, landedOn: 10 },
        objects: [{ id: 10, type: 'Planet', name: 'Barren World', capabilities: { market: false } }]
      };
      await navigationHandlers.updateAvailableActions(state);
      const tradeBtn = document.querySelector('#local-buttons [data-action="trade"]');
      expect(tradeBtn).toBeNull();
    });

    test('shows buildings modal button when buildable buildings are provided', async () => {
      const state = {
        ...baseLocationState,
        playerState: { dockedAt: null, landedOn: 10 },
        objects: [{ id: 10, type: 'Planet', name: 'New Terra', capabilities: { market: false } }]
      };
      const buildableBuildings = [{ type: 'Mine' }, { type: 'Warehouse' }];
      await navigationHandlers.updateAvailableActions(state, buildableBuildings);
      const buildingsButton = document.querySelector('#local-buttons [data-action="buildings"]');
      expect(buildingsButton).not.toBeNull();
      expect(buildingsButton.textContent).toBe('Buildings');
      buildingsButton.click();
      expect(mockContext.openBuildingsModal).toHaveBeenCalledWith(state.objects[0], buildableBuildings);

      // A world the company controls also gets the company stock button (M2.2, D-98)
      const stockButton = document.querySelector('#local-buttons [data-action="company-stock"]');
      expect(stockButton.textContent).toBe('Owner Stockpile');
      stockButton.click();
      expect(mockContext.openStockModal).toHaveBeenCalledWith(state.objects[0]);
    });

    test('no company stock button at a world the company doesn\'t control', async () => {
      const state = {
        ...baseLocationState,
        playerState: { dockedAt: null, landedOn: 10 },
        objects: [{ id: 10, type: 'Planet', name: 'Market World', capabilities: { market: true } }]
      };
      await navigationHandlers.updateAvailableActions(state, []);
      expect(document.querySelector('#local-buttons [data-action="company-stock"]')).toBeNull();
    });

    test('a world nobody owns can be bought while the ship is there (M3.1)', async () => {
      const objects = [{ id: 10, type: 'Planet', name: 'New Terra', capabilities: { market: true }, forSale: true }];
      await navigationHandlers.updateAvailableActions(
        { ...baseLocationState, playerState: { dockedAt: null, landedOn: 10 }, objects });
      const button = document.querySelector('#local-buttons [data-action="buy-world"]');
      expect(button.textContent).toBe('Buy This World');
      button.click();
      expect(mockContext.openBuyWorldModal).toHaveBeenCalledTimes(1);

      for (const [playerState, forSale] of [[{ dockedAt: null, landedOn: null }, true], [{ dockedAt: null, landedOn: 10 }, false]]) {
        await navigationHandlers.updateAvailableActions({ ...baseLocationState, playerState, objects: [{ ...objects[0], forSale }] });
        expect(document.querySelector('#local-buttons [data-action="buy-world"]')).toBeNull();
      }
    });

    test('a world the company can spare can be sold while the ship is there (M4.1c)', async () => {
      const state = canSell => ({ ...baseLocationState, playerState: { dockedAt: null, landedOn: 10 },
        objects: [{ id: 10, type: 'Planet', name: 'New Terra', capabilities: { market: true }, canSell }] });
      await navigationHandlers.updateAvailableActions(state(true));
      const button = document.querySelector('#local-buttons [data-action="sell-world"]');
      expect(button.textContent).toBe('Sell This World');
      button.click();
      expect(mockContext.openSellWorldModal).toHaveBeenCalledTimes(1);
      await navigationHandlers.updateAvailableActions(state(false));
      expect(document.querySelector('#local-buttons [data-action="sell-world"]')).toBeNull();
    });

    test('clears previous buttons before rendering new ones', async () => {
      await navigationHandlers.updateAvailableActions(baseLocationState);
      await navigationHandlers.updateAvailableActions(baseLocationState);
      const buttons = document.querySelectorAll('#jump-buttons .action-btn');
      expect(buttons.length).toBe(2); // not 4
    });
  });

  describe('executeInputCommand', () => {
    beforeEach(() => {
      // Reset command parser to a real-like implementation
      mockContext.commandParser.normalizeCommandText.mockImplementation(
        text => (text || '').trim().toLowerCase().replace(/\s+/g, ' ')
      );
    });

    test('returns early for empty command', async () => {
      mockContext.commandParser.normalizeCommandText.mockReturnValue('');
      await navigationHandlers.executeInputCommand('   ');
      expect(mockContext.addMessage).not.toHaveBeenCalled();
    });

    test('calls offerRouteAndJump for numeric commands', async () => {
      mockContext.commandParser.parseNumericSystemId.mockReturnValue(5);
      mockApi.getLocationState.mockResolvedValue({
        playerState: { dockedAt: null, landedOn: null, location: 1 }
      });
      mockApi.invoke.mockResolvedValueOnce([{ id: 1 }, { id: 5 }]);
      mockApi.invoke.mockResolvedValueOnce({ success: false, reason: 'No path' });

      await navigationHandlers.executeInputCommand('5');
      expect(mockApi.invoke).toHaveBeenCalledWith('get-all-systems');
    });

    test('shows unknown command for unmatched input', async () => {
      mockContext.commandParser.parseNumericSystemId.mockReturnValue(null);
      mockContext.commandParser.parseJumpSystemId.mockReturnValue(null);
      mockContext.commandParser.applyAlias.mockReturnValue('florp');
      await navigationHandlers.executeInputCommand('florp');
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:commands.unknown', { command: 'florp' });
    });

    test('calls executeLocalActionShortcut for dock command', async () => {
      mockContext.commandParser.parseNumericSystemId.mockReturnValue(null);
      mockContext.commandParser.parseJumpSystemId.mockReturnValue(null);
      mockContext.commandParser.applyAlias.mockReturnValue('dock');
      await navigationHandlers.executeInputCommand('d');
      // No dock buttons exist → shows no_action_available
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:commands.no_action_available', { action: 'dock' });
    });

    test('calls executeLocalActionShortcut for land command', async () => {
      mockContext.commandParser.parseNumericSystemId.mockReturnValue(null);
      mockContext.commandParser.parseJumpSystemId.mockReturnValue(null);
      mockContext.commandParser.applyAlias.mockReturnValue('land');
      await navigationHandlers.executeInputCommand('l');
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:commands.no_action_available', { action: 'land' });
    });

    test('calls executeLocalActionShortcut for build command', async () => {
      mockContext.commandParser.parseNumericSystemId.mockReturnValue(null);
      mockContext.commandParser.parseJumpSystemId.mockReturnValue(null);
      mockContext.commandParser.applyAlias.mockReturnValue('build');
      await navigationHandlers.executeInputCommand('b');
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:commands.no_action_available', { action: 'buildings' });
    });

    test('clicks exact-matching button', async () => {
      mockContext.commandParser.parseNumericSystemId.mockReturnValue(null);
      mockContext.commandParser.parseJumpSystemId.mockReturnValue(null);
      mockContext.commandParser.normalizeCommandText
        .mockImplementation(text => (text || '').trim().toLowerCase().replace(/\s+/g, ' '));
      mockContext.commandParser.applyAlias.mockImplementation(cmd => cmd);

      const btn = document.getElementById('save-game-btn');
      const clickSpy = jest.fn();
      btn.addEventListener('click', clickSpy);

      await navigationHandlers.executeInputCommand('save game');
      expect(clickSpy).toHaveBeenCalled();
    });

    test('clicks unique first-word matching button', async () => {
      mockContext.commandParser.parseNumericSystemId.mockReturnValue(null);
      mockContext.commandParser.parseJumpSystemId.mockReturnValue(null);
      mockContext.commandParser.applyAlias.mockImplementation(cmd => cmd);
      mockContext.commandParser.resolveUniqueFirstWord.mockReturnValue('trade goods');

      const btn = document.createElement('button');
      btn.className = 'action-btn';
      btn.textContent = 'Trade Goods';
      const clickSpy = jest.fn();
      btn.addEventListener('click', clickSpy);
      document.getElementById('local-buttons').appendChild(btn);

      await navigationHandlers.executeInputCommand('trade');

      expect(clickSpy).toHaveBeenCalled();
    });
  });

  describe('IPC result handlers (registered by init)', () => {
    function getReceiveHandler(channel) {
      const calls = mockApi.receive.mock.calls;
      const call = calls.find(c => c[0] === channel);
      return call ? call[1] : null;
    }

    test('jump-result success calls updateLocationDisplay and updateShipStatus', async () => {
      const handler = getReceiveHandler('jump-result');
      expect(handler).not.toBeNull();

      await handler({ success: true, locationState: { system: { name: 'Beta System' } } });

      expect(mockContext.addMessage).toHaveBeenCalledWith('message:navigation.jump_success', { systemName: 'Beta System' });
      expect(mockContext.updateLocationDisplay).toHaveBeenCalled();
      expect(mockContext.updateShipStatus).toHaveBeenCalled();
    });

    test('jump-result failure shows failed message', async () => {
      const handler = getReceiveHandler('jump-result');
      await handler({ success: false, reason: 'Out of fuel' });
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:navigation.jump_failed', { reason: 'Out of fuel' });
    });

    test('jump-result re-enables buttons', async () => {
      const btn = document.createElement('button');
      btn.className = 'action-btn';
      btn.disabled = true;
      document.getElementById('jump-buttons').appendChild(btn);

      const handler = getReceiveHandler('jump-result');
      await handler({ success: true, locationState: { system: { name: 'X' } } });
      expect(btn.disabled).toBe(false);
    });

    test('dock-result success calls updateLocationDisplay', async () => {
      const handler = getReceiveHandler('dock-result');
      await handler({ success: true, dockedObject: { name: 'Station Alpha' } });
      expect(mockContext.updateLocationDisplay).toHaveBeenCalled();
    });

    test('dock-result success shows dock_success message', async () => {
      const handler = getReceiveHandler('dock-result');
      await handler({ success: true, dockedObject: { name: 'Station Alpha' } });
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:navigation.dock_success', { objectName: 'Station Alpha' });
    });

    test('dock-result success calls displayStellarObjectProperties', async () => {
      const handler = getReceiveHandler('dock-result');
      const obj = { name: 'Station Alpha', type: 'Space Station', description: 'A busy space station.' };
      await handler({ success: true, dockedObject: obj });
      expect(mockContext.displayStellarObjectProperties).toHaveBeenCalledWith(obj);
    });

    test('dock-result failure does not call displayStellarObjectProperties', async () => {
      const handler = getReceiveHandler('dock-result');
      await handler({ success: false, reason: 'Dock full' });
      expect(mockContext.displayStellarObjectProperties).not.toHaveBeenCalled();
    });

    test('dock-result failure shows dock_failed message', async () => {
      const handler = getReceiveHandler('dock-result');
      await handler({ success: false, reason: 'Dock full' });
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:navigation.dock_failed', { reason: 'Dock full' });
    });

    test('land-result success calls displayStellarObjectProperties', async () => {
      const handler = getReceiveHandler('land-result');
      const obj = { name: 'New Terra', description: 'A green world.' };
      await handler({ success: true, landedObject: obj });
      expect(mockContext.displayStellarObjectProperties).toHaveBeenCalledWith(obj);
    });

    test('land-result success shows land_success message', async () => {
      const handler = getReceiveHandler('land-result');
      await handler({ success: true, landedObject: { name: 'New Terra' } });
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:navigation.land_success', { objectName: 'New Terra' });
    });

    test('land-result failure shows land_failed message', async () => {
      const handler = getReceiveHandler('land-result');
      await handler({ success: false, reason: 'No landing pad' });
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:navigation.land_failed', { reason: 'No landing pad' });
    });

    test('takeoff-result success shows takeoff_success message', async () => {
      const handler = getReceiveHandler('takeoff-result');
      await handler({ success: true });
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:navigation.takeoff_success');
    });

    test('takeoff-result failure shows takeoff_failed message', async () => {
      const handler = getReceiveHandler('takeoff-result');
      await handler({ success: false, reason: 'Blocked' });
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:navigation.takeoff_failed', { reason: 'Blocked' });
    });

    test('dock-result success with description shows description message', async () => {
      const handler = getReceiveHandler('dock-result');
      await handler({ success: true, dockedObject: { name: 'Station Alpha', description: 'A busy space station.' } });
      expect(mockContext.addMessage).toHaveBeenCalledWith('A busy space station.');
    });

    test('jump-result failure shows route cancelled message when confirm is denied', async () => {
      const confirmSpy = jest.spyOn(window, 'confirm').mockReturnValue(false);
      const handler = getReceiveHandler('jump-result');

      await handler({ success: false, reason: 'Denied' });

      expect(confirmSpy).not.toHaveBeenCalled();
      confirmSpy.mockRestore();
    });
  });

  describe('executeJumpSequence', () => {
    /**
     * Init with an IPC mock that answers each jump the way the main process does, through the one
     * jump-result listener, and records whether the save button was disabled at each hop.
     * @param {Function} resultFor - `(systemId) => jump result`.
     * @returns {{ipc: Object, disabledAtHop: boolean[]}} The mock and the per-hop button states.
     */
    function initWithIpc(resultFor) {
      const ipc = createIpcMock();
      const disabledAtHop = [];
      // In game.html the save button is an action button; the shared test DOM leaves the class off.
      document.getElementById('save-game-btn').classList.add('action-btn');
      ipc.api.send.mockImplementation((channel, systemId) => {
        if (channel === 'jump-to-system') {
          disabledAtHop.push(document.getElementById('save-game-btn').disabled);
          Promise.resolve().then(() => ipc.emit('jump-result', resultFor(systemId)));
        }
      });
      navigationHandlers.init({ ...mockContext, api: ipc.api });
      return { ipc, disabledAtHop };
    }

    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    /**
     * Run a sequence to completion, flushing the pause between hops.
     * @param {number[]} route - Route including the start.
     * @returns {Promise<void>}
     */
    async function runSequence(route) {
      const done = navigationHandlers.executeJumpSequence(route);
      await jest.runAllTimersAsync();
      await done;
    }

    test('completes a multi-hop route successfully', async () => {
      initWithIpc(() => ({ success: true, notices: [] }));

      await runSequence([1, 2, 3]);

      expect(mockContext.addMessage).toHaveBeenCalledWith(
        'message:jump_planner.sequence_complete',
        { destinationId: 3 }
      );
      expect(mockContext.updateLocationDisplay).toHaveBeenCalledTimes(2);
    });

    test('adds no jump-result listener per hop, and the single-jump handler stays out of it', async () => {
      const { ipc } = initWithIpc(() => ({ success: true }));
      expect(ipc.listenerCount('jump-result')).toBe(1);

      await runSequence([1, 2, 3, 4]);

      expect(ipc.listenerCount('jump-result')).toBe(1);
      expect(mockContext.addMessage).not.toHaveBeenCalledWith('message:navigation.jump_success', expect.anything());
    });

    test('keeps the buttons disabled until the whole route is done', async () => {
      const { disabledAtHop } = initWithIpc(() => ({ success: true }));

      await runSequence([1, 2, 3]);

      expect(disabledAtHop).toEqual([true, true]);
      expect(document.getElementById('save-game-btn').disabled).toBe(false);
    });

    test('buttons rendered mid-sequence start disabled', async () => {
      const inSpace = {
        system: { connections: { 4: 5 } },
        objects: [{ id: 9, type: 'Planet', name: 'Rock' }],
        playerState: { dockedAt: null, landedOn: null }
      };
      const rendered = [];
      mockContext.updateLocationDisplay.mockImplementation(async () => {
        await navigationHandlers.updateAvailableActions(inSpace);
        rendered.push(Array.from(document.querySelectorAll('#jump-buttons .action-btn, #local-buttons .action-btn'))
          .map((button) => button.disabled));
      });
      initWithIpc(() => ({ success: true }));

      await runSequence([1, 2, 3]);

      expect(rendered).toEqual([[true, true], [true, true]]);
      // _finishAction re-enables them once the route is done.
      expect(document.querySelector('#jump-buttons .action-btn').disabled).toBe(false);
    });

    test('shows notices returned by each hop', async () => {
      const notice = { type: 'construction_complete', buildingLabel: 'Farm', objectName: 'Harvest' };
      initWithIpc((systemId) => ({ success: true, notices: systemId === 3 ? [notice] : [] }));

      await runSequence([1, 2, 3]);

      expect(mockContext.addMessage).toHaveBeenCalledWith('message:time.notices.construction_complete', notice);
    });

    test('stops and shows error when a hop fails', async () => {
      const { ipc } = initWithIpc((systemId) => (systemId === 2 ? { success: false, reason: 'Blocked' } : { success: true }));

      await runSequence([1, 2, 3]);

      expect(mockContext.addMessage).toHaveBeenCalledWith(
        'message:jump_planner.sequence_failed',
        { systemId: 2, reason: 'Blocked' }
      );
      expect(ipc.api.send).toHaveBeenCalledTimes(1);
      expect(document.getElementById('save-game-btn').disabled).toBe(false);
    });

    test('a later single jump goes back to the normal handler', async () => {
      const { ipc } = initWithIpc(() => ({ success: true }));
      await runSequence([1, 2]);

      await ipc.emit('jump-result', { success: true, locationState: { system: { name: 'Gamma' } } });

      expect(mockContext.addMessage).toHaveBeenCalledWith('message:navigation.jump_success', { systemName: 'Gamma' });
    });
  });

  describe('button availability (#71)', () => {
    const docked = {
      system: { connections: { 2: 3, 3: 4 } },
      objects: [{ id: 5, type: 'Space Station', name: 'Trading Post', capabilities: { market: true } }],
      playerState: { dockedAt: 5, landedOn: null }
    };

    test('jump buttons stay disabled after a dock finishes', async () => {
      const ipc = createIpcMock();
      mockContext.updateLocationDisplay.mockImplementation(() => navigationHandlers.updateAvailableActions(docked));
      navigationHandlers.init({ ...mockContext, api: ipc.api });

      navigationHandlers.handleDock(5, 'Trading Post');
      await ipc.emit('dock-result', { success: true, dockedObject: { name: 'Trading Post' }, notices: [] });

      const jumpButtons = Array.from(document.querySelectorAll('#jump-buttons .action-btn'));
      expect(jumpButtons).toHaveLength(2);
      jumpButtons.forEach((button) => expect(button.disabled).toBe(true));
      expect(document.querySelector('#local-buttons .action-btn[data-action="takeoff"]').disabled).toBe(false);
    });

    test('a button marked unavailable stays disabled when an action finishes', async () => {
      const settings = document.getElementById('game-settings-btn');
      settings.classList.add('action-btn');
      settings.dataset.unavailable = 'true';
      settings.disabled = true;
      const ipc = createIpcMock();
      navigationHandlers.init({ ...mockContext, api: ipc.api });

      navigationHandlers.handleTakeOff();
      await ipc.emit('takeoff-result', { success: true });

      expect(settings.disabled).toBe(true);
    });

    test('dock, land and take off show the notices they return', async () => {
      const ipc = createIpcMock();
      navigationHandlers.init({ ...mockContext, api: ipc.api });
      const notice = { type: 'construction_complete', buildingLabel: 'Mine', objectName: 'Rock' };

      await ipc.emit('dock-result', { success: true, dockedObject: { name: 'Port' }, notices: [notice] });
      await ipc.emit('land-result', { success: true, landedObject: { name: 'Rock' }, notices: [notice] });
      await ipc.emit('takeoff-result', { success: true, notices: [notice] });

      const noticeCalls = mockContext.addMessage.mock.calls
        .filter(([key]) => key === 'message:time.notices.construction_complete');
      expect(noticeCalls).toHaveLength(3);
    });
  });

  describe('handleAdvance', () => {
    beforeEach(() => {
      document.body.insertAdjacentHTML('beforeend', `
        <div id="time-buttons">
          <button id="advance-day-btn" class="action-btn">Wait a Day</button>
          <button id="advance-week-btn" class="action-btn">Wait a Week</button>
          <button id="advance-until-btn" class="action-btn">Wait Until Something Happens</button>
        </div>
      `);
      navigationHandlers.init(mockContext);
    });

    const success = {
      success: true,
      mode: 'until',
      stopReason: 'week_end',
      daysAdvanced: 5,
      notices: [{ type: 'construction_complete', buildingLabel: 'Farm', objectName: 'Harvest' }],
      days: [],
      clock: { day: 8, dayOfWeek: 1, week: 2, tickOfDay: 1, ticksPerDay: 10 }
    };

    test.each([
      ['advance-day-btn', { mode: 'days', days: 1 }],
      ['advance-week-btn', { mode: 'days', days: 7 }],
      ['advance-until-btn', { mode: 'until' }]
    ])('%s asks the main process to pass time', async (buttonId, request) => {
      mockApi.invoke.mockResolvedValue(success);
      document.getElementById(buttonId).click();
      await Promise.resolve();
      expect(mockApi.invoke).toHaveBeenCalledWith('advance-time', request);
    });

    test('disables the controls while the call is in flight and reports the result', async () => {
      let disabledDuringCall;
      mockApi.invoke.mockImplementation(async () => {
        disabledDuringCall = document.getElementById('advance-day-btn').disabled;
        return success;
      });

      await navigationHandlers.handleAdvance({ mode: 'until' });

      expect(disabledDuringCall).toBe(true);
      expect(document.getElementById('advance-day-btn').disabled).toBe(false);
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:time.notices.construction_complete', success.notices[0]);
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:time.advanced', { days: 5, dayOfWeek: 1, week: 2 });
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:time.stop_reasons.week_end');
      expect(mockContext.updateShipStatus).toHaveBeenCalled();
    });

    test('a fixed number of days says how far it went without a stop reason', async () => {
      mockApi.invoke.mockResolvedValue({ ...success, mode: 'days', stopReason: 'days_elapsed', daysAdvanced: 1 });
      await navigationHandlers.handleAdvance({ mode: 'days', days: 1 });
      expect(mockContext.addMessage).not.toHaveBeenCalledWith('message:time.stop_reasons.days_elapsed');
    });

    test('shows a refusal from the main process', async () => {
      mockApi.invoke.mockResolvedValue({ success: false, reason: 'Choose between 1 and 28 days.' });
      await navigationHandlers.handleAdvance({ mode: 'days', days: 99 });
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:time.advance_failed', { reason: 'Choose between 1 and 28 days.' });
      expect(document.getElementById('advance-day-btn').disabled).toBe(false);
    });

    test('shows an error and re-enables the controls when the call fails', async () => {
      mockApi.invoke.mockRejectedValue(new Error('ipc down'));
      await navigationHandlers.handleAdvance({ mode: 'until' });
      expect(window.gameHelpers.logClientError).toHaveBeenCalled();
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:time.advance_error');
      expect(document.getElementById('advance-until-btn').disabled).toBe(false);
      expect(document.getElementById('game-input').disabled).toBe(false);
    });

    test('shows one line per day for the player\'s worlds, skipping days with no buildings (D-52)', async () => {
      mockApi.invoke.mockResolvedValue({
        ...success,
        mode: 'days',
        notices: [],
        days: [
          { day: 8, dayOfWeek: 1, week: 2, player: { revenue: 240, upkeep: 35, net: 205, buildings: 1 } },
          { day: 9, dayOfWeek: 2, week: 2, player: { revenue: 0, upkeep: 0, net: 0, buildings: 0 } },
          { day: 10, dayOfWeek: 3, week: 2 }
        ]
      });

      await navigationHandlers.handleAdvance({ mode: 'days', days: 3 });

      const summaries = mockContext.addMessage.mock.calls.filter(([key]) => key === 'message:time.day_summary');
      expect(summaries).toEqual([
        ['message:time.day_summary', { dayOfWeek: 1, week: 2, revenue: 240, upkeep: 35, inputs: 0, net: 205 }]
      ]);
    });

    test('a day on which factories bought inputs names them (M2.3)', async () => {
      mockApi.invoke.mockResolvedValue({
        ...success,
        mode: 'days',
        notices: [],
        days: [
          { day: 8, dayOfWeek: 1, week: 2, player: { revenue: 900, upkeep: 135, inputs: 300, net: 465, buildings: 2 } }
        ]
      });

      await navigationHandlers.handleAdvance({ mode: 'days', days: 1 });

      expect(mockContext.addMessage).toHaveBeenCalledWith('message:time.day_summary_factories',
        { dayOfWeek: 1, week: 2, revenue: 900, upkeep: 135, inputs: 300, net: 465 });
      expect(mockContext.addMessage).not.toHaveBeenCalledWith('message:time.day_summary', expect.anything());
    });

    describe('weeks and warnings (M1.10, D-144, D-145)', () => {
      const player = { revenue: 240, upkeep: 35, net: 205, buildings: 1 };
      const full = { key: 'market_full:3:wheat', type: 'market_full', companyName: 'Trade Guild', worldId: 3, worldName: 'Vivant',
        goodLabel: 'Wheat' };
      const weekly = [{
        companyName: 'Trade Guild', week: 1, sales: 12500, inputs: 3000, upkeep: 900, interest: 338, net: 8262,
        cash: 18262, cashChange: 8262, netWorth: 66000, netWorthChange: -1500, attention: [full]
      }];

      /**
       * Wait some days that go as given.
       * @param {number} count - Days waited.
       * @param {Object<number, Object>} [extras={}] - Extra report fields by day.
       * @returns {Promise<Array[]>} Every console line, as `[key, vars]`.
       */
      async function waitDays(count, extras = {}) {
        const days = Array.from({ length: count }, (_, index) =>
          ({ day: index + 1, dayOfWeek: (index % 7) + 1, week: Math.floor(index / 7) + 1, player, ...extras[index + 1] }));
        mockApi.invoke.mockResolvedValue({ ...success, mode: 'days', notices: [], days });
        await navigationHandlers.handleAdvance({ mode: 'days', days: count });
        return mockContext.addMessage.mock.calls;
      }
      const linesOf = (calls, key) => calls.filter(([called]) => called === `message:time.${key}`);

      test('a wait of 6 days prints each day; one of 7 or more prints only the week\'s summary', async () => {
        expect(linesOf(await waitDays(6), 'day_summary')).toHaveLength(6);
        mockContext.addMessage.mockClear();
        const calls = await waitDays(14, { 7: { weekly }, 14: { weekly } });
        expect(linesOf(calls, 'day_summary')).toHaveLength(0);
        expect(linesOf(calls, 'week_summary')).toHaveLength(2);
      });

      test('a short wait that ends a week prints both, with figures formatted and signed', async () => {
        const calls = await waitDays(1, { 1: { weekly } });
        expect(linesOf(calls, 'day_summary')).toHaveLength(1);
        expect(linesOf(calls, 'week_summary')).toEqual([['message:time.week_summary', {
          week: 1, companyName: 'Trade Guild', sales: '12,500', inputs: '3,000', upkeep: '900', administration: '0', interest: '338',
          net: '+8,262', cash: '18,262', cashChange: '+8,262', netWorth: '66,000', netWorthChange: '-1,500'
        }]]);
      });

      test('a week with administration names it (M4.1c)', async () => {
        const calls = await waitDays(7, { 7: { weekly: weekly.map(week => ({ ...week, administration: 1340 })) } });
        expect(linesOf(calls, 'week_summary_administration')).toEqual([
          ['message:time.week_summary_administration', expect.objectContaining({ administration: '1,340' })]]);
      });

      test('a new warning prints once: with its day, or as part of the summary when a week ends', async () => {
        const alerts = [full];
        expect(linesOf(await waitDays(9, { 2: { alerts } }), 'alerts.market_full')).toEqual([
          ['message:time.alerts.market_full', { worldName: 'Vivant', goods: 'Wheat', buildings: '' }]
        ]);
        mockContext.addMessage.mockClear();
        for (const day of [3, 7]) {
          mockContext.addMessage.mockClear();
          const reports = day === 7 ? { 7: { alerts, weekly } } : { [day]: { alerts }, 7: { weekly } };
          expect(linesOf(await waitDays(7, reports), 'alerts.market_full')).toEqual([
            ['message:time.alerts.market_full', { worldName: 'Vivant', goods: 'Wheat', buildings: '' }]
          ]);
        }
      });

      test('a world\'s warnings from different days of a long wait share one line; a short wait keeps each with its day', async () => {
        const wheat = { ...full, key: 'market_full:3:wheat' };
        const yeast = { ...full, key: 'market_full:3:yeast', goodLabel: 'Yeast' };
        const reports = { 2: { alerts: [wheat] }, 4: { alerts: [yeast] } };
        const quiet = [{ ...weekly[0], attention: [] }];
        const goodsIn = calls => linesOf(calls, 'alerts.market_full').map(([, { goods }]) => goods);
        expect(goodsIn(await waitDays(7, { ...reports, 7: { weekly: quiet } }))).toEqual(['Wheat and Yeast']);
        mockContext.addMessage.mockClear();
        expect(goodsIn(await waitDays(5, reports))).toEqual(['Wheat', 'Yeast']);
        mockContext.addMessage.mockClear();
        expect(goodsIn(await waitDays(7, { 7: { weekly: [{ ...weekly[0], attention: [wheat, yeast] }] } }))).toEqual(['Wheat and Yeast']);
      });

      test('what the bank did prints on every wait, for the player\'s companies only (M3.2)', async () => {
        const event = { companyName: 'Trade Guild', isPlayer: true };
        const calls = await waitDays(21, {
          7: { weekly, solvency: [{ ...event, type: 'overdraft_covered', amount: 1200, debt: 41200 },
            { type: 'bank_warning', companyName: 'Rival', isPlayer: false, debt: 1, value: 1 }] },
          14: { solvency: [{ ...event, type: 'world_seized', worldName: 'Vivant', credited: 30000, surplus: 0, debt: 11200 }] },
          21: { solvency: [{ ...event, type: 'world_seized', worldName: 'Elara', credited: 11200, surplus: 8800, debt: 0 },
            { ...event, type: 'home_moved', newHome: 'Haven' }] }
        });
        expect(calls.filter(([key]) => key.startsWith('message:time.solvency.'))).toEqual([
          ['message:time.solvency.overdraft_covered', expect.objectContaining({ amount: '1,200', debt: '41,200' })],
          ['message:time.solvency.world_seized', expect.objectContaining({ worldName: 'Vivant', credited: '30,000', debt: '11,200' })],
          ['message:time.solvency.world_seized_surplus', expect.objectContaining({ credited: '11,200', surplus: '8,800' })],
          ['message:time.solvency.home_moved', expect.objectContaining({ companyName: 'Trade Guild', newHome: 'Haven' })]
        ]);
        expect(mockContext.refreshCompanyManagementButtons).not.toHaveBeenCalled();
      });

      test('a dissolved company\'s button goes away (M3.2)', async () => {
        const calls = await waitDays(7, { 7: { solvency: [
          { type: 'company_dissolved', companyName: 'Trade Guild', isPlayer: true, writtenOff: 3400 }] } });
        expect(linesOf(calls, 'solvency.company_dissolved')).toEqual([[expect.any(String), expect.objectContaining({ writtenOff: '3,400' })]]);
        expect(mockContext.refreshCompanyManagementButtons).toHaveBeenCalledTimes(1);
      });

      test('a warning that is over before its week ends still prints', async () => {
        const over = { key: 'low_cash', type: 'low_cash', companyName: 'Trade Guild' };
        const calls = await waitDays(7, { 3: { alerts: [over] }, 7: { weekly } });
        expect(linesOf(calls, 'alerts.low_cash')).toHaveLength(1);
        expect(linesOf(calls, 'alerts.market_full')).toHaveLength(1);
      });
    });

    test('the time buttons are command buttons', () => {
      const ids = navigationHandlers.getCommandButtons().map((button) => button.id);
      expect(ids).toEqual(expect.arrayContaining(['advance-day-btn', 'advance-week-btn', 'advance-until-btn']));
    });
  });
});
