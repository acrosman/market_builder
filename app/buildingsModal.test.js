const modalManager = require('./modalManager');
const buildingsModal = require('./buildingsModal');
const gameHelpers = require('./gameHelpers');
const {
  setupModalDom,
  createModalTestContext,
  createMessageResolver,
  createAppFileFetch
} = require('./testFixtures');

describe('buildingsModal', () => {
  let mockApi;
  let mockContext;
  let messages;

  /**
   * Let click handlers' awaited IPC calls settle.
   * @returns {Promise<void>}
   */
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));

  beforeEach(() => {
    setupModalDom();
    ({ mockApi, mockContext } = createModalTestContext());
    messages = createMessageResolver();
    mockContext.resolveMessageText.mockImplementation(messages.resolve);
    window.gameHelpers = gameHelpers;
    global.fetch = createAppFileFetch();

    modalManager.init(mockContext);
  });

  afterEach(() => {
    jest.clearAllMocks();
    document.body.innerHTML = '';
    delete window.gameHelpers;
  });

  describe('openBuildingsModal', () => {
    const mine = {
      type: 'Mine',
      label: 'Mine',
      image: 'images/buildings/mine.jpg',
      buildCost: { credits: 500, goods: { refinedMetal: 10 } },
      goodsCost: [{ goodName: 'refinedMetal', label: 'Refined Metal', quantity: 10 }],
      goodsTotal: 920,
      data: { mining: 5 },
      products: [],
      count: 0,
      maxPerWorld: 1,
      canBuild: true,
      refusal: null,
      instances: []
    };
    const farmProducts = [
      { goodName: 'wheat', label: 'Wheat' },
      { goodName: 'water', label: 'Water' },
      { goodName: 'cotton', label: 'Cotton' }
    ];
    const farm = {
      type: 'Farm',
      label: 'Farm',
      image: 'images/buildings/farm.jpg',
      buildCost: { credits: 500 },
      goodsCost: [],
      goodsTotal: 0,
      data: { farming: 10 },
      products: farmProducts,
      count: 2,
      maxPerWorld: 4,
      canBuild: true,
      refusal: null,
      instances: [
        { id: 1, number: 1, product: 'water', built: true, ticksRemaining: 0 },
        { id: 5, number: 2, product: 'cotton', built: false, ticksRemaining: 7 }
      ]
    };
    const world = { id: 2, name: 'Farm World', slots: { used: 3, limit: 36 }, delayTicks: 0, arrival: null, orders: [] };

    /**
     * Open the build menu with the main process answering get-build-menu with these options.
     * @param {Object[]} options - Build options.
     * @param {Object} [overrides={}] - World fields to replace.
     * @returns {Promise<void>}
     */
    async function openMenu(options, overrides = {}) {
      mockApi.invoke.mockResolvedValueOnce({ success: true, world: { ...world, ...overrides }, options });
      await buildingsModal.openBuildingsModal({ id: 2 });
    }

    /**
     * Click the first Build button and return what the confirmation asked a quote for.
     * @returns {Object} The request.
     */
    function clickBuild() {
      mockApi.invoke.mockClear();
      document.querySelector('#buildings-list .building-build-btn').click();
      expect(mockApi.invoke).toHaveBeenCalledTimes(1);
      const [channel, request] = mockApi.invoke.mock.calls[0];
      expect(channel).toBe('get-build-quote');
      return request;
    }

    beforeEach(() => {
      mockApi.getGameSettings.mockResolvedValue({ data_directory: 'data/default/en-us' });
    });

    test('renders building rows, counts and slots with localized text', async () => {
      await openMenu([mine, farm]);

      const rows = document.querySelectorAll('#buildings-list .building-item');
      expect(rows).toHaveLength(2);
      expect(document.getElementById('modal-title').textContent).toBe('Buildings');
      expect(document.getElementById('buildings-heading').textContent).toBe('Buildings at Farm World');
      expect(document.getElementById('buildings-slots').textContent).toBe('Buildings here: 3 of 36');
      expect(rows[0].querySelector('.building-cost').textContent).toBe('500 cr, 10 Refined Metal (about 920 cr here)');
      expect(rows[0].querySelector('.building-benefits').textContent).toBe('Mining +5');
      expect(rows[0].querySelector('.building-count').textContent).toBe('0 of 1 here');
      expect(rows[0].querySelector('.building-image').getAttribute('src')).toBe('../data/default/en-us/images/buildings/mine.jpg');
      expect(rows[0].querySelector('.building-image').alt).toBe('Mine image');
      expect(rows[0].querySelector('.building-build-btn').classList.contains('hidden')).toBe(false);
      expect(rows[0].querySelector('.building-build-btn').textContent).toBe('Build');
      expect(rows[1].querySelector('.building-count').textContent).toBe('2 of 4 here');
      expect(rows[1].querySelector('.building-build-btn').classList.contains('hidden')).toBe(false);
      expect(messages.missingKeys).toEqual([]);
    });

    test('shows the building label, not its id', async () => {
      await openMenu([{ ...mine, type: 'deepMine', label: 'Deep Mine' }]);

      expect(document.querySelector('.building-name').textContent).toBe('Deep Mine');
      expect(document.querySelector('.building-image').alt).toBe('Deep Mine image');
    });

    test('lists each building of a type with its number, crop, or time left (D-72)', async () => {
      await openMenu([farm]);

      const instances = [...document.querySelectorAll('#buildings-list .building-instance')];
      expect(instances.map(row => row.querySelector('.building-instance-name').textContent)).toEqual(['Farm 1', 'Farm 2']);
      expect(instances.map(row => row.dataset.buildingId)).toEqual(['1', '5']);

      const [built, queued] = instances;
      expect(built.querySelector('.building-instance-select').value).toBe('water');
      expect(built.querySelector('.building-instance-select').disabled).toBe(false);
      expect(built.querySelector('.building-instance-switch').classList.contains('hidden')).toBe(false);
      expect(built.querySelector('.building-instance-switch').textContent).toBe('Switch');
      expect(built.querySelector('.building-instance-status').classList.contains('hidden')).toBe(true);

      expect(queued.querySelector('.building-instance-status').textContent).toBe('Under construction, 7 ticks left');
      expect(queued.querySelector('.building-instance-select').value).toBe('cotton');
      expect(queued.querySelector('.building-instance-select').disabled).toBe(true);
      expect(queued.querySelector('.building-instance-switch').classList.contains('hidden')).toBe(true);
      expect(messages.missingKeys).toEqual([]);
    });

    test('a building\'s Switch sends its own id through set-building-product', async () => {
      await openMenu([farm]);
      mockApi.invoke.mockResolvedValue({ success: true, message: 'Farm at Farm World will make Cotton from tomorrow.' });

      const built = document.querySelector('#buildings-list .building-instance');
      built.querySelector('.building-instance-select').value = 'cotton';
      built.querySelector('.building-instance-switch').click();
      await new Promise(process.nextTick);

      expect(mockApi.invoke).toHaveBeenCalledWith('set-building-product', { worldId: 2, buildingId: 1, product: 'cotton' });
      expect(mockContext.addMessage).toHaveBeenCalledWith('Farm at Farm World will make Cotton from tomorrow.');
      expect(document.getElementById('game-modal').classList.contains('visible')).toBe(false);
    });

    test('a full type shows why and no Build button or new-crop picker', async () => {
      const fullFarm = { ...farm, count: 4, canBuild: false, refusal: 'This world already has as many Farm buildings as it can hold (4).' };
      await openMenu([fullFarm]);

      const refusal = document.querySelector('#buildings-list .building-refusal');
      expect(refusal.classList.contains('hidden')).toBe(false);
      expect(refusal.textContent).toBe('This world already has as many Farm buildings as it can hold (4).');
      expect(document.querySelector('#buildings-list .building-build-btn').classList.contains('hidden')).toBe(true);
      expect(document.querySelector('#buildings-list .building-product').classList.contains('hidden')).toBe(true);
    });

    test('Build asks for the cost to be confirmed before anything is bought (#70)', async () => {
      await openMenu([mine]);
      expect(clickBuild()).toEqual({ worldId: 2, buildingType: 'Mine', product: undefined });
    });

    test('shows travel time and incoming orders for a world elsewhere (M1.8)', async () => {
      await openMenu([farm], { delayTicks: 17, arrival: { dayOfWeek: 2, week: 1 }, orders: [{ id: 1, text: 'Build Farm.' }] });
      expect(mockApi.invoke).toHaveBeenCalledWith('get-build-menu', { worldId: 2 });
      expect(document.querySelector('.world-travel').textContent).toBe('Orders from here take 17 ticks and arrive Day 2, Week 1.');
      expect(document.querySelector('.world-orders-list').textContent).toBe('Build Farm.');
      expect(document.querySelector('.world-orders h4').textContent).toBe('Orders on their way');
    });

    test('says why when the menu can\'t be loaded', async () => {
      mockApi.invoke.mockResolvedValueOnce({ success: false, reason: 'You do not control this stellar object' });
      await buildingsModal.openBuildingsModal({ id: 2 });
      expect(document.getElementById('buildings-list').textContent).toBe('You do not control this stellar object');

      mockApi.invoke.mockRejectedValueOnce(new Error('ipc down'));
      await buildingsModal.openBuildingsModal({ id: 2 });
      expect(document.getElementById('buildings-list').textContent).toBe('Unable to load that right now.');
    });

    describe('product picker for a new building (D-50)', () => {
      const productMine = { ...mine, products: [{ goodName: 'metalOre', label: 'Metal Ore' }] };

      test('building a Farm sends the chosen crop', async () => {
        await openMenu([farm]);

        const select = document.querySelector('#buildings-list .building-product-select');
        expect(document.querySelector('#buildings-list .building-product').classList.contains('hidden')).toBe(false);
        expect([...select.options].map(option => option.textContent)).toEqual(['Wheat', 'Water', 'Cotton']);
        expect(select.value).toBe('wheat');
        expect(select.disabled).toBe(false);

        select.value = 'cotton';
        expect(clickBuild()).toEqual({ worldId: 2, buildingType: 'Farm', product: 'cotton' });
      });

      test('a one-product building shows what it makes, fixed', async () => {
        await openMenu([productMine]);
        const select = document.querySelector('#buildings-list .building-product-select');

        expect(select.value).toBe('metalOre');
        expect(select.disabled).toBe(true);
      });

      const recipeOf = (goodName, label, inputs, outputs, perDay) => ({
        goodName,
        label,
        recipe: { inputs, outputs, runsPerDay: 30, perDay }
      });
      const factory = {
        ...mine,
        type: 'Factory',
        label: 'Factory',
        products: [
          recipeOf('flour', 'Mill wheat into flour', [{ goodName: 'wheat', label: 'Wheat', quantity: 4 }],
            [{ goodName: 'flour', label: 'Flour', quantity: 4 }], 1150),
          recipeOf('lumber', 'Saw wood into lumber', [{ goodName: 'wood', label: 'Wood', quantity: 4 }],
            [{ goodName: 'lumber', label: 'Lumber', quantity: 4 }], -40)
        ],
        count: 2,
        maxPerWorld: 8,
        instances: [
          { id: 2, number: 1, product: 'lumber', built: true, ticksRemaining: 0 },
          { id: 3, number: 2, product: null, built: true, ticksRemaining: 0 }
        ]
      };

      test('a Factory picks a recipe and shows what it uses, makes and earns here (M2.3)', async () => {
        await openMenu([factory]);
        const item = document.querySelector('#buildings-list .building-item');
        const select = item.querySelector('.building-product-select');
        const details = item.querySelector('.building-recipe-details');

        expect(item.querySelector('.building-product span').textContent).toBe('Recipe for a new one:');
        expect([...select.options].map(option => option.textContent))
          .toEqual(['Mill wheat into flour', 'Saw wood into lumber']);
        expect(details.classList.contains('hidden')).toBe(false);
        expect(details.textContent).toContain('Uses 4 Wheat; makes 4 Flour. 30 runs a day here, about 1,150 cr a day');

        select.value = 'lumber';
        select.dispatchEvent(new Event('change'));
        await flush();
        expect(details.textContent).toContain('Uses 4 Wood; makes 4 Lumber');

        expect(clickBuild()).toEqual({ worldId: 2, buildingType: 'Factory', product: 'lumber' });
        expect(messages.missingKeys).toEqual([]);
      });

      test('each Factory row shows its recipe, or says it has none yet (M2.3)', async () => {
        await openMenu([factory]);
        const rows = document.querySelectorAll('#buildings-list .building-instance');

        expect(rows[0].querySelector('.building-instance-product span').textContent).toBe('Recipe:');
        expect(rows[0].querySelector('.building-instance-select').value).toBe('lumber');
        expect(rows[0].querySelector('.building-instance-recipe').textContent).toContain('Uses 4 Wood');
        expect(rows[1].querySelector('.building-instance-status').textContent).toBe('No recipe yet: pick one and Switch.');
        expect(rows[1].querySelector('.building-instance-switch').classList.contains('hidden')).toBe(false);
      });

      test('a Factory row shows its experience, its own runs, and what a switch costs (M2.6)', async () => {
        const experienced = { ...factory.instances[0],
          experience: { days: 63, stage: 2, stages: 5, bonusPercent: 10, nextStageAt: 120 },
          outlook: {
            lumber: { runsPerDay: 6.6, perDay: 210, stage: 2, bonusPercent: 10 },
            flour: { runsPerDay: 6, perDay: 200, stage: 0, bonusPercent: 0 }
          } };
        await openMenu([{ ...factory, instances: [experienced] }]);
        const row = document.querySelector('#buildings-list .building-instance');
        const text = row.querySelector('.building-instance-experience');

        expect(text.textContent).toBe('Experience: stage 2 of 5, +10% runs (63 days run; next stage at 120).');
        expect(row.querySelector('.building-instance-recipe').textContent).toContain('6.6 runs a day here, about 210 cr');

        const select = row.querySelector('.building-instance-select');
        select.value = 'flour';
        select.dispatchEvent(new Event('change'));
        await flush();
        expect(text.textContent).toContain('Switching drops experience from stage 2 to stage 0 (+0% runs).');
        expect(messages.missingKeys).toEqual([]);
      });

      test('a Factory at the last stage names no next one (M2.6)', async () => {
        const top = { ...factory.instances[0],
          experience: { days: 800, stage: 5, stages: 5, bonusPercent: 25, nextStageAt: null }, outlook: {} };
        await openMenu([{ ...factory, instances: [top] }]);
        expect(document.querySelector('.building-instance-experience').textContent)
          .toBe('Experience: stage 5 of 5, +25% runs (800 days run).');
      });

      test('a building that makes nothing has no picker', async () => {
        await openMenu([mine]);
        expect(document.querySelector('#buildings-list .building-product').classList.contains('hidden')).toBe(true);
      });
    });

    test('a switch redraws the location, which may show the building; a refused one does not', async () => {
      mockContext.updateLocationDisplay.mockClear();
      mockApi.invoke.mockResolvedValueOnce({ success: false, reason: 'No.' });
      await buildingsModal.switchBuildingProduct(2, 1, 'gold');
      expect(mockContext.updateLocationDisplay).not.toHaveBeenCalled();

      mockApi.invoke.mockResolvedValueOnce({ success: true, message: 'Done.' });
      await buildingsModal.switchBuildingProduct(2, 1, 'cotton');
      expect(mockContext.updateLocationDisplay).toHaveBeenCalledTimes(1);

      mockApi.invoke.mockResolvedValueOnce({ success: true, message: 'Done.' });
      mockContext.updateLocationDisplay.mockRejectedValueOnce(new Error('no display'));
      await buildingsModal.switchBuildingProduct(2, 1, 'cotton');
      expect(mockContext.addMessage).toHaveBeenLastCalledWith('Done.');
    });

    test('a refused or failed switch is reported in the console', async () => {
      mockApi.invoke.mockResolvedValueOnce({ success: false, reason: 'Farm can\'t make that.' });
      await buildingsModal.switchBuildingProduct(2, 1, 'gold');
      expect(mockContext.addMessage).toHaveBeenLastCalledWith('Farm can\'t make that.');

      mockApi.invoke.mockRejectedValueOnce(new Error('ipc down'));
      await buildingsModal.switchBuildingProduct(2, 1, 'cotton');
      expect(mockContext.addMessage).toHaveBeenLastCalledWith('Unable to change what it makes right now.');
    });

    test('shows a message when nothing can be built', async () => {
      await openMenu([]);

      expect(document.getElementById('buildings-list').textContent).toBe('No buildings available at this location.');
      expect(mockApi.getGameSettings).not.toHaveBeenCalled();
    });

    test('hides the image when a building has none, and survives a settings error', async () => {
      mockApi.getGameSettings.mockRejectedValue(new Error('settings unavailable'));

      await openMenu([{ ...mine, image: '' }]);

      expect(document.querySelector('.building-image').classList.contains('hidden')).toBe(true);
      expect(window.logger.error).toHaveBeenCalled();
      expect(document.querySelectorAll('.building-item')).toHaveLength(1);
    });
  });

  describe('formatBuildingCost', () => {
    test('formats credits only', async () => {
      expect(await buildingsModal.formatBuildingCost({ buildCost: { credits: 2000 }, goodsCost: [] }, messages.resolve)).toBe('2,000 cr');
    });

    test('formats credits and labelled goods with their local cost', async () => {
      const text = await buildingsModal.formatBuildingCost({
        buildCost: { credits: 500 },
        goodsCost: [{ goodName: 'refinedMetal', label: 'Refined Metal', quantity: 5 }, { goodName: 'lumber', label: 'Lumber', quantity: 5 }],
        goodsTotal: 1650
      }, messages.resolve);
      expect(text).toBe('500 cr, 5 Refined Metal, 5 Lumber (about 1,650 cr here)');
    });

    test('says how much of the goods cost is imported from the galaxy', async () => {
      const text = await buildingsModal.formatBuildingCost({
        buildCost: { credits: 500 },
        goodsCost: [{ goodName: 'lumber', label: 'Lumber', quantity: 5 }],
        goodsTotal: 1250,
        goodsImportTotal: 225
      }, messages.resolve);
      expect(text).toBe('500 cr, 5 Lumber (about 1,250 cr, 225 cr of it imported)');
    });

    test('says when the goods cannot be priced', async () => {
      const text = await buildingsModal.formatBuildingCost({
        buildCost: { credits: 500 },
        goodsCost: [{ goodName: 'lumber', label: 'Lumber', quantity: 5 }],
        goodsTotal: null
      }, messages.resolve);
      expect(text).toBe('500 cr, 5 Lumber (price unknown)');
    });

    test('treats a missing cost as zero credits', async () => {
      expect(await buildingsModal.formatBuildingCost(undefined, messages.resolve)).toBe('0 cr');
    });
  });

  describe('formatBuildingBenefits', () => {
    test('lists every non-zero effect in display order', async () => {
      const text = await buildingsModal.formatBuildingBenefits(
        { mining: 5, storage: 1000, bankSavings: 2, cannonBurstOutput: [10, 40], farming: 0 },
        messages.resolve
      );
      expect(text).toBe('Storage +1000 • Cannon Output +40 • Savings Rate +2% • Mining +5');
      expect(messages.missingKeys).toEqual([]);
    });

    test('a Retail Center shows its share of demand (M2.4, D-115)', async () => {
      expect(await buildingsModal.formatBuildingBenefits({ storage: 50, retail: 40 }, messages.resolve))
        .toBe('Storage +50 • Sells up to 40% of each good people buy here');
    });

    test('says so when a building has no effects', async () => {
      expect(await buildingsModal.formatBuildingBenefits({}, messages.resolve)).toBe('No direct production bonuses');
    });
  });

  describe('getBuildingImageSrc', () => {
    test('prefixes the data directory', () => {
      expect(buildingsModal.getBuildingImageSrc('images/a.jpg', 'data/x')).toBe('../data/x/images/a.jpg');
    });

    test('returns empty string without an image', () => {
      expect(buildingsModal.getBuildingImageSrc('', 'data/x')).toBe('');
    });
  });
});
