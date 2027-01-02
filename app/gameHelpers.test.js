const {
  calculateCargoMass,
  calculateHoldMass,
  replaceMessageVariables,
  loadTemplate,
  logClientError,
  applyMessageLabels,
  resolveMessageText,
  selectTab,
  formatSigned,
  formatList,
  describeAlerts
} = require('./gameHelpers');
const { createMessageResolver } = require('./testFixtures');

describe('gameHelpers', () => {
  describe('calculateCargoMass', () => {
    test('returns 0 for empty cargo', () => {
      expect(calculateCargoMass({}, {})).toBe(0);
    });

    test('calculates mass for metric ton goods', () => {
      const cargo = { iron: 5 };
      const goodsData = { iron: { finishedMass: { mass: 2, units: 'metric tons' } } };
      expect(calculateCargoMass(cargo, goodsData)).toBe(10);
    });

    test('converts kilograms to metric tons', () => {
      const cargo = { coffee: 100 };
      const goodsData = { coffee: { finishedMass: { mass: 500, units: 'kilograms' } } };
      expect(calculateCargoMass(cargo, goodsData)).toBe(50);
    });

    test('counts passengers at 10 per ton', () => {
      const cargo = { passengers: 20 };
      const goodsData = {};
      expect(calculateCargoMass(cargo, goodsData)).toBe(2);
    });

    test('skips goods not in goodsData', () => {
      const cargo = { unknownGood: 5 };
      expect(calculateCargoMass(cargo, {})).toBe(0);
    });

    test('skips goods with no finishedMass', () => {
      const cargo = { ore: 5 };
      const goodsData = { ore: { label: 'Ore', value: 100 } };
      expect(calculateCargoMass(cargo, goodsData)).toBe(0);
    });

    test('ignores goods with unsupported units', () => {
      const cargo = { exotic: 5 };
      const goodsData = { exotic: { finishedMass: { mass: 100, units: 'liters' } } };
      expect(calculateCargoMass(cargo, goodsData)).toBe(0);
    });

    test('handles mixed cargo with goods and passengers', () => {
      const cargo = { iron: 2, passengers: 30 };
      const goodsData = { iron: { finishedMass: { mass: 1, units: 'metric tons' } } };
      // 2 tons (iron) + 3 tons (30 passengers / 10) = 5
      expect(calculateCargoMass(cargo, goodsData)).toBe(5);
    });

    test('accumulates mass from multiple goods', () => {
      const cargo = { iron: 3, food: 2 };
      const goodsData = {
        iron: { finishedMass: { mass: 2, units: 'metric tons' } },
        food: { finishedMass: { mass: 500, units: 'kilograms' } }
      };
      // 6 tons (iron) + 1 ton (food) = 7
      expect(calculateCargoMass(cargo, goodsData)).toBe(7);
    });
  });

  describe('calculateHoldMass', () => {
    const goodsData = { iron: { finishedMass: { mass: 2, units: 'metric tons' } } };

    test('adds the company\'s cargo to the player\'s own, passengers included (D-96)', () => {
      expect(calculateHoldMass({ cargo: { iron: 1, passengers: 10 }, companyCargo: { iron: 3 } }, goodsData)).toBe(9);
    });

    test('is 0 for missing cargo or state', () => {
      expect(calculateHoldMass({}, goodsData)).toBe(0);
      expect(calculateHoldMass(null, null)).toBe(0);
    });
  });

  describe('replaceMessageVariables', () => {
    test('replaces a single variable', () => {
      expect(replaceMessageVariables('Hello {name}!', { name: 'Captain' }))
        .toBe('Hello Captain!');
    });

    test('replaces multiple variables', () => {
      expect(replaceMessageVariables('{a} and {b}', { a: 'foo', b: 'bar' }))
        .toBe('foo and bar');
    });

    test('leaves unmatched tokens intact', () => {
      expect(replaceMessageVariables('System {id}', {}))
        .toBe('System {id}');
    });

    test('returns message unchanged when no tokens present', () => {
      expect(replaceMessageVariables('No tokens here', { x: 1 }))
        .toBe('No tokens here');
    });

    test('handles empty string message', () => {
      expect(replaceMessageVariables('', { x: 1 })).toBe('');
    });

    test('handles numeric replacement values', () => {
      expect(replaceMessageVariables('System {id}', { id: 42 }))
        .toBe('System 42');
    });

    test('replaces same token multiple times', () => {
      expect(replaceMessageVariables('{x} and {x}', { x: 'yes' }))
        .toBe('yes and yes');
    });

    test('does not replace partial token syntax', () => {
      expect(replaceMessageVariables('no {braces here', { braces: 'X' }))
        .toBe('no {braces here');
    });

    test('returns null for non-string messages', () => {
      expect(replaceMessageVariables(null, { name: 'Captain' })).toBeNull();
    });

    test('handles missing variables object', () => {
      expect(replaceMessageVariables('Hello {name}!', undefined))
        .toBe('Hello {name}!');
    });

    test('leaves tokens intact for null and undefined values', () => {
      expect(replaceMessageVariables('Hello {name}!', { name: null }))
        .toBe('Hello {name}!');
      expect(replaceMessageVariables('Hello {name}!', { name: undefined }))
        .toBe('Hello {name}!');
    });
  });

  describe('loadTemplate', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    test('returns template text when fetch succeeds', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        text: jest.fn().mockResolvedValue('<div>template</div>')
      });

      await expect(loadTemplate('./templates/example.html')).resolves.toBe('<div>template</div>');
      expect(global.fetch).toHaveBeenCalledWith('./templates/example.html');
    });

    test('throws when fetch response is not ok', async () => {
      global.fetch = jest.fn().mockResolvedValue({ ok: false, text: jest.fn() });

      await expect(loadTemplate('./templates/missing.html'))
        .rejects
        .toThrow('Failed to load template: ./templates/missing.html');
    });
  });

  describe('logClientError', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    test('uses window.logger.error when available', () => {
      const loggerError = jest.fn();
      window.logger = { error: loggerError };

      logClientError('Example message', new Error('example'));

      expect(loggerError).toHaveBeenCalledWith('Example message', expect.any(Error));
      delete window.logger;
    });

    test('falls back to console.error when window.logger is unavailable', () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      delete window.logger;

      logClientError('Example message', new Error('example'));

      expect(consoleErrorSpy).toHaveBeenCalledWith('Example message', expect.any(Error));
    });
  });

  describe('resolveMessageText', () => {
    afterEach(() => {
      delete window.api;
      delete window.logger;
    });

    test('asks the main process for the key and fills in variables', async () => {
      window.api = { invoke: jest.fn().mockResolvedValue('Generating {count} systems') };

      await expect(resolveMessageText('new_game.generating', { count: 30 })).resolves.toBe('Generating 30 systems');
      expect(window.api.invoke).toHaveBeenCalledWith('get-game-messages', 'new_game.generating');
    });

    test('returns the fallback for a missing key, or an empty string without one', async () => {
      window.api = { invoke: jest.fn().mockResolvedValue({ nested: true }) };

      await expect(resolveMessageText('new_game', {}, 'fallback')).resolves.toBe('fallback');
      await expect(resolveMessageText('new_game')).resolves.toBe('');
    });

    test('logs and returns the fallback when the call fails', async () => {
      window.api = { invoke: jest.fn().mockRejectedValue(new Error('IPC down')) };
      window.logger = { error: jest.fn() };

      await expect(resolveMessageText('new_game.generate', {}, 'fallback')).resolves.toBe('fallback');
      expect(window.logger.error).toHaveBeenCalledWith('Error resolving message text:', expect.any(Error));
    });
  });

  test('formatSigned shows a change with its sign, and nothing as 0', () => {
    expect([1234, -28, 0, undefined].map(formatSigned)).toEqual(['+1,234', '-28', '0', '0']);
  });

  test('formatList joins names as a sentence would', () => {
    expect([[], ['Wheat'], ['Wheat', 'Yeast'], ['Bread', 'Wheat', 'Yeast']].map(formatList))
      .toEqual(['', 'Wheat', 'Wheat and Yeast', 'Bread, Wheat, and Yeast']);
  });

  describe('describeAlerts', () => {
    const full = (worldId, worldName, goodLabel) =>
      ({ key: `market_full:${worldId}:${goodLabel}`, type: 'market_full', worldId, worldName, goodLabel });
    const short = (worldId, worldName, buildingLabel) =>
      ({ key: `cash_reserve:${worldId}:${buildingLabel}`, type: 'cash_reserve', worldId, worldName, buildingLabel });
    const lowCash = { key: 'low_cash', type: 'low_cash', companyName: 'Acme', cash: '120', upkeep: '80', days: 7 };

    /**
     * The text the player sees for some alerts, from the real messages.
     * @param {Object[]} alerts - Alerts.
     * @returns {Promise<string[]>} One text a message.
     */
    async function textsFor(alerts) {
      const { resolve, missingKeys } = createMessageResolver();
      const texts = await Promise.all(describeAlerts(alerts).map(({ messageKey, vars }) => resolve(messageKey, vars)));
      expect(missingKeys).toEqual([]);
      return texts;
    }

    test('a neglected world has its own line beside its other warnings (M4.1c)', async () => {
      const neglected = { key: 'neglected:3', type: 'neglected', worldId: 3, worldName: 'Elara', running: 1, required: 5 };
      expect(await textsFor([full(3, 'Elara', 'Wheat'), neglected])).toEqual([
        'Elara is full of Wheat. Production has been reduced.',
        'Elara is neglected and losing value. Buildings running: 1 of 5 needed.'
      ]);
    });

    test('gathers a world\'s warnings into one line, and keeps worlds and companies apart', async () => {
      expect(await textsFor([
        full(3, 'Elara', 'Wheat'), lowCash, full(5, 'Vivant', 'Cotton'), full(3, 'Elara', 'Yeast'),
        short(5, 'Vivant', 'Factory'), short(5, 'Vivant', 'Retail Center'), short(7, 'Terra', 'Factory')
      ])).toEqual([
        'Elara is full of Wheat and Yeast. Production has been reduced.',
        'Cash is low: Acme has 120 cr, less than 7 days of upkeep at 80 cr a day.',
        'Vivant is full of Cotton. Production has been reduced. ' +
          'Factory and Retail Center there stopped buying goods to keep the cash reserve.',
        'Factory on Terra stopped buying goods to keep the cash reserve.'
      ]);
    });

    test('names a good once, tells worlds with the same name apart, and gives nothing for no alerts', () => {
      expect(describeAlerts([full(3, 'Elara', 'Wheat'), full(3, 'Elara', 'Wheat')])[0].vars.goods).toBe('Wheat');
      expect(describeAlerts([full(3, 'Elara', 'Wheat'), full(4, 'Elara', 'Yeast')])).toHaveLength(2);
      expect(describeAlerts([])).toEqual([]);
    });
  });

  describe('selectTab', () => {
    afterEach(() => {
      document.body.innerHTML = '';
    });

    test('selects the named tab and shows only its panel', () => {
      const root = document.createElement('div');
      for (const name of ['stock', 'retail']) {
        const button = document.createElement('button');
        button.setAttribute('role', 'tab');
        button.dataset.tab = name;
        const panel = document.createElement('div');
        panel.setAttribute('role', 'tabpanel');
        panel.dataset.tabPanel = name;
        root.append(button, panel);
      }

      selectTab(root, 'retail');

      const [stockTab, stockPanel, retailTab, retailPanel] = root.children;
      expect(retailTab.getAttribute('aria-selected')).toBe('true');
      expect(retailTab.getAttribute('tabindex')).toBe('0');
      expect(stockTab.getAttribute('aria-selected')).toBe('false');
      expect(stockPanel.classList.contains('hidden')).toBe(true);
      expect(retailPanel.classList.contains('hidden')).toBe(false);
      expect(() => selectTab(null, 'retail')).not.toThrow();
    });
  });

  describe('applyMessageLabels', () => {
    afterEach(() => {
      document.body.innerHTML = '';
    });

    test('fills each data-message element with its resolved text', async () => {
      document.body.innerHTML = '<div id="root"><h4 data-message="a.title"></h4><button data-message="a.go"></button><p id="other">keep</p></div>';
      const resolve = jest.fn(async (key) => ({ 'a.title': 'Title', 'a.go': 'Go' })[key]);

      await applyMessageLabels(document.getElementById('root'), resolve);

      expect(document.querySelector('h4').textContent).toBe('Title');
      expect(document.querySelector('button').textContent).toBe('Go');
      expect(document.getElementById('other').textContent).toBe('keep');
      expect(resolve).toHaveBeenCalledTimes(2);
    });

    test('leaves an element empty when the key resolves to nothing', async () => {
      document.body.innerHTML = '<div id="root"><span data-message="missing">stale</span></div>';

      await applyMessageLabels(document.getElementById('root'), jest.fn().mockResolvedValue(''));

      expect(document.querySelector('span').textContent).toBe('');
    });

    test('does nothing without a root or a resolver', async () => {
      document.body.innerHTML = '<span data-message="a.title">stale</span>';
      const resolve = jest.fn();

      await expect(applyMessageLabels(null, resolve)).resolves.toBeUndefined();
      await expect(applyMessageLabels(document.body, null)).resolves.toBeUndefined();

      expect(resolve).not.toHaveBeenCalled();
      expect(document.querySelector('span').textContent).toBe('stale');
    });
  });
});
