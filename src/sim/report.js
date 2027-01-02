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
    ...(options.mothballs?.length > 0
      ? [`mothballed ${options.mothballs.map(({ type, day, world }) => `${type}:${day}${world ? `@${world}` : ''}`).join(', ')}`]
      : []),
    ...(options.borrow ? [`borrow ${options.borrow}`] : []),
    ...(options.debtShare ? [`debt share ${options.debtShare}`] : []),
    ...(options.othersOwe ? [`others owe ${options.othersOwe}`] : []),
    ...(options.rivals ? [`${options.rivals} rivals`] : []),
    ...(options.buy ? [`buy ${options.buy}`] : []),
    ...(options.repay ? ['repays from spare cash'] : []),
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
    ? `Checks: all passed for ${summary.days} days (conservation, balances, stock, company stock, price index, P&L)`
    : `Checks: ${result.failureCount} FAILED`);
  for (const failure of result.failures) {
    lines.push(`  day ${failure.day} ${failure.check}: ${failure.detail}`);
  }

  lines.push('', 'Buildings (net = revenue - upkeep - inputs; payback = cost / daily net)');
  lines.push(...table(
    ['world', 'id', 'type', 'copy', 'makes', 'cost', 'revenue', 'upkeep', 'inputs', 'net', 'sold', 'full',
      'net/day', 'late/day', 'exp', 'payback'],
    summary.buildings.map((row) => [row.worldName, row.buildingId, row.type, row.copy, row.products.join('/') || '-',
      row.cost === null ? null : `${formatNumber(row.cost)}${row.granted ? '*' : ''}`, row.revenue, row.upkeep,
      row.inputs ?? 0, row.net, row.sellThrough, row.fullDays === null ? '-' : `${row.fullDays}d`, row.dailyNet, row.lateDailyNet,
      typeof row.experienceDays === 'number' ? `${row.experienceDays}d` : '-',
      row.paybackDays === null ? 'never' : `${row.paybackDays}d`])
  ).map((line) => `  ${line}`));
  lines.push('  * granted at the start; cost is what building it would have cost on day 0');
  lines.push('  full: days its market ended at the stock cap, buying no more of its product (D-79)');
  lines.push('  exp: days a Factory ran its recipe, which raise its runs a day in stages (M2.6, D-123)');
  lines.push('  inputs: what a Factory paid its market for inputs (M2.3), or a Retail Center for goods it resold (M2.4);');
  lines.push('  goods its own buildings supplied cost nothing (D-61), so in a chain the supplier earns nothing on them');
  lines.push('  and a Retail Center earns the retail price on them: read the world\'s net');

  lines.push('', 'Worlds owned by companies');
  lines.push(...table(
    ['world', 'owner', 'revenue', 'upkeep', 'inputs', 'net', 'net/day', 'growth paid',
      'wallet start → end (low..high)'],
    summary.worlds.map((row) => [row.worldName, row.owner, row.revenue, row.upkeep, row.inputs ?? 0, row.net, row.dailyNet,
      row.growth, formatRange(row.walletRange)])
  ).map((line) => `  ${line}`));

  if (result.options.buy) {
    const { purchase } = summary;
    lines.push('', `World bought (M3.1): ${purchase
      ? `${purchase.worldName} on day ${purchase.day} for ${formatNumber(purchase.price)}, buildings ${formatNumber(purchase.buildCost)}, ${
        formatNumber(purchase.borrowed)} borrowed`
      : 'none, the company could never pay for it'}`);
  }

  lines.push('', 'Prices (unit buy price)');
  lines.push(...table(
    ['good', 'home start → end (low..high)', 'galaxy mean start', 'galaxy mean end'],
    Object.entries(summary.prices).map(([goodName, row]) => [goodName, formatRange(row.home), row.galaxyStart,
      row.galaxyEnd])
  ).map((line) => `  ${line}`));

  const level = (value) => value.toFixed(2);
  const indexRows = Object.entries(summary.priceIndex || {}).map(([goodName, { end, min, max }]) =>
    [goodName, level(end), `${level(min)}..${level(max)}`]);
  lines.push('', 'Galaxy price levels that moved (M2.5; 1.00 is the good\'s value)');
  lines.push(...(indexRows.length > 0 ? table(['good', 'end', 'low..high'], indexRows) : ['none']).map((line) => `  ${line}`));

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
    `${formatNumber(row.used)} / ${formatNumber(row.capacity)} t`,
    Object.entries(row.goods).map(([goodName, units]) => `${goodName} ${formatNumber(units)}`).join(', ') || '-']);
  if (stockRows.length > 0) {
    lines.push(...table(['company', 'world', 'stored', 'goods'], stockRows));
  } else {
    lines.push('  none');
  }
  const creditRows = (summary.credit || []).map((row) => [row.company, row.debt, row.limit, row.rating,
    `${(row.weeklyRate * 100).toFixed(2)}%`, row.interest]);
  if (creditRows.length > 0) {
    lines.push('', 'Credit at the end (M1.9; interest is not in the nets above)');
    lines.push(...table(['company', 'owed', 'limit', 'rating', 'weekly rate', 'interest paid'], creditRows)
      .map((line) => `  ${line}`));
  }
  if (result.options.weekly) {
    lines.push('', 'The company and the bank, week by week (M3.4)', ...formatCreditWeeks(summary.creditWeeks));
  }
  const administrationRows = (summary.administration || []).map(({ company, paid }) => [company, paid]);
  if (administrationRows.length > 0) {
    lines.push('', 'Administration paid for worlds beyond the home world (M4.1c; not in the nets above)');
    lines.push(...table(['company', 'paid'], administrationRows).map(line => `  ${line}`));
  }
  const rivalRows = (summary.rivals || []).map(row => [row.company, row.worlds, row.buildings, row.netWorth, row.cash, row.debt,
    row.administration, row.explored, row.boughtOnDays.join(', ') || '-', row.soldOnDays.join(', ') || '-']);
  if (rivalRows.length > 0) {
    lines.push('', 'Companies with rivals, at the end (M4.1)');
    lines.push(...table(['company', 'worlds', 'buildings', 'net worth', 'cash', 'debt', 'administration', 'systems known', 'bought worlds on days', 'sold on days'], rivalRows)
      .map(line => `  ${line}`));
  }

  const solvencyRows = (summary.solvency || []).map((event) => [event.day, event.companyName, event.type,
    event.worldName || '-', event.amount ?? event.credited ?? event.writtenOff ?? '-', event.surplus ?? '-', event.debt ?? '-']);
  if (solvencyRows.length > 0) {
    lines.push('', 'The bank and companies that owe too much (M3.2)');
    lines.push(...table(['day', 'company', 'event', 'world', 'credits', 'paid back', 'owed after'], solvencyRows)
      .map((line) => `  ${line}`));
  }
  return `${lines.join('\n')}\n`;
}

/**
 * A company's standing with the bank, a line for each week's end, then what the player was told (M3.4).
 * @param {Object[]} weeks - `creditWeeks` from a run's summary.
 * @returns {string[]} Lines.
 * @example
 * formatCreditWeeks(result.summary.creditWeeks).join('\n');
 */
function formatCreditWeeks(weeks) {
  const percent = (share, digits = 0) => (share === null ? 'all' : `${(share * 100).toFixed(digits)}%`);
  const rows = weeks.map(row => [row.week, row.cash, row.debt, row.limit, percent(row.owedShare), row.rating,
    percent(row.weeklyRate, 1), row.interest, percent(row.assetShare), row.worlds, row.events.join(', ') || '-']);
  const told = weeks.flatMap(({ week, messages }) => messages.map(message => `  week ${week}: ${message}`));
  return [
    ...table(['week', 'cash', 'owed', 'limit', 'of collateral', 'rating', 'rate', 'interest', 'of all assets', 'worlds', 'the bank'], rows)
      .map(line => `  ${line}`),
    '  interest: paid this week; rate: what the debt now costs a week',
    ...(told.length > 0 ? ['', '  What the player reads:', ...told] : [])
  ];
}

/**
 * The credit cases as text (M3.4): what was claimed of each and whether it held, and the weeks of the cases asked for by name.
 * @param {Object} result - From `runCredit()`.
 * @returns {string} Report text, ending in a newline.
 * @example
 * process.stdout.write(formatCredit(runCredit({}, ['idle-limit'])));
 */
function formatCredit(result) {
  const { seed, overrides } = result.options;
  const changed = Object.entries(overrides).map(([key, value]) => `${key}=${JSON.stringify(value)}`);
  const held = result.cases.filter(({ ok }) => ok).length;
  const lines = [`Credit cases: ${held} of ${result.cases.length} hold | seed ${seed} | overrides ${changed.join(', ') || 'none'}`];
  for (const each of result.cases) {
    lines.push('', `${each.ok ? 'ok    ' : 'FAILED'}  ${each.name}: ${each.about}`);
    lines.push(...each.claims.map(({ says, held: claimHeld }) => `        ${claimHeld ? 'yes' : 'NO '}  ${says}`));
    if (!each.checksOk) lines.push('        NO   the harness\'s own checks pass (conservation, balances, stock, P&L)');
    if (result.detailed) lines.push('', ...formatCreditWeeks(each.weeks));
  }
  if (!result.detailed) lines.push('', 'Add --credit-case name to see one week by week.');
  return `${lines.join('\n')}\n`;
}

/**
 * The chain matrix as text (M2.7).
 * @param {Object} result - From `runChains()`.
 * @returns {string} Report text, ending in a newline.
 * @example
 * process.stdout.write(formatChains(runChains({ days: 180 }, ['bread'])));
 */
function formatChains(result) {
  const { days, seed } = result.options;
  const overrides = Object.entries(result.options.overrides).map(([key, value]) => `${key}=${JSON.stringify(value)}`);
  const lines = [
    `Chain matrix: days ${days} | seed ${seed} | overrides ${overrides.join(', ')}`,
    result.ok ? 'Checks: all passed in every run' : 'Checks: FAILED in the runs marked below; run one alone to see why',
    '',
    ...table(
      ['chain', 'kind', 'world', 'cost', 'gain/day', 'late/day', 'payback', 'world wallets', 'checks'],
      result.rows.map((row) => [row.name, row.kind, row.world || 'home', row.cost, row.dailyGain, row.lateDailyGain,
        row.paybackDays === null ? 'never' : `${row.paybackDays}d`,
        `${row.worldsChange > 0 ? '+' : ''}${(row.worldsChange * 100).toFixed(1)}%`, row.ok ? 'ok' : 'FAILED'])
    ).map((line) => `  ${line}`),
    '  gain: the company\'s daily net less the same game with nothing built; late: over the last 30 days'
  ];
  return `${lines.join('\n')}\n`;
}

module.exports = {
  formatNumber,
  formatRange,
  table,
  describeOptions,
  formatReport,
  formatCreditWeeks,
  formatCredit,
  formatChains
};
