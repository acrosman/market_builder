/**
 * Plain-text report of a harness run, for the terminal and `tuning-log.md`. Developer output: it is not
 * game text, so it isn't localized.
 */

/**
 * Format whole or decimal numbers with thousands separators; null shows as a dash.
 * @param {number|null} value - Number.
 * @returns {string} Text.
 * @example
 * formatNumber(1234567); // '1,234,567'
 */
function formatNumber(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-';
  return value.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

/**
 * Format a `{ start, end, min, max }` range.
 * @param {Object|null} range - Range from the tracker.
 * @returns {string} `start → end (min..max)`.
 * @example
 * formatRange({ start: 5, end: 3, min: 3, max: 5 }); // '5 → 3 (3..5)'
 */
function formatRange(range) {
  if (!range) return '-';
  return `${formatNumber(range.start)} → ${formatNumber(range.end)} (${formatNumber(range.min)}..${formatNumber(range.max)})`;
}

/**
 * Lay rows out in columns, padded to the widest cell.
 * @param {string[]} header - Column names.
 * @param {Array<Array<string|number|null>>} rows - Cells.
 * @returns {string[]} Lines.
 * @example
 * table(['a', 'b'], [[1, 2]]); // ['a  b', '1  2']
 */
function table(header, rows) {
  const cells = [header, ...rows.map((row) => row.map((cell) => (typeof cell === 'string' ? cell : formatNumber(cell))))];
  const widths = header.map((_, column) => Math.max(...cells.map((row) => row[column].length)));
  return cells.map((row) => row.map((cell, column) => cell.padEnd(widths[column])).join('  ').trimEnd());
}

/**
 * Describe the run's options in one line.
 * @param {Object} options - The options `runSimulation()` used.
 * @returns {string} Line.
 * @example
 * describeOptions({ days: 180, seed: 1, galaxy: 'small', overrides: {}, builds: [] });
 */
function describeOptions(options) {
  const galaxy = typeof options.galaxy === 'string' ? options.galaxy : JSON.stringify(options.galaxy);
  const builds = options.builds.map((build) => `${build.type}${build.product ? `:${build.product}` : ''}${
    build.world ? `@${build.world}` : ''}`);
  const worlds = options.worlds || [];
  const overrides = Object.entries(options.overrides).map(([key, value]) => `${key}=${value}`);
  const holds = (options.holds || []).map((hold) => `${hold.good}${hold.world ? `@${hold.world}` : ''}`);
  return [
    `days ${options.days}`,
    `seed ${options.seed}`,
    `galaxy ${galaxy}`,
    `extra worlds ${worlds.length > 0 ? worlds.join(', ') : 'none'}`,
    `builds ${builds.length > 0 ? builds.join(', ') : 'none'}`,
    `holds ${holds.length > 0 ? holds.join(', ') : 'none'}`,
    `overrides ${overrides.length > 0 ? overrides.join(', ') : 'none'}`
  ].join(' | ');
}

/**
 * The whole report.
 * @param {Object} result - From `runSimulation()`.
 * @returns {string} Report text, ending in a newline.
 * @example
 * process.stdout.write(formatReport(runSimulation({ days: 30 })));
 */
function formatReport(result) {
  const { summary } = result;
  const lines = [`Harness run: ${describeOptions(result.options)}`];
  lines.push(result.ok
    ? `Checks: all passed for ${summary.days} days (conservation, balances, stock, company stock, P&L)`
    : `Checks: ${result.failureCount} FAILED`);
  for (const failure of result.failures) {
    lines.push(`  day ${failure.day} ${failure.check}: ${failure.detail}`);
  }

  lines.push('', 'Buildings (net = revenue - upkeep; payback = cost / daily net)');
  lines.push(...table(
    ['world', 'id', 'type', 'copy', 'makes', 'cost', 'revenue', 'upkeep', 'net', 'sold', 'full', 'net/day',
      'late/day', 'payback'],
    summary.buildings.map((row) => [row.worldName, row.buildingId, row.type, row.copy, row.products.join('/') || '-',
      row.cost === null ? null : `${formatNumber(row.cost)}${row.granted ? '*' : ''}`, row.revenue, row.upkeep,
      row.net, row.sellThrough, row.fullDays === null ? '-' : `${row.fullDays}d`, row.dailyNet, row.lateDailyNet,
      row.paybackDays === null ? 'never' : `${row.paybackDays}d`])
  ).map((line) => `  ${line}`));
  lines.push('  * granted at the start; cost is what building it would have cost on day 0');
  lines.push('  full: days its market ended at the stock cap, buying no more of its product (D-79)');

  lines.push('', 'Worlds owned by companies');
  lines.push(...table(
    ['world', 'owner', 'revenue', 'upkeep', 'net', 'net/day', 'growth paid', 'wallet start → end (low..high)'],
    summary.worlds.map((row) => [row.worldName, row.owner, row.revenue, row.upkeep, row.net, row.dailyNet,
      row.growth, formatRange(row.walletRange)])
  ).map((line) => `  ${line}`));

  lines.push('', 'Prices (unit buy price)');
  lines.push(...table(
    ['good', 'home start → end (low..high)', 'galaxy mean start', 'galaxy mean end'],
    Object.entries(summary.prices).map(([goodName, row]) => [goodName, formatRange(row.home), row.galaxyStart,
      row.galaxyEnd])
  ).map((line) => `  ${line}`));

  lines.push('', 'Money by kind of holder');
  lines.push(...table(
    ['holder', 'start → end (low..high)'],
    Object.entries(summary.money).map(([group, range]) => [group, formatRange(range)])
  ).map((line) => `  ${line}`));

  const { supply } = summary;
  lines.push('', 'Money supply');
  lines.push(`  endowed ${formatNumber(supply.endowedAtStart)} → ${formatNumber(supply.endowedAtEnd)}`);
  lines.push(`  growth paid ${formatNumber(supply.growth)}, held back by caps ${formatNumber(supply.capped)}`);
  lines.push(`  recirculation paid to worlds ${formatNumber(supply.recirculationPaid)}, collected ${formatNumber(supply.recirculationCollected)}`);
  lines.push('', 'Company stock at the end (M2.2)');
  const stockRows = (result.summary.stock || []).map((row) => [row.company, row.worldName,
    `${formatNumber(row.used)} / ${formatNumber(row.capacity)}`,
    Object.entries(row.goods).map(([goodName, units]) => `${goodName} ${formatNumber(units)}`).join(', ') || '-']);
  if (stockRows.length > 0) {
    lines.push(...table(['company', 'world', 'stored', 'goods'], stockRows));
  } else {
    lines.push('  none');
  }
  return `${lines.join('\n')}\n`;
}

module.exports = {
  formatNumber,
  formatRange,
  table,
  describeOptions,
  formatReport
};
