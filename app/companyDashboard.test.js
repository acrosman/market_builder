const fs = require('fs');
const path = require('path');
const companyDashboard = require('./companyDashboard');
const gameHelpers = require('./gameHelpers');
const { createMessageResolver, createAppFileFetch } = require('./testFixtures');

describe('companyDashboard (M1.10)', () => {
  const farm = {
    id: 1, label: 'Farm', number: 1, productLabel: 'Wheat', days: 7, running: 45, sales: 0, upkeep: 60, inputs: 0,
    passedIn: 0, passedOut: 60, net: 0
  };
  const dashboard = {
    success: true, cash: 9000, debt: 5000, netWorth: 61234, week: { cashChange: -400, netWorthChange: 1500 },
    average: { days: 7, sales: 1200, inputs: 300, upkeep: 200, interest: 11, net: 689 },
    worlds: [{ id: 3, name: 'Vivant', systemName: 'Alpha', days: 7, sales: 1200, stockSales: 0, upkeep: 200,
      inputs: 300, net: 700, buildings: [farm] }],
    attention: []
  };
  const text = (id) => document.getElementById(id).textContent;
  const isHidden = (id) => document.getElementById(id).classList.contains('hidden');
  const cells = (row) => [...row.cells].map(cell => cell.textContent);
  let messages;

  beforeEach(() => {
    document.body.innerHTML = fs.readFileSync(path.join(__dirname, 'modals', 'company-management.html'), 'utf-8');
    messages = createMessageResolver();
    window.gameHelpers = gameHelpers;
    global.fetch = createAppFileFetch();
  });

  afterEach(() => {
    document.body.innerHTML = '';
    delete window.gameHelpers;
  });

  test('shows cash, net worth, debt and the average day', async () => {
    await companyDashboard.render(dashboard, messages.resolve);
    expect(text('dashboard-cash')).toBe('Cash: 9,000 cr (-400 this week)');
    expect(text('dashboard-net-worth')).toBe('Net worth: 61,234 cr (+1,500 this week)');
    expect(text('dashboard-debt')).toBe('Owed to the bank: 5,000 cr');
    expect(text('dashboard-average')).toBe('Average day (last 7): sales 1,200 cr, goods bought 300 cr, upkeep 200 cr, interest 11 cr, net +689 cr.');
    expect(isHidden('dashboard-attention-none')).toBe(false);
    expect(messages.missingKeys).toEqual([]);
  });

  test('shows administration only when there is some, and how each world is looked after (M4.1c)', async () => {
    await companyDashboard.render(dashboard, messages.resolve);
    expect(isHidden('dashboard-administration')).toBe(true);

    const cared = care => ({ ...dashboard.worlds[0], care });
    await companyDashboard.render({
      ...dashboard,
      administration: { worlds: 2, weekly: 1340 },
      average: { ...dashboard.average, administration: 191, net: 498 },
      worlds: [
        cared({ status: 'grace', running: 1, required: 5, daysLeft: 42, percent: 100 }),
        cared({ status: 'neglected', running: 2, required: 5, daysLeft: 0, percent: 85 }),
        cared({ status: 'recovering', running: 5, required: 5, daysLeft: 0, percent: 90 }),
        cared({ status: 'fine', running: 6, required: 5, daysLeft: 0, percent: 100 })
      ]
    }, messages.resolve);
    expect(text('dashboard-administration')).toBe('Administration: 1,340 cr a week for 2 worlds beyond the home world. Each one more raises it for all.');
    expect(text('dashboard-average')).toContain('administration 191 cr, interest 11 cr, net +498 cr.');
    const care = [...document.querySelectorAll('.dashboard-world-care')];
    expect(care.map(line => line.textContent)).toEqual([
      'Buildings running: 1 of 5 needed. It starts to lose value in 42 days.',
      'Neglected. Buildings running: 2 of 5 needed. Worth 85% of its full value and falling.',
      'Recovering from neglect: worth 90% of its full value.',
      ''
    ]);
    expect(care.map(line => line.classList.contains('hidden'))).toEqual([false, false, false, true]);

    await companyDashboard.render({ ...dashboard, administration: { worlds: 1, weekly: 335 } }, messages.resolve);
    expect(text('dashboard-administration')).toContain('335 cr a week for 1 world beyond');
    expect(messages.missingKeys).toEqual([]);
  });

  test('flags the home world and no other (M4.1c)', async () => {
    const [world] = dashboard.worlds;
    await companyDashboard.render({ ...dashboard, worlds: [{ ...world, isHome: true }, { ...world, id: 4, isHome: false }] }, messages.resolve);
    const flags = [...document.querySelectorAll('.home-world-flag')];
    expect(flags[0].textContent).toBe('Home world');
    expect(flags.map(flag => flag.classList.contains('hidden'))).toEqual([false, true]);
    expect(messages.missingKeys).toEqual([]);
  });

  test('lists each world and building, goods passed on as one signed figure, losses marked', async () => {
    const mill = { ...farm, id: 2, label: 'Factory', productLabel: 'Mill wheat into flour', passedIn: 60, passedOut: 0, net: -80 };
    const housing = { ...farm, id: 3, label: 'Housing', productLabel: null, running: null, upkeep: 5, passedOut: 0, net: -5 };
    const fresh = { ...farm, id: 4, number: 2, days: 0 };
    const off = { ...farm, id: 5, number: 3, mothballed: true };
    const offFresh = { ...off, id: 6, number: 4, days: 0 };
    await companyDashboard.render({
      ...dashboard, worlds: [{ ...dashboard.worlds[0], stockSales: 90, buildings: [farm, mill, housing, fresh, off, offFresh] }]
    }, messages.resolve);
    const section = document.querySelector('.dashboard-world');
    expect(section.querySelector('.dashboard-world-name').textContent).toBe('Vivant (Alpha)');
    expect(section.querySelector('.dashboard-world-net').textContent).toBe('Net a day: +700 cr');
    expect(section.querySelector('.dashboard-world-stock').textContent).toContain('90 cr a day from goods sold out of storage');
    expect([...section.querySelectorAll('tbody tr')].map(cells)).toEqual([
      ['Farm 1: Wheat', '45%', '0', '0', '60', '+60', '0'],
      ['Factory 1: Mill wheat into flour', '45%', '0', '0', '60', '-60', '-80'],
      ['Housing 1', '-', '0', '0', '5', '0', '-5'],
      ['Farm 2: Wheat', 'No full day yet', '', '', '', '', ''],
      ['Farm 3: Wheat', 'Mothballed', '0', '0', '60', '+60', '0'],
      ['Farm 4: Wheat', 'Mothballed', '', '', '', '', '']
    ]);
    expect([...section.querySelectorAll('.dashboard-net')].map(cell => cell.classList.contains('is-loss')))
      .toEqual([false, true, true, false, false, false]);
    expect(section.querySelector('th').textContent).toBe('Building');
    expect(messages.missingKeys).toEqual([]);
  });

  test('lists what needs attention, with every name filled in', async () => {
    const attention = [
      { key: 'low_cash', type: 'low_cash', companyName: 'Acme', cash: '120', upkeep: '80', days: 7 },
      { key: 'a', type: 'cash_reserve', companyName: 'Acme', worldId: 3, worldName: 'Vivant', buildingLabel: 'Factory' },
      { key: 'b', type: 'market_full', companyName: 'Acme', worldId: 5, worldName: 'Elara', goodLabel: 'Wheat' },
      { key: 'c', type: 'market_full', companyName: 'Acme', worldId: 5, worldName: 'Elara', goodLabel: 'Yeast' }
    ];
    await companyDashboard.render({ ...dashboard, attention }, messages.resolve);
    const lines = [...document.querySelectorAll('#dashboard-attention li')].map(item => item.textContent);
    expect(lines).toHaveLength(3);
    lines.forEach(line => expect(line).not.toMatch(/[{}]/));
    expect(lines[2]).toBe('Elara is full of Wheat and Yeast. Production has been reduced.');
    expect(isHidden('dashboard-attention-none')).toBe(true);
    expect(messages.missingKeys).toEqual([]);
  });

  test('says so before the first day ends and with no worlds, and redraws rather than adds', async () => {
    await companyDashboard.render(dashboard, messages.resolve);
    await companyDashboard.render({ ...dashboard, average: { ...dashboard.average, days: 0 }, worlds: [] }, messages.resolve);
    expect(text('dashboard-average')).toBe('No full day has passed yet. Wait a day to see what your worlds earn.');
    expect(document.querySelectorAll('.dashboard-world')).toHaveLength(0);
    expect(isHidden('dashboard-worlds-none')).toBe(false);
  });
});
