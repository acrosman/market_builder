(function () {
  const { replaceMessageVariables } = typeof module !== 'undefined' && module.exports
    ? require('../shared/messageUtils')
    : window.messageUtils;

  /**
   * Calculate total cargo mass from a cargo object and goods data.
   * Passengers are counted at 10 people per metric ton.
   * @param {Object} cargo - Map of good names to quantities.
   * @param {Object} goodsData - Goods data definitions including finishedMass.
   * @returns {number} Total cargo mass in metric tons.
   */
  function calculateCargoMass(cargo, goodsData) {
    let cargoUsed = 0;

    for (const [goodName, quantity] of Object.entries(cargo)) {
      if (goodName === 'passengers') continue;
      const good = goodsData[goodName];
      if (good && good.finishedMass) {
        const mass = good.finishedMass.mass;
        const units = good.finishedMass.units;
        if (units === 'metric tons') {
          cargoUsed += mass * quantity;
        } else if (units === 'kilograms') {
          cargoUsed += (mass * quantity) / 1000;
        }
      }
    }

    if (cargo.passengers) {
      cargoUsed += cargo.passengers / 10;
    }

    return cargoUsed;
  }

  /**
   * Load an HTML template file and return its text contents.
   * @param {string} templatePath - Relative template path.
   * @returns {Promise<string>} Template HTML as text.
   */
  async function loadTemplate(templatePath) {
    const response = await fetch(templatePath);
    if (!response.ok) {
      throw new Error(`Failed to load template: ${templatePath}`);
    }
    return response.text();
  }

  /**
   * Log renderer errors through window.logger when available.
   * Falls back to console.error when logger bridge is unavailable.
   * @param {string} message - Error message prefix.
   * @param {*} error - Error payload.
   * @returns {void}
   * @example
   * window.gameHelpers.logClientError('Error opening load game dialog:', error);
   */
  function logClientError(message, error) {
    if (typeof window !== 'undefined' && window.logger && typeof window.logger.error === 'function') {
      window.logger.error(message, error);
    } else {
      console.error(message, error);
    }
  }

  /**
   * Fill every element under `root` that carries a `data-message` attribute with its localized text.
   * The attribute holds a `game_messages.json` key path, without the `message:` prefix. Elements
   * with child elements are emptied, so put the attribute on a leaf element.
   * @param {ParentNode} root - Element (or document) whose descendants are filled.
   * @param {Function} resolveMessageText - Async resolver: `(messageKey) => Promise<string>`.
   * @returns {Promise<void>}
   * @example
   * // <h4 data-message="trade.buy_heading"></h4>
   * await window.gameHelpers.applyMessageLabels(modalBody, resolveMessageText);
   */
  async function applyMessageLabels(root, resolveMessageText) {
    if (!root || typeof root.querySelectorAll !== 'function' || typeof resolveMessageText !== 'function') {
      return;
    }

    const elements = Array.from(root.querySelectorAll('[data-message]'));
    await Promise.all(elements.map(async (element) => {
      const text = await resolveMessageText(element.dataset.message);
      element.textContent = text || '';
    }));
  }

  /**
   * Resolve a `game_messages.json` key to its text through the main process, substituting `{token}`
   * variables. Never throws: a missing key or a failed call returns the fallback, and failures are logged.
   * @param {string} messageKey - Dot-delimited key, without the `message:` prefix.
   * @param {Object} [vars={}] - Values for `{token}` placeholders.
   * @param {string} [fallback=''] - Returned when the message is unavailable.
   * @returns {Promise<string>} The message text.
   * @example
   * const label = await window.gameHelpers.resolveMessageText('new_game.generating');
   */
  async function resolveMessageText(messageKey, vars = {}, fallback = '') {
    try {
      const message = await window.api.invoke('get-game-messages', messageKey);
      if (typeof message !== 'string') {
        return fallback;
      }
      return replaceMessageVariables(message, vars);
    } catch (error) {
      logClientError('Error resolving message text:', error);
      return fallback;
    }
  }

  const api = {
    resolveMessageText,
    calculateCargoMass,
    replaceMessageVariables,
    loadTemplate,
    logClientError,
    applyMessageLabels
  };

  if (typeof window !== 'undefined') {
    window.gameHelpers = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
