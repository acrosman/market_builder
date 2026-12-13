const modalManager = require('./modalManager');
const gameHelpers = require('./gameHelpers');
const companyModal = require('./companyModal');
const tradeModal = require('./tradeModal');
const { getGameMessages } = require('../src/gameMessages');
const {
  DEFAULT_DATA_DIR,
  setupModalDom,
  createModalTestContext,
  createMessageResolver,
  listMarkupMessageKeys
} = require('./testFixtures');

describe('modalManager', () => {
  let mockApi;
  let mockContext;

  beforeEach(() => {
    setupModalDom();
    ({ mockApi, mockContext } = createModalTestContext());
    // Text comes from the real game_messages.json (M2.2 localized this file's own strings).
    mockContext.resolveMessageText.mockImplementation(createMessageResolver().resolve);

    modalManager.init(mockContext);

    global.fetch = jest.fn();
    window.navigationHandlers = {
      handleBuild: jest.fn()
    };
    window.gameHelpers = gameHelpers;
  });

  afterEach(() => {
    jest.clearAllMocks();
    document.body.innerHTML = '';
    delete window.navigationHandlers;
    delete window.gameHelpers;
  });

  describe('init', () => {
    test('registers close button click handler', () => {
      const closeBtn = document.getElementById('modal-close-btn');
      const modal = document.getElementById('game-modal');
      modal.classList.add('visible');

      closeBtn.click();

      expect(modal.classList.contains('visible')).toBe(false);
    });

    test('registers Escape key handler to close modal', () => {
      const modal = document.getElementById('game-modal');
      modal.classList.add('visible');

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

      expect(modal.classList.contains('visible')).toBe(false);
    });

    test('Escape key does not close modal when not visible', () => {
      const modal = document.getElementById('game-modal');
      // Modal is not visible
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      // Should not throw and modal should stay non-visible
      expect(modal.classList.contains('visible')).toBe(false);
    });

    test('registers click-outside handler to close modal', () => {
      const modal = document.getElementById('game-modal');
      modal.classList.add('visible');

      // Click on the modal backdrop (the modal element itself)
      modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(modal.classList.contains('visible')).toBe(false);
    });

    test('passes the shared context plus loadModal and closeModal to each modal module', () => {
      const companyInit = jest.spyOn(companyModal, 'init');
      const tradeInit = jest.spyOn(tradeModal, 'init');

      modalManager.init(mockContext);

      for (const spy of [companyInit, tradeInit]) {
        const ctx = spy.mock.calls[0][0];
        expect(ctx.api).toBe(mockApi);
        expect(ctx.resolveMessageText).toBe(mockContext.resolveMessageText);
        expect(ctx.updateShipStatus).toBe(mockContext.updateShipStatus);
        expect(ctx.loadModal).toBe(modalManager.loadModal);
        expect(ctx.closeModal).toBe(modalManager.closeModal);
      }

      companyInit.mockRestore();
      tradeInit.mockRestore();
    });
  });

  describe('closeModal', () => {
    test('removes visible class from modal', () => {
      const modal = document.getElementById('game-modal');
      modal.classList.add('visible');

      modalManager.closeModal();

      expect(modal.classList.contains('visible')).toBe(false);
    });

    test('clears modal body content', () => {
      const modalBody = document.getElementById('modal-body');
      modalBody.innerHTML = '<p>some content</p>';

      modalManager.closeModal();

      expect(modalBody.innerHTML).toBe('');
    });

    test('removes wide class from modal content', () => {
      const modalContent = document.querySelector('.modal-content');
      modalContent.classList.add('wide');

      modalManager.closeModal();

      expect(modalContent.classList.contains('wide')).toBe(false);
    });
  });

  describe('loadModal', () => {
    test('fetches content file and populates modal', async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        text: jest.fn().mockResolvedValue('<p id="test-content">Hello</p>')
      });

      await modalManager.loadModal('Test Title', './modals/test.html');

      const modal = document.getElementById('game-modal');
      const title = document.getElementById('modal-title');
      expect(title.textContent).toBe('Test Title');
      expect(modal.classList.contains('visible')).toBe(true);
    });

    test('calls onLoad callback after content is loaded', async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        text: jest.fn().mockResolvedValue('<p>Content</p>')
      });
      const onLoad = jest.fn().mockResolvedValue(undefined);

      await modalManager.loadModal('Test', './modals/test.html', onLoad);

      expect(onLoad).toHaveBeenCalled();
    });

    test('fills data-message elements, including ones onLoad appended', async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        text: jest.fn().mockResolvedValue('<h4 data-message="trade.buy_heading"></h4><div id="rows"></div>')
      });
      mockContext.resolveMessageText.mockImplementation(async key => `text:${key}`);

      await modalManager.loadModal('Test', './modals/test.html', async () => {
        const button = document.createElement('button');
        button.setAttribute('data-message', 'trade.buy');
        document.getElementById('rows').appendChild(button);
      });

      expect(document.querySelector('h4').textContent).toBe('text:trade.buy_heading');
      expect(document.querySelector('#rows button').textContent).toBe('text:trade.buy');
    });

    test('logs error and returns when fetch fails', async () => {
      global.fetch.mockResolvedValue({ ok: false });

      await modalManager.loadModal('Test', './modals/not-found.html');

      expect(window.logger.error).toHaveBeenCalled();
      const modal = document.getElementById('game-modal');
      expect(modal.classList.contains('visible')).toBe(false);
    });

    test('logs error when fetch throws', async () => {
      global.fetch.mockRejectedValue(new Error('Network error'));

      await modalManager.loadModal('Test', './modals/test.html');

      expect(window.logger.error).toHaveBeenCalled();
    });
  });

  describe('displayErrorMessage', () => {
    test('loads error template and sets text content', async () => {
      document.body.innerHTML += '<div id="test-container"></div><p id="error-message-text"></p>';
      const container = document.getElementById('test-container');

      global.fetch.mockResolvedValue({
        ok: true,
        text: jest.fn().mockResolvedValue('<p id="error-message-text"></p>')
      });

      await modalManager.displayErrorMessage(container, 'Something went wrong');

      const errorText = document.getElementById('error-message-text');
      expect(errorText.textContent).toBe('Something went wrong');
    });

    test('falls back to createElement when fetch fails', async () => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      global.fetch.mockRejectedValue(new Error('fail'));

      await modalManager.displayErrorMessage(container, 'Error text');

      const p = container.querySelector('p.error-message');
      expect(p).not.toBeNull();
      expect(p.textContent).toBe('Error text');
      expect(window.logger.error).toHaveBeenCalled();
    });
  });

  describe('openPlayerStatusModal', () => {
    test('loads player-status modal and populates player data', async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        text: jest.fn().mockResolvedValue(`
          <div>
            <span id="stat-name"></span>
            <span id="stat-credits"></span>
            <span id="stat-ship"></span>
            <span id="stat-energy"></span>
            <span id="stat-cargo"></span>
            <span id="stat-jumps"></span>
            <span id="stat-trades"></span>
            <span id="stat-profit"></span>
            <span id="stat-corporation-name"></span>
            <span id="stat-corporation-description"></span>
            <span id="stat-corporation-value"></span>
          </div>
        `)
      });

      mockApi.getLocationState.mockResolvedValue({
        playerState: {
          name: 'Captain Test',
          credits: 5000,
          ship: 'Freighter',
          shipEnergy: 80,
          shipMaxEnergy: 100,
          cargo: {},
          stats: { jumps: 3, trades: 7, profit: 1500 },
          corporation: {
            name: 'Test Corp',
            description: 'A testing corporation',
            value: 20000
          }
        }
      });
      mockApi.invoke.mockResolvedValue({});

      await modalManager.openPlayerStatusModal();

      expect(document.getElementById('stat-name').textContent).toBe('Captain Test');
      expect(document.getElementById('stat-credits').textContent).toBe('5,000');
      expect(document.getElementById('stat-energy').textContent).toBe('80/100');
    });

    test('shows empty cargo when cargo is empty', async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        text: jest.fn().mockResolvedValue(`
          <span id="stat-name"></span>
          <span id="stat-credits"></span>
          <span id="stat-ship"></span>
          <span id="stat-energy"></span>
          <span id="stat-cargo"></span>
          <span id="stat-jumps"></span>
          <span id="stat-trades"></span>
          <span id="stat-profit"></span>
          <span id="stat-corporation-name"></span>
          <span id="stat-corporation-description"></span>
          <span id="stat-corporation-value"></span>
        `)
      });

      mockApi.getLocationState.mockResolvedValue({
        playerState: {
          name: 'Test', credits: 0, ship: 'Scout', shipEnergy: 50, shipMaxEnergy: 100,
          cargo: {},
          stats: { jumps: 0, trades: 0, profit: 0 },
          corporation: { name: 'Corp', description: '', value: 0 }
        }
      });
      mockApi.invoke.mockResolvedValue({});

      await modalManager.openPlayerStatusModal();

      expect(document.getElementById('stat-cargo').textContent).toBe('Empty');
    });

    test('lists the player\'s cargo, passengers, then the company\'s cargo (M2.2)', async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        text: jest.fn().mockResolvedValue(['stat-name', 'stat-credits', 'stat-ship', 'stat-energy', 'stat-cargo',
          'stat-jumps', 'stat-trades', 'stat-profit', 'stat-corporation-name', 'stat-corporation-description',
          'stat-corporation-value'].map(id => `<span id="${id}"></span>`).join(''))
      });
      mockApi.getLocationState.mockResolvedValue({
        playerState: {
          name: 'Test', credits: 0, ship: 'Scout', shipEnergy: 50, shipMaxEnergy: 100,
          cargo: { ore: 2, passengers: 3 },
          companyCargo: { ore: 5 },
          stats: { jumps: 0, trades: 0, profit: 0 },
          corporation: { name: 'Corp', description: '', value: 0 }
        }
      });
      mockApi.invoke.mockResolvedValue({ ore: { label: 'Iron Ore' } });

      await modalManager.openPlayerStatusModal();

      expect(document.getElementById('stat-cargo').textContent)
        .toBe('Iron Ore: 2, Passengers: 3, Iron Ore (company): 5');
    });

    test('returns early when locationState is null', async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        text: jest.fn().mockResolvedValue('<div></div>')
      });
      mockApi.getLocationState.mockResolvedValue(null);

      await modalManager.openPlayerStatusModal();
      // Should not throw and modal body remains with loaded HTML
    });

    test('corporation button opens corporation status modal for active corporation', async () => {
      global.fetch
        .mockResolvedValueOnce({
          ok: true,
          text: jest.fn().mockResolvedValue(`
            <span id="stat-name"></span>
            <span id="stat-credits"></span>
            <span id="stat-ship"></span>
            <span id="stat-energy"></span>
            <span id="stat-cargo"></span>
            <span id="stat-jumps"></span>
            <span id="stat-trades"></span>
            <span id="stat-profit"></span>
            <span id="stat-corporation-name"></span>
            <span id="stat-corporation-description"></span>
            <span id="stat-corporation-value"></span>
            <button id="btn-corporation-status"></button>
          `)
        })
        .mockResolvedValueOnce({
          ok: true,
          text: jest.fn().mockResolvedValue(`
            <span id="corp-name"></span>
            <span id="corp-description"></span>
            <span id="corp-value"></span>
            <span id="corp-cash-total"></span>
            <div id="corp-planets-list"></div>
            <div id="corp-ships-list"></div>
            <button id="btn-player-status"></button>
          `)
        })
        .mockResolvedValueOnce({
          ok: true,
          text: jest.fn().mockResolvedValue(`
            <div class="asset-item">
              <span id="asset-name"></span>
              <span id="asset-class"></span>
              <span id="asset-location"></span>
              <span id="asset-value"></span>
            </div>
          `)
        });

      mockApi.getLocationState.mockResolvedValue({
        playerState: {
          name: 'Captain',
          credits: 10,
          ship: 'Scout',
          shipEnergy: 5,
          shipMaxEnergy: 10,
          cargo: {},
          stats: { jumps: 1, trades: 1, profit: 1 },
          corporation: { name: 'Alpha Corp', description: 'Test', value: 100 }
        }
      });

      mockApi.getUniverseState.mockResolvedValue({ stellarObjects: [] });
      mockApi.getGameData.mockResolvedValue({ Scout: { value: 1000 } });

      mockApi.invoke.mockImplementation((channel) => {
        if (channel === 'get-goods-data') {
          return Promise.resolve({});
        }

        return Promise.resolve(null);
      });

      await modalManager.openPlayerStatusModal();
      document.getElementById('btn-corporation-status').click();
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(document.getElementById('modal-title').textContent).toBe('Corporation Status');
    });
  });

  describe('openCorporationStatusModal', () => {
    function setupCorpModal() {
      global.fetch.mockResolvedValue({
        ok: true,
        text: jest.fn().mockResolvedValue(`
          <div>
            <span id="corp-name"></span>
            <span id="corp-description"></span>
            <span id="corp-value"></span>
            <div id="corp-planets-list"></div>
            <div id="corp-ships-list"></div>
          </div>
        `)
      });
    }

    test('populates corporation name and value', async () => {
      setupCorpModal();
      mockApi.getLocationState.mockResolvedValue({
        playerState: {
          ship: 'Hauler',
          system: 1,
          corporation: {
            name: 'Trade Empire',
            description: 'A great corp',
            value: 100000,
            totalCashReserves: 50000,
            stellarObjects: []
          }
        }
      });
      mockApi.getUniverseState.mockResolvedValue({ stellarObjects: [] });
      mockApi.getGameData.mockResolvedValue({ Hauler: { value: 50000 } });

      await modalManager.openCorporationStatusModal();

      expect(document.getElementById('corp-name').textContent).toBe('Trade Empire');
      expect(document.getElementById('corp-value').textContent).toBe('100,000');
    });

    test('shows No planets owned when no stellar objects', async () => {
      setupCorpModal();
      mockApi.getLocationState.mockResolvedValue({
        playerState: {
          ship: 'Scout',
          system: 1,
          corporation: {
            name: 'Corp',
            description: '',
            value: 0,
            totalCashReserves: 0,
            stellarObjects: []
          }
        }
      });
      mockApi.getUniverseState.mockResolvedValue({ stellarObjects: [] });
      mockApi.getGameData.mockResolvedValue({ Scout: { value: 10000 } });

      await modalManager.openCorporationStatusModal();

      const planetsList = document.getElementById('corp-planets-list');
      expect(planetsList.textContent).toContain('No planets owned');
    });

    test('uses asset-item template for stellar objects (no innerHTML)', async () => {
      // Return the asset-item template for the second fetch (first is the modal HTML)
      global.fetch
        .mockResolvedValueOnce({
          ok: true,
          text: jest.fn().mockResolvedValue(`
            <div>
              <span id="corp-name"></span>
              <span id="corp-description"></span>
              <span id="corp-value"></span>
              <div id="corp-planets-list"></div>
              <div id="corp-ships-list"></div>
            </div>
          `)
        })
        .mockResolvedValueOnce({
          ok: true,
          text: jest.fn().mockResolvedValue(
            '<div class="asset-item"><strong id="asset-name"></strong> <span id="asset-class"></span><br><span id="asset-location"></span><br>Value: <span id="asset-value"></span> credits</div>'
          )
        });

      mockApi.getLocationState.mockResolvedValue({
        playerState: {
          ship: 'Freighter',
          system: 2,
          corporation: {
            name: 'Corp',
            description: '',
            value: 0,
            totalCashReserves: 0,
            stellarObjects: [101]
          }
        }
      });
      mockApi.getUniverseState.mockResolvedValue({
        stellarObjects: [{ id: 101, name: 'Harvest World', className: 'M', location: 2, value: 75000 }]
      });
      mockApi.getGameData.mockResolvedValue({ Freighter: { value: 20000 } });

      await modalManager.openCorporationStatusModal();

      const planetsList = document.getElementById('corp-planets-list');
      expect(planetsList.querySelector('.asset-item')).not.toBeNull();
      expect(planetsList.querySelector('#asset-name').textContent).toBe('Harvest World');
    });

    test('returns early when locationState is null', async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        text: jest.fn().mockResolvedValue('<div></div>')
      });
      mockApi.getLocationState.mockResolvedValue(null);
      await modalManager.openCorporationStatusModal();
    });
  });

  describe('openJumpPlanner', () => {
    test('shows docked_or_landed message when player is docked', async () => {
      mockApi.getLocationState.mockResolvedValue({
        playerState: { dockedAt: 5, landedOn: null, location: 1 }
      });
      await modalManager.openJumpPlanner();
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:jump_planner.docked_or_landed');
    });

    test('shows docked_or_landed message when player is landed', async () => {
      mockApi.getLocationState.mockResolvedValue({
        playerState: { dockedAt: null, landedOn: 10, location: 1 }
      });
      await modalManager.openJumpPlanner();
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:jump_planner.docked_or_landed');
    });

    test('shows no_systems_data message when allSystems is empty', async () => {
      mockApi.getLocationState.mockResolvedValue({
        playerState: { dockedAt: null, landedOn: null, location: 1 }
      });
      mockApi.invoke.mockResolvedValue([]);
      await modalManager.openJumpPlanner();
      expect(mockContext.addMessage).toHaveBeenCalledWith('message:jump_planner.no_systems_data');
    });

    test('returns early when locationState is null', async () => {
      mockApi.getLocationState.mockResolvedValue(null);
      await modalManager.openJumpPlanner();
      expect(mockContext.addMessage).not.toHaveBeenCalled();
    });

    test('loads jump planner modal when player is in space', async () => {
      mockApi.getLocationState.mockResolvedValue({
        playerState: { dockedAt: null, landedOn: null, location: 1 }
      });
      mockApi.invoke.mockResolvedValue([{ id: 1, name: 'Sol' }, { id: 2, name: 'Alpha' }]);
      global.fetch.mockResolvedValue({
        ok: true,
        text: jest.fn().mockResolvedValue(
          '<div><span id="current-system-display"></span><button id="calculate-route-btn">Calculate</button><div id="route-display"></div></div>'
        )
      });

      await modalManager.openJumpPlanner();

      expect(document.getElementById('current-system-display').textContent).toBe('System 1');
    });
  });

  describe('openUniverseMapModal', () => {
    test('returns early when mapData is null', async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        text: jest.fn().mockResolvedValue('<div id="universe-map-diagram"></div>')
      });
      mockApi.getUniverseMapData.mockResolvedValue(null);

      await modalManager.openUniverseMapModal();
      // Should not throw
    });

    test('loads universe map modal and calls renderUniverseMap when data is provided', async () => {
      global.fetch.mockResolvedValue({
        ok: true,
        text: jest.fn().mockResolvedValue('<div id="universe-map-diagram" style="width:600px;height:500px"></div>')
      });
      mockApi.getUniverseMapData.mockResolvedValue({
        systems: [
          { id: 1, name: 'Sol', connections: { 2: {} } },
          { id: 2, name: 'Alpha', connections: { 1: {} } }
        ],
        stellarObjects: [{ id: 101, type: 'Planet', location: 1 }],
        exploredSystems: [1]
      });

      // d3 is not available in jsdom; just verify it doesn't crash the loadModal path
      // by mocking the d3 calls
      global.d3 = {
        select: jest.fn().mockReturnValue({
          selectAll: jest.fn().mockReturnValue({ remove: jest.fn() }),
          append: jest.fn().mockReturnThis(),
          attr: jest.fn().mockReturnThis(),
          style: jest.fn().mockReturnThis(),
          call: jest.fn().mockReturnThis()
        }),
        scaleOrdinal: jest.fn().mockReturnValue(
          Object.assign(jest.fn().mockReturnValue('#ff0000'), { domain: jest.fn().mockReturnThis(), range: jest.fn().mockReturnThis() })
        ),
        schemeCategory10: [],
        zoom: jest.fn().mockReturnValue({
          scaleExtent: jest.fn().mockReturnThis(),
          on: jest.fn().mockReturnThis(),
          scaleBy: jest.fn(),
          transform: {},
        }),
        forceSimulation: jest.fn().mockReturnValue({
          force: jest.fn().mockReturnThis(),
          on: jest.fn().mockReturnThis(),
          alphaTarget: jest.fn().mockReturnThis(),
          restart: jest.fn()
        }),
        forceLink: jest.fn().mockReturnValue({ id: jest.fn().mockReturnThis(), distance: jest.fn().mockReturnThis() }),
        forceManyBody: jest.fn().mockReturnValue({ strength: jest.fn().mockReturnThis() }),
        forceCenter: jest.fn(),
        drag: jest.fn().mockReturnValue({ on: jest.fn().mockReturnThis() }),
        zoomIdentity: { translate: jest.fn().mockReturnThis(), scale: jest.fn().mockReturnThis() }
      };

      await modalManager.openUniverseMapModal();
      // No assertion — just verifying no crash
    });
  });

  describe('showSystemDetails', () => {
    const detailsTemplate = `
      <div>
        <h3 id="system-name"></h3>
        <p id="system-status"></p>
        <div id="unexplored-message" class="hidden">Unexplored content</div>
        <div id="explored-content" class="hidden">
          <div id="stellar-objects-list"></div>
          <p id="system-connections"></p>
        </div>
      </div>
    `;

    test('renders fallback text and skips template loading when system is not found', async () => {
      const systemDetails = document.createElement('div');
      systemDetails.id = 'system-details';
      document.body.appendChild(systemDetails);
      const loadTemplateSpy = jest.spyOn(window.gameHelpers, 'loadTemplate').mockResolvedValue(detailsTemplate);

      // The requested node id (99) is absent from systems, so fallback text should render.
      await modalManager.showSystemDetails({ id: 99 }, [{ id: 1, name: 'Sol', connections: {} }], [], []);

      expect(document.getElementById('system-details').textContent).toBe('System not found');
      expect(loadTemplateSpy).not.toHaveBeenCalled();
      loadTemplateSpy.mockRestore();
    });

    test('throws when system details container is missing', async () => {
      await expect(
        modalManager.showSystemDetails({ id: 99 }, [{ id: 1, name: 'Sol', connections: {} }], [], [])
      ).rejects.toThrow(/Cannot set properties of null/);
    });

    test('renders unexplored state details', async () => {
      const systemDetails = document.createElement('div');
      systemDetails.id = 'system-details';
      document.body.appendChild(systemDetails);
      const loadTemplateSpy = jest.spyOn(window.gameHelpers, 'loadTemplate').mockResolvedValue(detailsTemplate);

      await expect(
        modalManager.showSystemDetails(
          { id: 1 },
          [{ id: 1, name: 'Sol', connections: { 2: {} } }],
          [{ id: 10, name: 'Earth', type: 'Planet', className: 'Earth-like', location: 1 }],
          []
        )
      ).resolves.toBeUndefined();

      expect(document.getElementById('system-name').textContent).toBe('Sol');
      expect(document.getElementById('system-status').textContent).toBe('Unexplored');
      expect(document.getElementById('unexplored-message').classList.contains('hidden')).toBe(false);
      expect(document.getElementById('explored-content').classList.contains('hidden')).toBe(true);
      expect(loadTemplateSpy).toHaveBeenCalledWith('./templates/system-details.html');
      loadTemplateSpy.mockRestore();
    });

    test('renders explored system with stellar objects and connections', async () => {
      const systemDetails = document.createElement('div');
      systemDetails.id = 'system-details';
      document.body.appendChild(systemDetails);
      const loadTemplateSpy = jest.spyOn(window.gameHelpers, 'loadTemplate').mockImplementation(async (templatePath) => {
        if (templatePath === './templates/system-details.html') {
          return detailsTemplate;
        }
        if (templatePath === './templates/stellar-object-item.html') {
          return `
            <div class="stellar-object-item">
              <span id="object-name"></span>
              <span id="object-type"></span>
              <span id="object-class"></span>
              <span id="object-owner"></span>
            </div>
          `;
        }
        return '';
      });

      await modalManager.showSystemDetails(
        { id: 1 },
        [{ id: 1, name: 'Sol', connections: { 2: {}, 3: {} } }],
        [
          { id: 10, name: 'Earth', type: 'Planet', className: 'Earth-like', location: 1, owner: 'Trade Guild' },
          // Mars is intentionally in another system to verify filtering by location.
          { id: 11, name: 'Mars', type: 'Planet', className: 'Barren', location: 2 }
        ],
        [1]
      );

      expect(document.getElementById('system-status').textContent).toBe('Explored');
      // Earth is in the selected system (location 1), while Mars is not; together these assertions validate filtering.
      expect(document.getElementById('stellar-objects-list').textContent).toContain('Earth');
      expect(document.getElementById('stellar-objects-list').textContent).not.toContain('Mars');
      expect(document.querySelectorAll('#stellar-objects-list .stellar-object-item')).toHaveLength(1);
      expect(document.getElementById('stellar-objects-list').textContent).toContain('Trade Guild');
      expect(document.getElementById('system-connections').textContent).toBe('System 2, System 3');
      expect(loadTemplateSpy).toHaveBeenCalledWith('./templates/stellar-object-item.html');
      loadTemplateSpy.mockRestore();
    });

    test('renders explored system with no stellar objects and no connections', async () => {
      const systemDetails = document.createElement('div');
      systemDetails.id = 'system-details';
      document.body.appendChild(systemDetails);
      const loadTemplateSpy = jest.spyOn(window.gameHelpers, 'loadTemplate').mockResolvedValue(detailsTemplate);

      await modalManager.showSystemDetails(
        { id: 1 },
        [{ id: 1, name: 'Sol', connections: {} }],
        [],
        [1]
      );

      expect(document.getElementById('stellar-objects-list').textContent).toContain('No stellar objects in this system');
      expect(document.getElementById('system-connections').textContent).toBe('None');
      loadTemplateSpy.mockRestore();
    });

    test('throws when system details template fails to load', async () => {
      const systemDetails = document.createElement('div');
      systemDetails.id = 'system-details';
      document.body.appendChild(systemDetails);
      const loadTemplateSpy = jest.spyOn(window.gameHelpers, 'loadTemplate').mockRejectedValue(new Error('template failed'));

      await expect(
        modalManager.showSystemDetails(
          { id: 1 },
          [{ id: 1, name: 'Sol', connections: {} }],
          [],
          [1]
        )
      ).rejects.toThrow('template failed');
      loadTemplateSpy.mockRestore();
    });
  });

  describe('getShipValue (via openCorporationStatusModal)', () => {
    describe('openJumpPlanner calculate-route', () => {
      const jumpPlannerHtml = `
          <div>
            <span id="current-system-display"></span>
            <input type="number" id="destination-system" value="">
            <button id="calculate-route-btn">Calculate</button>
            <div id="route-display"></div>
          </div>
        `;
      const jumpRouteHtml = `
          <div>
            <span id="route-path"></span>
            <span id="route-jumps"></span>
            <span id="route-tick-cost"></span>
            <span id="route-energy-required"></span>
            <span id="route-energy-available"></span>
            <div id="route-energy-warning" hidden></div>
            <button id="confirm-jump-route-btn"></button>
            <button id="cancel-jump-route-btn"></button>
          </div>
        `;

      function setupJumpPlannerApi() {
        mockApi.getLocationState.mockResolvedValue({
          playerState: { dockedAt: null, landedOn: null, location: 1 }
        });
        mockApi.invoke.mockImplementation(async (channel, _data) => {
          if (channel === 'get-all-systems') return [{ id: 1, name: 'Sol' }, { id: 2, name: 'Alpha' }];
          if (channel === 'calculate-jump-route') return { success: true, route: [1, 2], cost: 3, energyRequired: 10, currentEnergy: 80 };
          return null;
        });
        global.fetch
          .mockResolvedValueOnce({ ok: true, text: jest.fn().mockResolvedValue(jumpPlannerHtml) })
          .mockResolvedValueOnce({ ok: true, text: jest.fn().mockResolvedValue(jumpRouteHtml) });
      }

      test('shows error for invalid destination ID', async () => {
        mockApi.getLocationState.mockResolvedValue({
          playerState: { dockedAt: null, landedOn: null, location: 1 }
        });
        mockApi.invoke.mockResolvedValue([{ id: 1, name: 'Sol' }, { id: 2, name: 'Alpha' }]);
        global.fetch
          .mockResolvedValueOnce({ ok: true, text: jest.fn().mockResolvedValue(jumpPlannerHtml) })
          .mockResolvedValue({ ok: true, text: jest.fn().mockResolvedValue('<p id="error-message-text"></p>') });

        await modalManager.openJumpPlanner();
        document.getElementById('destination-system').value = '0';
        document.getElementById('calculate-route-btn').click();
        await new Promise(r => setTimeout(r, 50));
        expect(document.getElementById('route-display').textContent).not.toBe('');
      });

      test('shows error when destination equals current system', async () => {
        mockApi.getLocationState.mockResolvedValue({
          playerState: { dockedAt: null, landedOn: null, location: 1 }
        });
        mockApi.invoke.mockResolvedValue([{ id: 1, name: 'Sol' }, { id: 2, name: 'Alpha' }]);
        global.fetch
          .mockResolvedValueOnce({ ok: true, text: jest.fn().mockResolvedValue(jumpPlannerHtml) })
          .mockResolvedValue({ ok: true, text: jest.fn().mockResolvedValue('<p id="error-message-text"></p>') });

        await modalManager.openJumpPlanner();
        document.getElementById('destination-system').value = '1';
        document.getElementById('calculate-route-btn').click();
        await new Promise(r => setTimeout(r, 50));
        expect(document.getElementById('route-display').textContent).not.toBe('');
      });

      test('shows error for non-existent system', async () => {
        mockApi.getLocationState.mockResolvedValue({
          playerState: { dockedAt: null, landedOn: null, location: 1 }
        });
        mockApi.invoke.mockResolvedValue([{ id: 1, name: 'Sol' }, { id: 2, name: 'Alpha' }]);
        global.fetch
          .mockResolvedValueOnce({ ok: true, text: jest.fn().mockResolvedValue(jumpPlannerHtml) })
          .mockResolvedValue({ ok: true, text: jest.fn().mockResolvedValue('<p id="error-message-text"></p>') });

        await modalManager.openJumpPlanner();
        document.getElementById('destination-system').value = '99';
        document.getElementById('calculate-route-btn').click();
        await new Promise(r => setTimeout(r, 50));
        expect(document.getElementById('route-display').textContent).not.toBe('');
      });

      test('shows route details when route calculation succeeds', async () => {
        setupJumpPlannerApi();

        await modalManager.openJumpPlanner();
        document.getElementById('destination-system').value = '2';
        document.getElementById('calculate-route-btn').click();
        await new Promise(r => setTimeout(r, 50));

        expect(document.getElementById('route-jumps').textContent).toBe('1');
        expect(document.getElementById('route-tick-cost').textContent).toBe('3');
      });

      test('shows error when route calculation fails', async () => {
        mockApi.getLocationState.mockResolvedValue({
          playerState: { dockedAt: null, landedOn: null, location: 1 }
        });
        mockApi.invoke.mockImplementation(async (channel) => {
          if (channel === 'get-all-systems') return [{ id: 1, name: 'Sol' }, { id: 2, name: 'Alpha' }];
          if (channel === 'calculate-jump-route') return { success: false, reason: 'No route found' };
          return null;
        });
        global.fetch
          .mockResolvedValueOnce({ ok: true, text: jest.fn().mockResolvedValue(jumpPlannerHtml) })
          .mockResolvedValue({ ok: true, text: jest.fn().mockResolvedValue('<p id="error-message-text"></p>') });

        await modalManager.openJumpPlanner();
        document.getElementById('destination-system').value = '2';
        document.getElementById('calculate-route-btn').click();
        await new Promise(r => setTimeout(r, 50));
        // Should display error
        expect(document.getElementById('route-display').textContent).not.toBe('');
      });
    });

    test('returns 0 on error fetching ship data', async () => {
      global.fetch
        .mockResolvedValueOnce({
          ok: true,
          text: jest.fn().mockResolvedValue(
            '<span id="corp-name"></span><span id="corp-description"></span><span id="corp-value"></span><div id="corp-planets-list"></div><div id="corp-ships-list"></div>'
          )
        })
        .mockResolvedValueOnce({
          ok: true,
          text: jest.fn().mockResolvedValue(
            '<div class="asset-item"><strong id="asset-name"></strong><span id="asset-class"></span><br><span id="asset-location"></span><br>Value: <span id="asset-value"></span> credits</div>'
          )
        });

      mockApi.getLocationState.mockResolvedValue({
        playerState: {
          ship: 'Unknown',
          system: 1,
          corporation: { name: 'C', description: '', value: 0, totalCashReserves: 0, stellarObjects: [] }
        }
      });
      mockApi.getUniverseState.mockResolvedValue({ stellarObjects: [] });
      // Simulate error from getGameData
      mockApi.getGameData.mockRejectedValue(new Error('Ship data not found'));

      await modalManager.openCorporationStatusModal();

      const shipValueEl = document.getElementById('corp-ships-list')?.querySelector('#asset-value');
      if (shipValueEl) {
        expect(shipValueEl.textContent).toBe('0');
      }
      expect(window.logger.error).toHaveBeenCalled();
    });
  });

  describe('delegation to modal modules', () => {
    test('openCompanyManagementModal delegates to companyModal', async () => {
      const spy = jest.spyOn(companyModal, 'openCompanyManagementModal').mockResolvedValue(undefined);
      await modalManager.openCompanyManagementModal('Trade Guild');
      expect(spy).toHaveBeenCalledWith('Trade Guild');
      spy.mockRestore();
    });

    test('openBuildingsModal delegates to companyModal', async () => {
      const spy = jest.spyOn(companyModal, 'openBuildingsModal').mockResolvedValue(undefined);
      const obj = { id: 2 };
      const buildings = [{ type: 'Mine' }];
      await modalManager.openBuildingsModal(obj, buildings);
      expect(spy).toHaveBeenCalledWith(obj, buildings);
      spy.mockRestore();
    });

    test('openTradeModal delegates to tradeModal', async () => {
      const spy = jest.spyOn(tradeModal, 'openTradeModal').mockResolvedValue(undefined);
      const obj = { id: 1 };
      await modalManager.openTradeModal(obj);
      expect(spy).toHaveBeenCalledWith(obj);
      spy.mockRestore();
    });
  });

  describe('modal markup', () => {
    test('every data-message key in app/modals and app/templates exists in game_messages.json', () => {
      const entries = listMarkupMessageKeys();
      expect(entries.length).toBeGreaterThan(0);

      const missing = entries.filter(({ key }) => typeof getGameMessages(DEFAULT_DATA_DIR, key) !== 'string');
      expect(missing).toEqual([]);
    });
  });
});
