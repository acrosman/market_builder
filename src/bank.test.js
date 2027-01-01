const {
  DEFAULT_CREDIT_TUNING,
  getCreditTuning,
  creditTier,
  loanRate,
  describeLending,
  priceLoan,
  describeCredit,
  borrow,
  repay,
  runInterest
} = require('./bank');
const { buildingBookValue, createBuildingPricer, companyCollateral } = require('./companyValue');
const { Corporation } = require('./corporation');
const { loadInternals } = require('./internals');
const { REASONS } = require('./economy/money');
const { createTestGame, giveCredits } = require('./testFixtures');

/**
 * A started game and its player company, with the shipped tuning unless told otherwise.
 * @param {Object} [credit] - `credit` tuning block.
 * @returns {{game: Object, company: Object, bankStart: number}} The game, company and the bank's opening balance.
 * @example
 * const { game, company } = setup();
 */
function setup(credit) {
  const game = createTestGame(credit ? { credit } : {});
  return { game, company: game.getPlayer().corporation, bankStart: game.getBank().getBalance() };
}

/** Every loan at 2% a week, so interest is easy to work out. */
const FLAT_RATE = Object.freeze({ limitShare: 0.5, rate: { lowest: 0.02, leverageWeight: 0, sizeWeight: 0, lentWeight: 0 },
  tiers: [{ rating: 'A', maxLeverage: null }] });

describe('credit tuning', () => {
  test('the shipped values match the defaults, and anything unusable falls back', () => {
    expect(getCreditTuning(loadInternals())).toEqual(DEFAULT_CREDIT_TUNING);
    expect(getCreditTuning()).toEqual(DEFAULT_CREDIT_TUNING);
    expect(getCreditTuning({ credit: { limitShare: -1, rate: { lowest: -1, sizeWeight: 'a' }, tiers: [] } })).toEqual(DEFAULT_CREDIT_TUNING);
  });

  test.each([
    ['out of order', [{ rating: 'A', maxLeverage: 0.5 }, { rating: 'B', maxLeverage: 0.2 }, { rating: 'C', maxLeverage: null }]],
    ['with no open last tier', [{ rating: 'A', maxLeverage: 0.5 }]],
    ['with no name', [{ rating: '', maxLeverage: null }]]
  ])('tiers %s are refused', (_, tiers) => {
    expect(getCreditTuning({ credit: { tiers } }).tiers).toEqual(DEFAULT_CREDIT_TUNING.tiers);
  });
});

describe('creditTier', () => {
  test.each([[0, 'AAA'], [100, 'AAA'], [101, 'AA'], [200, 'AA'], [350, 'A'], [500, 'BBB'], [501, 'CCC'], [2000, 'CCC']])(
    'owing %i against 1000 rates %s', (debt, rating) => {
      expect(creditTier(debt, 1000).rating).toBe(rating);
    });

  test('no debt is the best tier even with nothing behind it; debt with nothing behind it is the worst', () => {
    expect(creditTier(0, 0).rating).toBe('AAA');
    expect(creditTier(1, 0).rating).toBe('CCC');
  });
});

describe('loanRate (M3.4, D-176, D-178)', () => {
  /**
   * The rate for a loan out of a bank with 500,000, with nothing lent to others.
   * @param {number} debt - Credits owed.
   * @param {number} collateral - What backs them.
   * @param {Object} [rest] - `funds` or `lentToOthers` to change.
   * @returns {number} Percent a week.
   */
  const percent = (debt, collateral, rest = {}) => loanRate({ debt, collateral, funds: 500000, lentToOthers: 0, ...rest }) * 100;
  /** Leverage alone: a loan too small for its size to count. */
  const byLeverage = leverage => percent(leverage, 1);

  test('a small loan to an AAA company costs the lowest rate, 1% a week', () => {
    expect(byLeverage(0.1)).toBeCloseTo(1, 4);
    expect(percent(1000, 70000)).toBeCloseTo(1, 1);
  });

  test('leverage raises it, faster the deeper the debt', () => {
    expect([0.2, 0.35, 0.5, 0.75].map(leverage => Number(byLeverage(leverage).toFixed(1)))).toEqual([1.3, 2.6, 5, 11.6]);
  });

  // Salvaged from closed PR #46 (bda5296): leverage matters more than size.
  test('a big debt well covered costs less than a small one that is not', () => {
    expect(percent(50000, 1000000)).toBeLessThan(percent(900, 1000));
  });

  test('a larger loan costs more at the same leverage, and so does a bank that has lent to others', () => {
    expect(percent(100000, 400000) / percent(1, 4)).toBeCloseTo(1.4, 3);
    expect(percent(1, 4, { lentToOthers: 200000 }) / percent(1, 4)).toBeCloseTo(1.4, 5);
  });

  test('the highest rate comes out of the formula: owing more than the collateral adds only through size', () => {
    expect(byLeverage(3)).toBeCloseTo(byLeverage(1), 3);
    expect(percent(5, 0)).toBeCloseTo(byLeverage(1), 3);
    expect(loanRate({ debt: 5, collateral: 0, funds: 0, lentToOthers: 0 })).toBeCloseTo(0.01 * 21.25 * 3, 5);
    expect(percent(0, 0)).toBe(1);
  });

  test('the weights are tuning', () => {
    const internals = { credit: { rate: { lowest: 0.02, leverageWeight: 0, sizeWeight: 0, lentWeight: 0 } } };
    expect(loanRate({ debt: 900, collateral: 1000, funds: 1000, lentToOthers: 100 }, internals)).toBe(0.02);
  });
});

describe('the bank\'s terms in a game (M3.4)', () => {
  test('borrowing moves the bank\'s money from held to lent, and interest adds to it', () => {
    const { game, company, bankStart } = setup(FLAT_RATE);
    expect(describeLending(game)).toEqual({ funds: bankStart, lent: 0 });
    borrow(game, company, 10000);
    expect(describeLending(game)).toEqual({ funds: bankStart, lent: 10000 });
    for (let day = 1; day <= 7; day++) runInterest(game, day === 7);
    expect(describeLending(game)).toEqual({ funds: bankStart + 200, lent: 10000 });
  });

  test('another company\'s loan raises the rate, its own counts as size', () => {
    const { game, company, bankStart } = setup();
    borrow(game, company, 20000);
    const alone = describeCredit(game, company);
    expect(alone.owedShare).toBeCloseTo(20000 / alone.collateral, 5);
    expect(alone.lentShare).toBeCloseTo(20000 / bankStart, 5);

    const rival = new Corporation('Rival', '', 0, 0);
    game.setCorporations([...game.getCorporations(), rival]);
    game.getMoney().transfer(game.getBank(), game.getGalaxy(), 100000, REASONS.UPKEEP);
    rival.addDebt(100000);
    const shared = describeCredit(game, company);
    expect(shared.weeklyRate / alone.weeklyRate).toBeCloseTo(1 + 100000 / bankStart, 5);
    expect(shared.lentShare).toBeCloseTo(120000 / bankStart, 5);
    expect(shared.rating).toBe(alone.rating);
  });

  test('a loan is priced before it is taken as it is after', () => {
    const { game, company } = setup();
    const { collateral } = describeCredit(game, company);
    const quoted = priceLoan(game, company, 20000, collateral);
    borrow(game, company, 20000);
    expect(describeCredit(game, company)).toMatchObject(quoted);
  });

  test('nothing owed has no share, and a debt with nothing behind it has none to give', () => {
    const { game, company } = setup();
    expect(describeCredit(game, company)).toMatchObject({ owedShare: 0, lentShare: 0, weeklyRate: 0.01, weeklyInterest: 0 });
    company.addDebt(100);
    jest.spyOn(company, 'calculateCollateral').mockReturnValue(0);
    expect(describeCredit(game, company)).toMatchObject({ owedShare: null, rating: 'CCC' });
  });
});

describe('collateral (D-141)', () => {
  test('a building counts at its build credits plus its goods at base value', () => {
    expect(buildingBookValue({ buildCost: { credits: 500, goods: { lumber: 5, unknown: 9 } } }, { lumber: { value: 20 } })).toBe(600);
    expect(buildingBookValue(undefined, {})).toBe(0);
  });

  test('finished buildings and stock raise it; cash and buildings under construction do not', () => {
    const { game, company } = setup();
    const home = game.findStellarObject(company.getHomeWorldId());
    const farm = createBuildingPricer(game)(home);
    expect(farm).toBeGreaterThan(0);
    expect(companyCollateral(game, company)).toBe(home.value + farm);

    giveCredits(company, 9000, game.getMoney());
    home.buildings.enqueue('Farm', { label: 'Farm', ticks: 4, product: 'cotton' });
    expect(companyCollateral(game, company)).toBe(home.value + farm);

    home.buildings.add('Farm', { product: 'cotton' });
    company.addStock(home.id, 'wheat', 100);
    const wheat = game.getStockPricer()(home.id, 'wheat');
    expect(companyCollateral(game, company)).toBe(home.value + 2 * farm + 100 * wheat);
  });
});

describe('borrow', () => {
  test('moves credits from the bank to the company and leaves the limit where it was', () => {
    const { game, company, bankStart } = setup();
    const cash = company.getBalance();
    const before = describeCredit(game, company);

    expect(borrow(game, company, 5000)).toEqual({ success: true, vars: { amount: 5000 } });

    const after = describeCredit(game, company);
    expect(company.getBalance()).toBe(cash + 5000);
    expect(game.getBank().getBalance()).toBe(bankStart - 5000);
    expect(after.limit).toBe(before.limit);
    expect(after.available).toBe(before.available - 5000);
    expect(after.debt).toBe(5000);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('lends exactly up to the limit and not a credit more', () => {
    const { game, company } = setup();
    const { limit, collateral } = describeCredit(game, company);
    expect(limit).toBe(Math.floor(collateral / 2));
    expect(borrow(game, company, limit + 1)).toEqual({ success: false, reason: 'credit_limit', vars: { available: limit } });
    expect(borrow(game, company, limit).success).toBe(true);
    expect(borrow(game, company, 1)).toEqual({ success: false, reason: 'credit_limit', vars: { available: 0 } });
    expect(describeCredit(game, company).rating).toBe('BBB');
  });

  test('can lend no more than the bank holds', () => {
    const { game, company } = setup();
    game.getMoney().transfer(game.getBank(), game.getGalaxy(), game.getBank().getBalance() - 100, REASONS.RECIRCULATION);
    expect(describeCredit(game, company).available).toBe(100);
    expect(borrow(game, company, 101)).toEqual({ success: false, reason: 'bank_reserves_short', vars: { available: 100 } });
    expect(company.getOutstandingDebt()).toBe(0);
  });

  test.each([[0], [-5], [2.5], [Number.NaN]])('refuses %p', (amount) => {
    const { game, company } = setup();
    expect(borrow(game, company, amount).reason).toBe('invalid_amount');
  });

  test('a debt left above the limit when collateral falls shows nothing available, at the top rate', () => {
    const { game, company } = setup();
    borrow(game, company, describeCredit(game, company).limit);
    game.findStellarObject(company.getHomeWorldId()).value = 1000;
    expect(describeCredit(game, company)).toEqual(expect.objectContaining({ available: 0, rating: 'CCC' }));
    expect(borrow(game, company, 1).reason).toBe('credit_limit');
  });
});

describe('repay', () => {
  // Salvaged from closed PR #46 (336dfdf): an overpayment used to destroy the difference.
  test('never takes more than is owed', () => {
    const { game, company, bankStart } = setup();
    borrow(game, company, 5000);
    const cash = company.getBalance();
    expect(repay(game, company, 9000)).toEqual({ success: true, vars: { amount: 5000 } });
    expect(company.getBalance()).toBe(cash - 5000);
    expect(company.getOutstandingDebt()).toBe(0);
    expect(game.getBank().getBalance()).toBe(bankStart);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('is refused with nothing owed, for a bad amount, and beyond the company\'s cash', () => {
    const { game, company } = setup();
    expect(repay(game, company, 10).reason).toBe('no_debt');
    borrow(game, company, 5000);
    expect(repay(game, company, 0).reason).toBe('invalid_amount');
    game.getMoney().transfer(company, game.getGalaxy(), company.getBalance() + 50, REASONS.UPKEEP, { allowOverdraft: true });
    expect(repay(game, company, 100)).toEqual({ success: false, reason: 'insufficient_cash', vars: { available: 0 } });
    expect(company.getOutstandingDebt()).toBe(5000);
  });
});

describe('runInterest', () => {
  /**
   * Run a number of days' interest work, the last one ending the week.
   * @param {Object} game - The game.
   * @param {number} days - Days, at least 1.
   * @returns {Object[]} What the last day took.
   */
  const runDays = (game, days) => {
    for (let day = 1; day < days; day++) {
      expect(runInterest(game, false)).toEqual([]);
    }
    return runInterest(game, true);
  };

  test('takes a week\'s interest at the week\'s end, into the bank', () => {
    const { game, company, bankStart } = setup(FLAT_RATE);
    borrow(game, company, 10000);
    const cash = company.getBalance();
    expect(runDays(game, 7)).toEqual([{ companyName: company.name, amount: 200, weeklyRate: 0.02, averageDebt: 10000 }]);
    expect(company.getBalance()).toBe(cash - 200);
    expect(company.getOutstandingDebt()).toBe(10000);
    expect(game.getBank().getBalance()).toBe(bankStart - 10000 + 200);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('is charged on the days owed, so paying off before the week ends isn\'t free', () => {
    const { game, company } = setup(FLAT_RATE);
    borrow(game, company, 7000);
    for (let day = 1; day <= 4; day++) runInterest(game, false);
    repay(game, company, 7000);
    expect(runDays(game, 3)).toEqual([expect.objectContaining({ amount: 80, averageDebt: 4000 })]);
    expect(runDays(game, 7)).toEqual([]);
  });

  test('can overdraw a company that is out of cash', () => {
    const { game, company } = setup(FLAT_RATE);
    borrow(game, company, 10000);
    game.getMoney().transfer(company, game.getGalaxy(), company.getBalance() - 50, REASONS.UPKEEP);
    runDays(game, 7);
    expect(company.getBalance()).toBe(-150);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('a company that owes nothing pays nothing', () => {
    const { game } = setup();
    expect(runDays(game, 7)).toEqual([]);
  });

  test('the daily cycle takes it on day 7 and marks the player\'s company', () => {
    const { game, company } = setup(FLAT_RATE);
    borrow(game, company, 10000);
    const { days } = game.advanceTicks(70, 'wait');
    expect(days.map(day => day.interest.length)).toEqual([0, 0, 0, 0, 0, 0, 1]);
    expect(days[6].interest[0]).toEqual(expect.objectContaining({ companyName: company.name, amount: 200, isPlayer: true }));
  });
});
