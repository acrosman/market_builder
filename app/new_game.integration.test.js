/**
 * Integration tests for new_game.js
 * Loads the actual module and exercises all code paths.
 */

// d3 must be available globally before new_game.js is loaded since it uses d3 inside callbacks.
const d3Callbacks = {};

function createD3MockEl() {
  const el = {
    attr: jest.fn(function () { return this; }),
    style: jest.fn(function () { return this; }),
    call: jest.fn(function () { return this; }),
    on: jest.fn(function (event, handler) {
      d3Callbacks[event] = handler;
      return this;
    }),
    text: jest.fn(function () { return this; }),
    append: jest.fn(() => createD3MockEl()),
    selectAll: jest.fn(() => createD3MockEl()),
    data: jest.fn(function () { return this; }),
    join: jest.fn(function () { return this; }),
    node: jest.fn(() => ({ getBBox: () => ({ x: 0, y: 0, width: 100, height: 100 }) })),
    transition: jest.fn(() => ({ duration: jest.fn(() => ({ call: jest.fn() })) })),
    remove: jest.fn(function () { return this; }),
    insert: jest.fn(function () { return this; })
  };
  return el;
}

global.d3 = {
  select: jest.fn(() => createD3MockEl()),
  scaleOrdinal: jest.fn(() => {
    const scale = jest.fn(type => `color-${type}`);
    scale.domain = jest.fn(function () { return this; });
    scale.range = jest.fn(function () { return this; });
    return scale;
  }),
  schemeCategory10: ['#1f77b4', '#ff7f0e', '#2ca02c'],
  forceSimulation: jest.fn(() => ({
    force: jest.fn(function () { return this; }),
    on: jest.fn(function () { return this; }),
    alphaTarget: jest.fn(function () { return this; }),
    restart: jest.fn()
  })),
  forceLink: jest.fn(() => ({ id: jest.fn(function () { return this; }), distance: jest.fn(function () { return this; }) })),
  forceManyBody: jest.fn(() => ({ strength: jest.fn(function () { return this; }) })),
  forceCenter: jest.fn(() => ({})),
  zoom: jest.fn(() => ({
    scaleExtent: jest.fn(function () { return this; }),
    on: jest.fn(function () { return this; })
  })),
  zoomIdentity: { translate: jest.fn(function () { return this; }), scale: jest.fn(function () { return this; }) },
  drag: jest.fn(() => ({ on: jest.fn(function () { return this; }) }))
};

const { getGameMessages } = require('../src/gameMessages');
const { DEFAULT_DATA_DIR, createMessageResolver } = require('./testFixtures');

describe('new_game.js (integration)', () => {
  let registeredCallbacks;

  const mockGraph = {
    systems: [
      { id: 1, name: 'Alpha', connections: { 2: 5 } },
      { id: 2, name: 'Beta', connections: { 1: 5 } }
    ],
    stellarObjects: [
      { type: 'Planet', location: 1 },
      { type: 'Space Station', location: 2 }
    ]
  };

  const mockSummary = {
    typeTotals: { Planet: 1, 'Space Station': 1 }
  };

  let newGame;
  let galaxyDefaults;
  let messages;

  /**
   * Load new_game.js against the current DOM and wait for its form setup.
   * @returns {Promise<void>}
   */
  async function loadNewGame() {
    jest.isolateModules(() => {
      newGame = require('./new_game');
    });
    await newGame.newGameFormReady;
  }

  beforeEach(async () => {
    document.body.innerHTML = `
      <h1 data-message="new_game.heading"></h1>
      <div class="universe-view">
        <form id="new-game-form">
          <span data-message="new_game.system_count"></span>
          <input type="text" name="systemCount" value="10" />
          <input type="text" name="connectionCount" value="2" />
          <input type="text" name="stellarObjectCount" value="3" />
          <input type="number" name="rivalCount" max="6" value="1" />
          <button id="generate-btn" type="submit" data-message="new_game.generate"></button>
        </form>
        <button id="close-btn" data-message="new_game.close"></button>
        <button id="proceed-btn" class="hidden" data-message="new_game.proceed" disabled></button>
        <div id="universe-diagram" style="width:800px;height:600px;"></div>
        <div class="universe-info"></div>
      </div>
    `;

    registeredCallbacks = {};
    galaxyDefaults = { systemCount: 30, connectionCount: 75, stellarObjectCount: 60, rivalCount: 3, maxRivalCount: 5 };
    messages = createMessageResolver();
    window.api = {
      send: jest.fn(),
      invoke: jest.fn(async (channel, key) => {
        if (channel === 'get-galaxy-defaults') return galaxyDefaults;
        if (channel === 'get-game-messages') return getGameMessages(DEFAULT_DATA_DIR, key);
        return undefined;
      }),
      receive: jest.fn().mockImplementation((channel, cb) => {
        registeredCallbacks[channel] = cb;
      })
    };
    require('./gameHelpers'); // sets window.gameHelpers, as its <script> tag does

    await loadNewGame();
  });

  afterEach(() => {
    document.body.innerHTML = '';
    delete window.api;
  });

  test('fills the labels and title from game_messages.json', () => {
    expect(document.querySelector('h1').textContent).toBe('New Universe Settings');
    expect(document.querySelector('[data-message="new_game.system_count"]').textContent).toBe('Number of Systems:');
    expect(document.getElementById('generate-btn').textContent).toBe('Generate Universe');
    expect(document.title).toBe('New Universe - Universe Market Builder');
    expect(messages.missingKeys).toEqual([]);
  });

  test('starts the form at the galaxy defaults from the main process (M1.1)', () => {
    const form = document.getElementById('new-game-form');
    expect(window.api.invoke).toHaveBeenCalledWith('get-galaxy-defaults');
    expect(form.querySelector('[name="systemCount"]').value).toBe('30');
    expect(form.querySelector('[name="connectionCount"]').value).toBe('75');
    expect(form.querySelector('[name="stellarObjectCount"]').value).toBe('60');
    expect(form.querySelector('[name="rivalCount"]').value).toBe('3');
    expect(form.querySelector('[name="rivalCount"]').max).toBe('5');
  });

  test('keeps the markup values when the defaults cannot be read', async () => {
    window.api.invoke.mockImplementation(async (channel, key) => {
      if (channel === 'get-galaxy-defaults') throw new Error('IPC down');
      return getGameMessages(DEFAULT_DATA_DIR, key);
    });
    window.logger = { error: jest.fn() };
    document.querySelector('[name="systemCount"]').value = '12';

    await loadNewGame();

    expect(document.querySelector('[name="systemCount"]').value).toBe('12');
    expect(window.logger.error).toHaveBeenCalledWith('Error loading galaxy defaults:', expect.any(Error));
    delete window.logger;
  });

  test('submitting the form sends create-universe with parsed numbers', () => {
    const form = document.getElementById('new-game-form');
    form.dispatchEvent(new Event('submit'));
    expect(window.api.send).toHaveBeenCalledWith('create-universe', {
      systemCount: 30,
      connectionCount: 75,
      stellarObjectCount: 60,
      rivalCount: 3
    });
  });

  test('submitting the form disables the generate button', async () => {
    const form = document.getElementById('new-game-form');
    form.dispatchEvent(new Event('submit'));
    await new Promise(r => setTimeout(r, 0));
    const btn = document.getElementById('generate-btn');
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toBe('Generating...');
  });

  test('clicking close-btn calls window.close', () => {
    const closeSpy = jest.fn();
    global.window.close = closeSpy;
    document.getElementById('close-btn').click();
    expect(closeSpy).toHaveBeenCalled();
  });

  test('universe-created receive handler is registered', () => {
    expect(registeredCallbacks['universe-created']).toBeInstanceOf(Function);
  });

  describe('universe-created callback', () => {
    let payload;

    beforeEach(() => {
      payload = { graph: mockGraph, summary: mockSummary };
    });

    test('re-enables generate button after universe is created', async () => {
      const generateBtn = document.getElementById('generate-btn');
      generateBtn.disabled = true;

      await registeredCallbacks['universe-created'](payload);
      await new Promise(r => setTimeout(r, 0));

      expect(generateBtn.disabled).toBe(false);
      expect(generateBtn.textContent).toBe('Generate Universe');
    });

    test('shows and enables the proceed button', async () => {
      await registeredCallbacks['universe-created'](payload);
      await new Promise(r => setTimeout(r, 0));

      // The original proceedBtn is replaced by cloneNode; find the new one
      const proceedBtn = document.getElementById('proceed-btn');
      expect(proceedBtn).toBeTruthy();
      expect(proceedBtn.classList.contains('hidden')).toBe(false);
      expect(proceedBtn.disabled).toBe(false);
    });

    test('clicking proceed btn sends proceed-to-player-creation', async () => {
      await registeredCallbacks['universe-created'](payload);
      await new Promise(r => setTimeout(r, 0));

      const proceedBtn = document.getElementById('proceed-btn');
      proceedBtn.click();
      expect(window.api.send).toHaveBeenCalledWith('proceed-to-player-creation');
    });

    test('renders the universe diagram using d3', async () => {
      await registeredCallbacks['universe-created'](payload);
      await new Promise(r => setTimeout(r, 0));
      expect(global.d3.select).toHaveBeenCalled();
    });

    test('displays stellar object type counts', async () => {
      await registeredCallbacks['universe-created'](payload);
      await new Promise(r => setTimeout(r, 0));

      const summaryDiv = document.getElementById('stellar-object-summary');
      expect(summaryDiv).toBeTruthy();
      expect(Array.from(summaryDiv.children).map(child => child.textContent))
        .toEqual(['Stellar Object Counts:', 'Planet: 1', 'Space Station: 1']);
    });

    test('displays color key for stellar objects', async () => {
      await registeredCallbacks['universe-created'](payload);
      await new Promise(r => setTimeout(r, 0));

      const keyDiv = document.getElementById('stellar-object-color-key');
      expect(keyDiv).toBeTruthy();
      expect(Array.from(keyDiv.children).map(child => child.textContent))
        .toEqual(['System Color Key:', 'Planet', 'Space Station']);
      expect(keyDiv.querySelectorAll('.universe-color-swatch')).toHaveLength(2);
    });

    test('existing stellar-object-summary div is reused on second call', async () => {
      await registeredCallbacks['universe-created'](payload);
      await new Promise(r => setTimeout(r, 0));
      await registeredCallbacks['universe-created'](payload);
      await new Promise(r => setTimeout(r, 0));

      const summaryDivs = document.querySelectorAll('#stellar-object-summary');
      expect(summaryDivs.length).toBe(1);
    });
  });
});
