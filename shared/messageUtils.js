(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
    return;
  }

  root.messageUtils = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  /**
   * Replace {token} variables in a message string.
   * Unmatched tokens are left as-is in the output.
   * @param {string} message - Message template with {variable} tokens.
   * @param {Object} [vars={}] - Map of variable names to replacement values.
   * @returns {string|null} Message with variables replaced, or null for invalid input.
   * @example
   * const text = replaceMessageVariables('Hello {name}!', { name: 'Captain' });
   */
  function replaceMessageVariables(message, vars = {}) {
    if (typeof message !== 'string') {
      return null;
    }

    return message.replace(/\{(\w+)\}/g, (match, variable) => {
      if (Object.prototype.hasOwnProperty.call(vars, variable)) {
        const replacementValue = vars[variable];
        if (replacementValue === null || replacementValue === undefined) {
          return match;
        }
        return String(replacementValue);
      }
      return match;
    });
  }

  /**
   * Which message says what the bank did to a company, and its values with thousands separators. Used by the game console and
   * by the balance harness, so both say the same.
   * @param {Object} event - From `report.solvency` (src/solvency.js).
   * @returns {{messageKey: string, vars: Object}} Key in game_messages.json and its values.
   * @example
   * describeBankEvent({ type: 'world_seized', surplus: 8800, credited: 11200 }).messageKey; // 'time.solvency.world_seized_surplus'
   */
  function describeBankEvent(event) {
    const amounts = Object.fromEntries(['amount', 'debt', 'value', 'credited', 'surplus', 'writtenOff']
      .filter(key => Number.isFinite(event[key]))
      .map(key => [key, event[key].toLocaleString()]));
    const key = event.type === 'world_seized' && event.surplus > 0 ? 'world_seized_surplus' : event.type;
    return { messageKey: `time.solvency.${key}`, vars: { ...event, ...amounts } };
  }

  return {
    describeBankEvent,
    replaceMessageVariables
  };
});
