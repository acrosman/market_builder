const path = require('path');
const priceChart = require('./priceChart');

describe('priceChart (M2.5, D-154)', () => {
  const labels = { summary: 'Bread is falling', usual: 'Usual price 46', start: '2 days ago', end: 'Today' };
  let container;

  /**
   * Draw a chart in the page.
   * @param {number[]} prices - Prices, oldest first.
   * @param {Function} [describeDay] - The readout's text.
   * @returns {boolean} What `render()` returned.
   */
  const draw = (prices, describeDay = async (daysAgo, price) => `${price} / ${daysAgo}`) =>
    priceChart.render(container, { prices, usual: 46, labels, describeDay });
  const texts = () => [...container.querySelectorAll('text')].map(element => element.textContent);
  const lineHeights = () => container.querySelector('.price-chart-line').getAttribute('d')
    .slice(1).split('L').map(point => Number(point.split(',')[1]));

  beforeAll(() => {
    // The browser build, as game.html loads it; the package's entry point is an ES module Jest can't require.
    global.d3 = require(path.join(__dirname, '..', 'node_modules', 'd3', 'dist', 'd3.js'));
  });

  afterAll(() => {
    delete global.d3;
  });

  beforeEach(() => {
    container = document.createElement('div');
    document.body.replaceChildren(container);
  });

  test('draws the prices against the usual price, described for screen readers', () => {
    expect(draw([46, 44.8, 42.3])).toBe(true);
    const svg = container.querySelector('svg');
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe('Bread is falling');
    expect(texts()).toEqual(expect.arrayContaining(['Usual price 46', '2 days ago', 'Today']));

    const heights = lineHeights();
    expect(heights).toHaveLength(3);
    expect(heights[0]).toBeCloseTo(Number(container.querySelector('.price-chart-usual').getAttribute('y1')), 1);
    expect(heights[2]).toBeGreaterThan(heights[1]); // Lower on the page is cheaper
  });

  test('a tiny move looks tiny', () => {
    draw([46, 45.9]);
    const [first, last] = lineHeights();
    expect(Math.abs(first - last)).toBeLessThan(5);
  });

  test('needs two days, and drawing again replaces what was there', () => {
    draw([46, 45]);
    draw([46, 45, 44]);
    expect(container.querySelectorAll('svg')).toHaveLength(1);
    expect(draw([46])).toBe(false);
    expect(container.children).toHaveLength(0);
  });

  test('reads out the day under the pointer, and stops when it leaves', async () => {
    draw([46, 44.8, 42.3]);
    const svg = container.querySelector('svg');
    const readout = container.querySelector('.price-chart-readout');
    const move = (clientX) => {
      svg.dispatchEvent(Object.assign(new Event('pointermove'), { clientX, clientY: 50 }));
      return new Promise(resolve => setTimeout(resolve, 0));
    };
    await move(10000);
    expect(readout.textContent).toBe('42.3 / 0');
    expect(container.querySelector('g').classList.contains('hidden')).toBe(false);
    await move(0);
    expect(readout.textContent).toBe('46 / 2');

    svg.dispatchEvent(new Event('pointerleave'));
    expect(readout.textContent).toBe('');
    expect(container.querySelector('g').classList.contains('hidden')).toBe(true);
  });
});
