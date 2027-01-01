const { DEFAULT_SOLVENCY_TUNING, SOLVENCY_EVENTS, getSolvencyTuning, describeSolvency, runSolvencyStep } = require('./solvency');
const { askingPrice } = require('./acquisition');
const { createBuildingPricer } = require('./companyValue');
const { Corporation } = require('./corporation');
const { REASONS } = require('./economy/money');
const { Game } = require('./game');
const { loadInternals } = require('./internals');
const { isForSale, transferWorld } = require('./ownership');
const { getCompanyStockState, sellCompanyCargo } = require('./stockActions');
const { createTestGame } = require('./testFixtures');

describe('solvency (M3.2)', () => {
  let game;
  let player;
  let company;
  let home;

  /**
   * Make the company owe an amount it has already spent.
   * @param {number} amount - Credits.
   * @returns {void}
   * @example
   * owe(40000);
   */
  const owe = (amount) => {
    game.getMoney().transfer(game.getBank(), game.getGalaxy(), amount, REASONS.UPKEEP);
    company.addDebt(amount);
  };
  const spend = (amount) => game.getMoney().transfer(company, game.getGalaxy(), amount, REASONS.UPKEEP, { allowOverdraft: true });
  const endWeek = (week = 1) => {
    const report = { day: week * 7, week, weekEnded: true };
    runSolvencyStep({ game, report });
    return report.solvency;
  };
  const types = events => events.map(({ type }) => type);
  /** Buy-free second world, in system 2, so the company has two. */
  const addSecondWorld = (value) => {
    const world = game.findStellarObject(1);
    world.location = 2;
    transferWorld(game, world, company);
    world.setValue(value);
    return world;
  };

  beforeEach(() => {
    game = createTestGame();
    player = game.getPlayer();
    company = player.corporation;
    home = game.findStellarObject(company.getHomeWorldId());
    spend(company.getBalance());
  });

  afterEach(() => {
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('the shipped tuning matches the defaults, and anything unusable falls back', () => {
    expect(getSolvencyTuning(loadInternals())).toEqual(DEFAULT_SOLVENCY_TUNING);
    expect(getSolvencyTuning()).toEqual(DEFAULT_SOLVENCY_TUNING);
    expect(getSolvencyTuning({ solvency: { warningDebtShare: 1, seizureDebtShare: 'a', seizureShare: 0 } })).toEqual(DEFAULT_SOLVENCY_TUNING);
    expect(getSolvencyTuning({ solvency: { warningDebtShare: 0.6, seizureDebtShare: 0.7, seizureShare: 0.9 } }))
      .toEqual({ warningDebtShare: 0.6, seizureDebtShare: 0.7, seizureShare: 0.9 });
    // Worlds never go before a warning is due.
    expect(getSolvencyTuning({ solvency: { warningDebtShare: 0.8, seizureDebtShare: 0.7 } }).seizureDebtShare).toBe(0.8);
  });

  test('does nothing before a week ends, or to a company in good standing', () => {
    spend(500);
    const report = { day: 3, week: 1, weekEnded: false };
    runSolvencyStep({ game, report });
    expect(report.solvency).toEqual([]);
    expect(company.getBalance()).toBe(-500);

    game.getMoney().transfer(game.getGalaxy(), company, 500, REASONS.PRODUCTION_SALE);
    expect(endWeek()).toEqual([]);
  });

  test('turns an overdraft into debt, past the credit limit too (D-166)', () => {
    spend(60000);
    const before = describeSolvency(game, company);
    const [covered] = endWeek();
    expect(covered).toMatchObject({ type: SOLVENCY_EVENTS.OVERDRAFT_COVERED, companyName: company.name, isPlayer: true,
      amount: 60000, debt: 60000, cashChange: 60000 });
    expect(company.getBalance()).toBe(0);
    expect(company.getOutstandingDebt()).toBe(60000);
    // The overdraft was already counted as owed.
    expect(describeSolvency(game, company)).toMatchObject({ debt: before.debt, value: before.value });
  });

  test('covers only what the bank holds', () => {
    game.getMoney().transfer(game.getBank(), game.getGalaxy(), game.getBank().getBalance() - 100, REASONS.UPKEEP);
    spend(300);
    expect(endWeek()[0]).toMatchObject({ amount: 100, debt: 100 });
    expect(company.getBalance()).toBe(-200);
  });

  test('counts cash in what a company owns (D-167)', () => {
    owe(1000);
    const { value } = describeSolvency(game, company);
    expect(value).toBeCloseTo(askingPrice(game, home), 5);
    game.getMoney().transfer(game.getGalaxy(), company, 5000, REASONS.PRODUCTION_SALE);
    expect(describeSolvency(game, company).value).toBeCloseTo(value + 5000, 5);
  });

  test('warns every week over 65%, and recovering clears the warnings (D-180)', () => {
    owe(Math.ceil(describeSolvency(game, company).value * 0.68));
    expect(endWeek(4)).toEqual([expect.objectContaining({ type: 'bank_warning', warningShare: 65, seizureShare: 75, cashChange: 0 })]);
    expect(describeSolvency(game, company)).toMatchObject({ inTrouble: true, atRisk: false, warnings: 1 });
    expect(types(endWeek(5))).toEqual(['bank_warning']);
    expect(describeSolvency(game, company).warnings).toBe(2);

    game.getMoney().transfer(game.getGalaxy(), company, 20000, REASONS.PRODUCTION_SALE);
    expect(endWeek(6)).toEqual([]);
    expect(company.getBankWarnings()).toBe(0);
  });

  test('a company that pays keeps its worlds and its cash, however deep its debt (D-182)', () => {
    const own = player.getBalance();
    game.getMoney().transfer(game.getGalaxy(), company, 5000, REASONS.PRODUCTION_SALE);
    owe(Math.ceil(describeSolvency(game, company).value * 0.9));
    for (let week = 1; week <= 4; week++) {
      expect(types(endWeek(week))).toEqual(['bank_warning']);
    }
    expect(home.owner).toBe(company.name);
    expect(company.getBalance()).toBe(5000);
    expect(player.getBalance()).toBe(own);
  });

  test('a missed payment between 65% and 75% costs nothing but a warning', () => {
    company.setBankWarnings(3);
    owe(Math.ceil(describeSolvency(game, company).value * 0.7));
    spend(100);
    expect(types(endWeek())).toEqual(['overdraft_covered', 'bank_warning']);
    expect(home.owner).toBe(company.name);
  });

  test('a missed payment above 75% brings a warning first, then costs the world at the next one', () => {
    owe(Math.ceil(describeSolvency(game, company).value * 0.8));
    spend(100);
    expect(types(endWeek(1))).toEqual(['overdraft_covered', 'bank_warning']);
    spend(100);
    expect(types(endWeek(2))).toEqual(['overdraft_covered', 'world_seized']);
    expect(isForSale(home)).toBe(true);
  });

  test('seizes the cheapest world for its full worth, goods there included, and stops within 75%', () => {
    const second = addSecondWorld(20000);
    company.addStock(second.id, 'wheat', 100);
    const worth = Math.round(askingPrice(game, second) + 100 * game.getStockPricer()(second.id, 'wheat'));
    expect(worth).toBeGreaterThan(20000);
    company.setBankWarnings(2);
    const debt = Math.ceil(describeSolvency(game, company).value * 0.755);
    owe(debt - 1);
    spend(1);

    const events = endWeek();
    expect(types(events)).toEqual(['overdraft_covered', 'world_seized']);
    expect(events[1]).toMatchObject({ worldId: second.id, credited: worth, surplus: 0, debt: debt - worth, cashChange: 0 });
    expect(describeSolvency(game, company)).toMatchObject({ inTrouble: true, atRisk: false });
    expect(isForSale(second)).toBe(true);
    expect(company.stellarObjects).toEqual([home.id]);
    expect(company.getStockAt(second.id)).toEqual({});
    expect(company.getBankWarnings()).toBe(2); // still over 65%, so the warning stands
  });

  test('pays back what a seized world was worth beyond the debt, and a company with no debt lives on (D-168)', () => {
    company.setBankWarnings(2);
    const worth = Math.round(askingPrice(game, home));
    const debt = Math.ceil(worth * 0.76);
    owe(debt - 1);
    spend(1);
    const surplus = worth - debt;
    const events = endWeek();
    expect(types(events)).toEqual(['overdraft_covered', 'world_seized']);
    expect(events[1]).toMatchObject({ credited: debt, surplus, debt: 0, cashChange: surplus });
    expect(company.getBankWarnings()).toBe(0);
    expect(company.getBalance()).toBe(surplus);
    expect(game.getCorporations()).toContain(company);
    expect(company.getHomeWorldId()).toBeNull();
    expect(describeSolvency(game, company)).toMatchObject({ share: 0, inTrouble: false });
  });

  test('says where the home world moved to when the bank takes it, once and only if a world is left (D-204)', () => {
    const second = addSecondWorld(Math.round(home.value * 3));
    company.setBankWarnings(2);
    owe(Math.ceil(describeSolvency(game, company).value * 0.755) - 1);
    spend(1);
    const events = endWeek();
    expect(types(events)).toEqual(['overdraft_covered', 'world_seized', 'home_moved']);
    expect(events[1].worldId).toBe(home.id);
    expect(events[2]).toMatchObject({ companyName: company.name, newHome: second.name, cashChange: 0, isPlayer: true });
    expect(company.getHomeWorldId()).toBe(second.id);

    // The new home goes too, and there is nowhere left to move to.
    company.setBankWarnings(2);
    owe(Math.ceil(describeSolvency(game, company).value * 1.2));
    spend(company.getBalance() + 1);
    expect(types(endWeek(2))).toEqual(['overdraft_covered', 'world_seized', 'company_dissolved']);
  });

  describe('a company with no worlds that still owes (D-169)', () => {
    beforeEach(() => {
      company.setBankWarnings(2);
      owe(Math.ceil(askingPrice(game, home) * 1.2));
      spend(1);
      player.addCompanyCargo('wheat', 5);
      player.addCargo('wheat', 2);
    });

    test('is dissolved; the player keeps their credits and the hold', () => {
      const own = player.getBalance();
      const events = endWeek();
      expect(types(events)).toEqual(['overdraft_covered', 'world_seized', 'company_dissolved']);
      expect(events[2]).toMatchObject({ writtenOff: events[1].debt, isPlayer: true });
      expect(game.getCorporations()).not.toContain(company);
      expect(player.corporation).toBeNull();
      expect(player.getBalance()).toBe(own);
      expect(player.cargo.wheat).toBe(7);
      expect(player.companyCargo).toEqual({});
    });

    test('leaves a game that plays on, saves and loads', () => {
      endWeek();
      game.advanceTicks(80, 'wait');
      expect(game.getPlayerState().corporation).toMatchObject({ value: 0, homeWorld: null });
      expect(getCompanyStockState(game).success).toBe(false);
      expect(sellCompanyCargo(game, 3, 'wheat', 1).success).toBe(false);

      const loaded = Game.loadGame(JSON.parse(JSON.stringify(game.getSaveData())));
      expect(loaded.getPlayer().corporation ?? null).toBeNull();
      loaded.advanceTicks(80, 'wait');
      expect(loaded.auditMoney().balanced).toBe(true);
    });
  });

  test('settles rivals too, without marking them as the player\'s', () => {
    const rival = new Corporation('Rival', '', false);
    game.addCorporation(rival);
    game.getMoney().transfer(rival, game.getGalaxy(), 400, REASONS.UPKEEP, { allowOverdraft: true });
    const events = endWeek().filter(({ companyName }) => companyName === 'Rival');
    expect(types(events)).toEqual(['overdraft_covered', 'bank_warning']);
    expect(events.every(({ isPlayer }) => isPlayer === false)).toBe(true);
    expect(describeSolvency(game, rival).share).toBeNull();
  });

  test('warnings survive a save, and older saves start without any', () => {
    company.setBankWarnings(1);
    const load = data => Game.loadGame(JSON.parse(JSON.stringify(data))).getPlayer().corporation;
    expect(load(game.getSaveData()).getBankWarnings()).toBe(1);
    const old = JSON.parse(JSON.stringify(game.getSaveData()));
    old.corporations.forEach(data => delete data.bankWarnings);
    expect(load(old).getBankWarnings()).toBe(0);
    expect(() => company.setBankWarnings(-1)).toThrow(TypeError);
  });

  test('"until something happens" stops for what the bank did, naming the gravest', () => {
    owe(Math.ceil(describeSolvency(game, company).value * 0.9));
    expect(game.advanceTime({ mode: 'days', days: 6 }).days.flatMap(({ solvency }) => solvency)).toEqual([]);
    const result = game.advanceTime({ mode: 'until' });
    expect(result.stopReason).toBe('bank_warning');
    company.setBankWarnings(2);
    game.advanceTime({ mode: 'days', days: 6 });
    expect(['world_seized', 'company_dissolved']).toContain(game.advanceTime({ mode: 'until' }).stopReason);
  });

  test.each([[1], [0.9]])('at seizureShare %d a seizure costs net worth only the rest of the world\'s worth', (seizureShare) => {
    jest.spyOn(game, 'getInternals').mockReturnValue({ ...loadInternals(), solvency: { ...DEFAULT_SOLVENCY_TUNING, seizureShare } });
    const second = addSecondWorld(20000);
    const netWorth = () => company.calculateTotalValue(game.getUniverse(), {}, game.getStockPricer(), createBuildingPricer(game));
    company.setBankWarnings(2);
    owe(Math.ceil(describeSolvency(game, company).value * 0.755));
    spend(1);
    const before = netWorth();
    const worth = askingPrice(game, second);
    endWeek();
    expect(before - netWorth()).toBeCloseTo(worth - Math.floor(worth * seizureShare), 5);
  });
});
