const fs = require('fs');
const path = require('path');

/**
 * Read a stylesheet from app/css.
 * @param {string} file - File name, e.g. 'base.css'.
 * @returns {string} Stylesheet text.
 * @example
 * const css = readStylesheet('base.css');
 */
function readStylesheet(file) {
  return fs.readFileSync(path.join(__dirname, 'css', file), 'utf8');
}

describe('stylesheets', () => {
  // Regression: `.action-btn { display: block }` in game.css loads after `.hidden` in base.css with the same
  // specificity, so a hidden Build button stayed visible beside the "Built" marker. jsdom's computed styles
  // ignore !important, so this checks the rule itself rather than rendering it.
  test('the hidden class beats any component display rule', () => {
    const hiddenRule = readStylesheet('base.css').match(/(^|\n)\.hidden\s*\{([^}]*)\}/);

    expect(hiddenRule).not.toBeNull();
    expect(hiddenRule[2]).toMatch(/display:\s*none\s*!important/);
  });
});
