const modalManager = require('./modalManager');
const buildingEstimate = require('./buildingEstimate');
const gameHelpers = require('./gameHelpers');
const priceChart = require('./priceChart');
const { setupModalDom, createModalTestContext, createMessageResolver, createAppFileFetch } = require('./testFixtures');

describe('economyModal (M1.10, D-146)', () => {
  const home = { id: 3, name: 'Vivant', className: 'Farm World', systemName: 'Alpha', distanceTicks: 33, isOwn: true, askingPrice: null };
  const terra = { id: 1, name: 'Terra', className: 'Earth-Like', systemName: 'Sol', distanceTicks: 0, isOwn: false, askingPrice: 46500 };
  const wheat = { goodName: 'wheat', label: 'Wheat', buyPrice: 4, sellPrice: 3, stock: 1200, idealStock: 400, peopleUse: 0, factoryUse: 24, full: true };
  const bread = { ...wheat, goodName: 'bread', label: 'Bread', buyPrice: 30, sellPrice: 24, stock: 50, idealStock: 580, peopleUse: 58, factoryUse: 0, full: false };
  const rising = { price: 8.3, usual: 8, changePercent: 4, trend: 'rising', history: [8, 8.1, 8.3] };
  const falling = { price: 42.3, usual: 46, changePercent: -8, trend: 'falling', history: [46, 44.8, 42.3] };
  const text = (id) => document.getElementById(id).textContent;
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));
  const rowsOf = (id) => [...document.querySelectorAll(`#${id} tr`)].map(row => [...row.cells].map(cell => cell.textContent));
  let mockApi;
  let messages;
  let answers;

  /**
   * Pick an option and let the window follow it.
   * @param {string} id - The picker's id.
   * @param {string} value - Option value.
   * @returns {Promise<void>}
   */
  async function pick(id, value) {
    const select = document.getElementById(id);
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await flush();
    await flush();
  }

  beforeEach(() => {
    setupModalDom();
    let mockContext;
    ({ mockApi, mockContext } = createModalTestContext());
    messages = createMessageResolver();
    mockContext.resolveMessageText.mockImplementation(messages.resolve);
    window.gameHelpers = gameHelpers;
    window.buildingEstimate = buildingEstimate;
    window.priceChart = priceChart;
    jest.spyOn(priceChart, 'render').mockReturnValue(true);
    global.fetch = createAppFileFetch();
    const buildings = [
      { type: 'Farm', label: 'Farm', products: [{ goodName: 'wheat', label: 'Wheat' }] },
      { type: 'Retail Center', label: 'Retail Center', products: [] }
    ];
    answers = {
      'get-economy-overview': () => ({ success: true, worlds: [terra, home], goods: [{ goodName: 'bread', label: 'Bread' }, { goodName: 'wheat', label: 'Wheat' }] }),
      'get-world-economy': ({ worldId }) => ({ success: true, world: worldId === 3 ? home : terra, goods: [{ ...bread, galaxy: falling }, { ...wheat, galaxy: rising }], buildings: worldId === 3 ? buildings : [] }),
      'get-good-economy': ({ goodName }) => ({ success: true, goodName, galaxy: goodName === 'bread' ? falling : rising, worlds: [{ ...home, good: bread }, { ...terra, distanceTicks: null, good: wheat }] }),
      'get-building-estimate': () => ({ success: true, perDay: 40 })
    };
    mockApi.invoke.mockImplementation(async (channel, request) => answers[channel](request));
    modalManager.init(mockContext);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    document.body.innerHTML = '';
    delete window.gameHelpers;
    delete window.buildingEstimate;
    delete window.priceChart;
  });

  test('says what a world costs when it is for sale (M3.1)', async () => {
    await modalManager.openEconomyModal();
    const price = document.getElementById('economy-world-price');
    expect(price.textContent).toBe('For sale at 46,500 cr. Your ship has to be there to buy it.');
    await pick('economy-world-select', '3');
    expect(price.classList.contains('hidden')).toBe(true);
    expect(messages.missingKeys).toEqual([]);
  });

  test('opens on the nearest world with its market, and lists every world and good to pick', async () => {
    await modalManager.openEconomyModal();
    expect([...document.getElementById('economy-world-select').options].map(({ value, textContent }) => [value, textContent]))
      .toEqual([['1', 'Terra, Sol (in this system)'], ['3', 'Vivant, Alpha (yours, 33 ticks away)']]);
    expect(mockApi.invoke).toHaveBeenCalledWith('get-world-economy', { worldId: 1 });
    expect(text('economy-world-details')).toBe('Earth-Like in Sol.');
    expect(rowsOf('economy-world-goods')).toEqual([
      ['Bread', '30', '24', '50 of 580', '58', '0', '42.3 (-8%, falling)'],
      ['Wheat', '4', '3', '1,200 of 400 (full)', '0', '24', '8.3 (+4%, rising)']
    ]);
    expect(document.getElementById('economy-estimate-section').classList.contains('hidden')).toBe(true);
    expect(messages.missingKeys).toEqual([]);
  });

  test('another world redraws the table and offers what could earn there', async () => {
    await modalManager.openEconomyModal();
    await pick('economy-world-select', '3');
    expect(rowsOf('economy-world-goods')).toHaveLength(2);
    expect([...document.getElementById('economy-building-select').options].map(option => option.textContent))
      .toEqual(['Pick a building', 'Farm: Wheat', 'Retail Center']);

    await pick('economy-building-select', JSON.stringify({ buildingType: 'Farm', product: 'wheat' }));
    expect(mockApi.invoke).toHaveBeenLastCalledWith('get-building-estimate', { worldId: 3, buildingType: 'Farm', product: 'wheat' });
    expect(text('economy-estimate')).toContain('add about 40 cr a day');

    await pick('economy-building-select', '');
    expect(document.getElementById('economy-estimate').classList.contains('hidden')).toBe(true);
    expect(messages.missingKeys).toEqual([]);
  });

  test('By Good compares one good across worlds', async () => {
    await modalManager.openEconomyModal();
    document.querySelector('[data-tab="good"]').click();
    expect(document.getElementById('economy-tab-good').classList.contains('hidden')).toBe(false);
    expect(document.getElementById('economy-tab-world').classList.contains('hidden')).toBe(true);
    await pick('economy-good-select', 'wheat');
    expect(mockApi.invoke).toHaveBeenLastCalledWith('get-good-economy', { goodName: 'wheat' });
    expect(rowsOf('economy-good-worlds').map(([name]) => name))
      .toEqual(['Vivant, Alpha (yours, 33 ticks away)', 'Terra, Sol (no route)']);
  });

  test('By Good says and charts what the good is worth across the galaxy (M2.5, D-154)', async () => {
    await modalManager.openEconomyModal();
    expect(text('economy-galaxy-price')).toBe('Galaxy price 42.3 cr, 8% below its usual 46 cr, falling.');
    const [container, chart] = priceChart.render.mock.lastCall;
    expect(container.id).toBe('economy-price-chart');
    expect(chart).toEqual(expect.objectContaining({ prices: falling.history, usual: 46,
      labels: { summary: text('economy-galaxy-price'), usual: 'Usual price 46', start: '2 days ago', end: 'Today' } }));
    expect(await Promise.all([0, 1, 2].map(daysAgo => chart.describeDay(daysAgo, 42.35))))
      .toEqual(['42.35 cr today', '42.35 cr yesterday', '42.35 cr, 2 days ago']);
    expect(rowsOf('economy-good-worlds')[0]).toHaveLength(6); // One galaxy price, so no column of it here

    answers['get-good-economy'] = ({ goodName }) => ({ success: true, goodName, galaxy: { ...rising, history: [8, 8.3] }, worlds: [] });
    await pick('economy-good-select', 'wheat');
    expect(priceChart.render.mock.lastCall[1].labels.start).toBe('Yesterday');
    expect(text('economy-galaxy-price')).toBe('Galaxy price 8.3 cr, 4% above its usual 8 cr, rising.');

    // A good nobody has moved says so without a change or a trend
    const still = { price: 8, usual: 8, changePercent: 0, trend: 'steady', history: [8, 8] };
    answers['get-good-economy'] = ({ goodName }) => ({ success: true, goodName, galaxy: still, worlds: [] });
    await pick('economy-good-select', 'bread');
    expect(text('economy-galaxy-price')).toBe('Galaxy price 8 cr, its usual price.');
    answers['get-world-economy'] = () => ({ success: true, world: home, goods: [{ ...wheat, galaxy: still }], buildings: [] });
    await pick('economy-world-select', '3');
    expect(rowsOf('economy-world-goods')[0].at(-1)).toBe('8');
    expect(messages.missingKeys).toEqual([]);
  });

  test('a refusal or a failure is shown in the window, and cleared by the next answer', async () => {
    await modalManager.openEconomyModal();
    const message = document.getElementById('economy-message');
    expect(message.classList.contains('hidden')).toBe(true);

    const working = answers['get-world-economy'];
    answers['get-world-economy'] = () => { throw new Error('ipc down'); };
    await pick('economy-world-select', '3');
    expect(message.textContent).toBe('Those figures are not available.');
    expect(message.classList.contains('hidden')).toBe(false);

    answers['get-world-economy'] = working;
    await pick('economy-world-select', '1');
    expect(message.classList.contains('hidden')).toBe(true);

    answers['get-economy-overview'] = () => ({ success: false, reason: 'No active game' });
    await modalManager.openEconomyModal();
    expect(text('economy-message')).toBe('No active game');
  });
});
