/**
 * Shared fixtures for renderer (jsdom) tests. Not loaded by any page.
 * The main-process equivalent is src/testFixtures.js.
 */
const fs = require('fs');
const path = require('path');
const { getGameMessages } = require('../src/gameMessages');
const { replaceMessageVariables } = require('../shared/messageUtils');

const APP_DIR = __dirname;
const DEFAULT_DATA_DIR = 'data/default/en-us';

/**
 * Build the game window's modal shell (#game-modal, #modal-title, #modal-body, close button).
 * @returns {void}
 * @example
 * beforeEach(() => setupModalDom());
 */
function setupModalDom() {
  document.body.innerHTML = `
    <div id="game-modal">
      <div class="modal-content">
        <h2 id="modal-title"></h2>
        <div id="modal-body"></div>
        <button id="modal-close-btn">X</button>
      </div>
    </div>
  `;
}

/**
 * Create a mocked window.api bridge and the context object game.js passes to modalManager.init().
 * resolveMessageText resolves to '' unless a test overrides it (see createMessageResolver()).
 * @returns {{mockApi: Object, mockContext: Object}} Fresh mocks.
 * @example
 * const { mockApi, mockContext } = createModalTestContext();
 * modalManager.init(mockContext);
 */
function createModalTestContext() {
  const mockApi = {
    send: jest.fn(),
    invoke: jest.fn(),
    receive: jest.fn(),
    getLocationState: jest.fn(),
    getUniverseState: jest.fn(),
    getUniverseMapData: jest.fn(),
    getGameData: jest.fn(),
    getGameSettings: jest.fn()
  };

  const mockContext = {
    api: mockApi,
    addMessage: jest.fn(),
    resolveMessageText: jest.fn().mockResolvedValue(''),
    updateLocationDisplay: jest.fn().mockResolvedValue(undefined),
    updateShipStatus: jest.fn().mockResolvedValue(undefined),
    displayStellarObjectProperties: jest.fn().mockResolvedValue(undefined),
    executeJumpSequence: jest.fn().mockResolvedValue(undefined),
    refreshCompanyManagementButtons: jest.fn().mockResolvedValue(undefined)
  };

  return { mockApi, mockContext };
}

/**
 * Create a resolveMessageText stand-in backed by the real game_messages.json.
 * Keys that don't resolve to a string are recorded in `missingKeys` and resolve to '', so a test
 * can assert that every key the code asked for exists.
 * @param {string} [dataDir='data/default/en-us'] - Data directory holding game_messages.json.
 * @returns {{resolve: Function, missingKeys: string[]}} Resolver and the keys it couldn't find.
 * @example
 * const messages = createMessageResolver();
 * mockContext.resolveMessageText.mockImplementation(messages.resolve);
 * // ...
 * expect(messages.missingKeys).toEqual([]);
 */
function createMessageResolver(dataDir = DEFAULT_DATA_DIR) {
  const missingKeys = [];

  /**
   * Resolve a key and substitute variables.
   * @param {string} messageKey - Dot-path key.
   * @param {Object} [vars={}] - Token values.
   * @returns {Promise<string>} Resolved text, or '' when missing.
   */
  async function resolve(messageKey, vars = {}) {
    const message = getGameMessages(dataDir, messageKey);
    if (typeof message !== 'string') {
      missingKeys.push(messageKey);
      return '';
    }
    return replaceMessageVariables(message, vars);
  }

  return { resolve, missingKeys };
}

/**
 * Create a fetch mock that serves real files from app/, as the renderer's loadTemplate() would.
 * @returns {jest.Mock} fetch replacement resolving to { ok, text() }.
 * @example
 * global.fetch = createAppFileFetch();
 * await window.gameHelpers.loadTemplate('./modals/trade.html'); // the real trade.html
 */
function createAppFileFetch() {
  return jest.fn(async (relativePath) => {
    const filePath = path.join(APP_DIR, relativePath);
    if (!fs.existsSync(filePath)) {
      return { ok: false, text: async () => '' };
    }
    const contents = fs.readFileSync(filePath, 'utf-8');
    return { ok: true, text: async () => contents };
  });
}

/**
 * List every data-message key used in the page markup in app/ and the markup under app/modals and
 * app/templates.
 * @returns {{file: string, key: string}[]} One entry per attribute.
 * @example
 * listMarkupMessageKeys().forEach(({ key }) => expect(getGameMessages(dataDir, key)).toEqual(expect.any(String)));
 */
function listMarkupMessageKeys() {
  const entries = [];
  for (const dir of ['.', 'modals', 'templates']) {
    const dirPath = path.join(APP_DIR, dir);
    for (const name of fs.readdirSync(dirPath).filter(n => n.endsWith('.html'))) {
      const html = fs.readFileSync(path.join(dirPath, name), 'utf-8');
      for (const match of html.matchAll(/data-message="([^"]+)"/g)) {
        entries.push({ file: path.posix.join(dir, name), key: match[1] });
      }
    }
  }
  return entries;
}

module.exports = {
  DEFAULT_DATA_DIR,
  setupModalDom,
  createModalTestContext,
  createMessageResolver,
  createAppFileFetch,
  listMarkupMessageKeys
};
