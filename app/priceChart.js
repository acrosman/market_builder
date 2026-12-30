(function () {
  const WIDTH = 640;
  const HEIGHT = 180;
  const MARGIN = { top: 12, right: 16, bottom: 24, left: 52 };

  /** The price axis always covers at least this share of the usual price either side of it, so a tiny move looks tiny. */
  const MIN_SPREAD = 0.1;

  /**
   * Draw a good's galaxy price over the last days (M2.5, D-154): one line, against a dashed line at its usual price, with
   * a readout for the day under the pointer. The figures around the chart say the same in words.
   * @param {HTMLElement} container - Emptied first.
   * @param {Object} chart - What to draw.
   * @param {number[]} chart.prices - Credits, oldest first, the last one today's.
   * @param {number} chart.usual - The good's usual price.
   * @param {{summary: string, usual: string, start: string, end: string}} chart.labels - Localized: the description for
   *   screen readers, the dashed line's label, and the ends of the day axis.
   * @param {Function} chart.describeDay - `(daysAgo, price) => Promise<string>`: the readout's localized text.
   * @returns {boolean} False when there are too few days to draw.
   * @example
   * window.priceChart.render(element, { prices: [46, 44.8, 43.9], usual: 46, labels, describeDay });
   */
  function render(container, { prices, usual, labels, describeDay }) {
    container.replaceChildren();
    if (prices.length < 2) return false;

    const spread = Math.max(usual * MIN_SPREAD, ...prices.map(price => Math.abs(price - usual)));
    const x = d3.scaleLinear([0, prices.length - 1], [MARGIN.left, WIDTH - MARGIN.right]);
    const y = d3.scaleLinear([usual - spread, usual + spread], [HEIGHT - MARGIN.bottom, MARGIN.top]).nice(4);
    const root = d3.select(container);
    const svg = root.append('svg').attr('viewBox', `0 0 ${WIDTH} ${HEIGHT}`).attr('role', 'img').attr('aria-label', labels.summary);

    for (const tick of y.ticks(4)) {
      svg.append('line').attr('class', 'price-chart-grid')
        .attr('x1', MARGIN.left).attr('x2', WIDTH - MARGIN.right).attr('y1', y(tick)).attr('y2', y(tick));
      svg.append('text').attr('class', 'price-chart-label').attr('text-anchor', 'end').attr('dy', '0.32em')
        .attr('x', MARGIN.left - 8).attr('y', y(tick)).text(y.tickFormat(4)(tick));
    }
    svg.append('line').attr('class', 'price-chart-usual')
      .attr('x1', MARGIN.left).attr('x2', WIDTH - MARGIN.right).attr('y1', y(usual)).attr('y2', y(usual));
    // On the side of the dashed line the price isn't on, so the two never cross.
    svg.append('text').attr('class', 'price-chart-label').attr('x', MARGIN.left + 6)
      .attr('y', y(usual) + (d3.mean(prices) > usual ? 14 : -6)).text(labels.usual);
    svg.append('text').attr('class', 'price-chart-label').attr('x', MARGIN.left).attr('y', HEIGHT - 6).text(labels.start);
    svg.append('text').attr('class', 'price-chart-label').attr('text-anchor', 'end')
      .attr('x', WIDTH - MARGIN.right).attr('y', HEIGHT - 6).text(labels.end);
    svg.append('path').attr('class', 'price-chart-line').attr('d', d3.line((price, day) => x(day), price => y(price))(prices));

    const pointer = svg.append('g').attr('class', 'hidden');
    const crosshair = pointer.append('line').attr('class', 'price-chart-crosshair').attr('y1', MARGIN.top).attr('y2', HEIGHT - MARGIN.bottom);
    const dot = pointer.append('circle').attr('class', 'price-chart-dot').attr('r', 4);
    const readout = root.append('p').attr('class', 'price-chart-readout').attr('aria-hidden', 'true');
    let shownDay = null;

    svg.on('pointermove', async (event) => {
      const day = Math.min(prices.length - 1, Math.max(0, Math.round(x.invert(d3.pointer(event, svg.node())[0]))));
      if (day === shownDay) return;
      shownDay = day;
      crosshair.attr('x1', x(day)).attr('x2', x(day));
      dot.attr('cx', x(day)).attr('cy', y(prices[day]));
      pointer.classed('hidden', false);
      const text = await describeDay(prices.length - 1 - day, prices[day]);
      if (shownDay === day) readout.text(text);
    });
    svg.on('pointerleave', () => {
      shownDay = null;
      pointer.classed('hidden', true);
      readout.text('');
    });
    return true;
  }

  const api = { render };

  if (typeof window !== 'undefined') {
    window.priceChart = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
