const { getHoldingsTuning, DEFAULT_HOLDINGS_TUNING, outposts, administrationOf, requiredBuildings, describeCare } = require('./holdings');
const { loadInternals } = require('./internals');
const { Game } = require('./game');
const { grantBuilding } = require('./construction');
const { REASONS } = require('./economy/money');
const { transferWorld } = require('./ownership');
const { getRivalState } = require('./rivals/state');
const { createRivalGame, createTestGame, giveCredits } = require('./testFixtures');

describe('holding worlds (M4.1c)', () => {
  let game;
  let company;
  let home;
  let haven;
  let waypoint;

  /** Let weeks pass, and give back the last day's report. */
  const weeks = count => game.advanceTicks(70 * count, 'wait').days.at(-1);

  beforeEach(() => {
    game = createRivalGame();
    getRivalState(game).rivals = []; // its worlds are wanted, not a rival that might buy them first
    company = game.getPlayer().corporation;
    home = game.findStellarObject(company.getHomeWorldId());
    haven = game.findStellarObject(5);
    waypoint = game.findStellarObject(2);
    giveCredits(company, 100000, game.getMoney());
  });

  test('the shipped tuning matches the defaults, and bad values fall back to them', () => {
    expect(getHoldingsTuning(loadInternals())).toEqual(DEFAULT_HOLDINGS_TUNING);
    expect(getHoldingsTuning({ holdings: { administrationRate: -1, slotsPerBuilding: 0, neglectLoss: 2, graceWeeks: 1.5,
      lowestCondition: 'low', recovery: null, saleWalletShare: NaN } })).toEqual(DEFAULT_HOLDINGS_TUNING);
  });

  describe('administration (D-198)', () => {
    test('the home world is free, and each world costs more the more there are', () => {
      const internals = game.getInternals();
      expect(administrationOf(outposts(game, company), internals).total).toBe(0);
      transferWorld(game, haven, company);
      const one = administrationOf(outposts(game, company), internals).total;
      expect(one).toBe(Math.round(haven.getFullValue() * 0.005));
      transferWorld(game, waypoint, company);
      const { total, bills } = administrationOf(outposts(game, company), internals);
      expect(bills.map(({ world }) => world)).toEqual([haven, waypoint]);
      expect(total).toBe(Math.round(haven.getFullValue() * 0.01) + Math.round(waypoint.getFullValue() * 0.01));
    });

    test('is paid at the week\'s end to the people of each world, and counted in the week\'s figures', () => {
      transferWorld(game, haven, company);
      const transfer = jest.spyOn(game.getMoney(), 'transfer');
      expect(game.advanceTicks(60, 'wait').days.flatMap(({ holdings }) => holdings)).toEqual([]);
      const report = game.advanceTicks(10, 'wait').days.at(-1);
      const [bill] = report.holdings;
      expect(report.holdings).toEqual([{ companyName: company.name, worldId: haven.id, worldName: haven.name,
        amount: expect.any(Number), isPlayer: true }]);
      expect(transfer).toHaveBeenCalledWith(company, haven, bill.amount, REASONS.ADMINISTRATION, { allowOverdraft: true });
      const [summary] = report.weekly;
      expect(summary.administration).toBe(bill.amount);
      expect(summary.net).toBe(summary.sales - summary.inputs - summary.upkeep - summary.administration - summary.interest);
      expect(summary.cashChange).toBe(summary.net + 100000);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('where nobody lives the galaxy gets it, and a company without cash overdraws', () => {
      transferWorld(game, waypoint, company);
      waypoint.population.current = 0;
      game.getMoney().transfer(company, game.getGalaxy(), company.getBalance(), REASONS.UPKEEP);
      const transfer = jest.spyOn(game.getMoney(), 'transfer');
      weeks(1);
      expect(transfer).toHaveBeenCalledWith(company, game.getGalaxy(), expect.any(Number), REASONS.ADMINISTRATION, { allowOverdraft: true });
      expect(game.auditMoney().balanced).toBe(true);
    });
  });

  describe('neglect (D-199, D-203)', () => {
    test('a world needs one building running for every 7 slots, and none where nothing can be built', () => {
      const needed = buildingLimit => requiredBuildings({ buildingLimit }, game.getInternals());
      expect([36, 24, 11, 3, 0].map(needed)).toEqual([5, 3, 1, 1, 0]);
    });

    test('the home world has 8 weeks, is warned about on the last day, and loses 8% a week after', () => {
      expect(describeCare(game, home)).toEqual({ status: 'grace', running: 1, required: 5, daysHeld: 0, daysLeft: 56, percent: 100 });
      const last = weeks(8);
      expect(last.alerts).toContainEqual(expect.objectContaining({ type: 'neglected', worldName: home.name, running: 1, required: 5 }));
      expect(home.condition).toBe(1);
      weeks(1);
      expect(home.condition).toBeCloseTo(0.92);
      expect(home.value).toBe(Math.round(home.getFullValue() * home.condition));
      expect(describeCare(game, home)).toMatchObject({ status: 'neglected', percent: 92 });
      weeks(30);
      expect(home.condition).toBeCloseTo(0.2);
    });

    test('a bought world has its own 8 weeks', () => {
      weeks(6);
      transferWorld(game, haven, company);
      weeks(8);
      expect(haven.condition).toBe(1);
      weeks(1);
      expect(haven.condition).toBeCloseTo(0.92);
    });

    test('buildings under construction count, mothballed ones don\'t, and a world looked after recovers', () => {
      weeks(10);
      expect(home.condition).toBeLessThan(0.9);
      for (const type of ['Mine', 'Well', 'Warehouse']) {
        expect(grantBuilding(home, type, game.getBuildingsData(), game.getRecipes())).toBe(true);
      }
      home.buildings.enqueue('Farm', { label: 'Farm', ticks: 1000, product: 'wheat' });
      expect(describeCare(game, home)).toMatchObject({ status: 'recovering', running: 5 });
      const before = home.condition;
      weeks(1);
      expect(home.condition).toBeCloseTo(before + 0.05);
      home.buildings.setMothballed(1, true);
      expect(describeCare(game, home)).toMatchObject({ status: 'neglected', running: 4 });
    });

    test('neglect never lowers what a world costs to hold, and a world given up recovers', () => {
      transferWorld(game, haven, company);
      const bill = administrationOf([haven], game.getInternals()).total;
      haven.setCondition(0.5);
      expect(administrationOf([haven], game.getInternals()).total).toBe(bill);
      transferWorld(game, haven, null);
      expect(haven.ownedSince).toBeNull();
      weeks(1);
      expect(haven.condition).toBeCloseTo(0.55);
    });

    test('a condition is a share', () => {
      for (const bad of [-0.1, 1.1, NaN]) expect(() => home.setCondition(bad)).toThrow(TypeError);
    });
  });

  test('condition and the time held survive a save, and a loaded game goes on the same', () => {
    transferWorld(game, haven, company);
    weeks(10);
    const loaded = Game.loadGame(JSON.parse(JSON.stringify(game.getSaveData())));
    const same = loaded.findStellarObject(haven.id);
    expect([same.condition, same.ownedSince, same.getFullValue()]).toEqual([haven.condition, 0, haven.getFullValue()]);
    weeks(1);
    loaded.advanceTicks(70, 'wait');
    expect(same.condition).toBe(haven.condition);
    expect(loaded.auditMoney()).toEqual(game.auditMoney());
  });

  test('a save from before this starts its worlds\' 8 weeks when it loads', () => {
    const old = createTestGame();
    old.advanceTicks(70 * 10, 'wait');
    const data = JSON.parse(JSON.stringify(old.getSaveData()));
    const strip = (value) => {
      if (!value || typeof value !== 'object') return;
      for (const key of ['condition', 'ownedSince', 'fullValue', 'missedPayment']) delete value[key];
      Object.values(value).forEach(strip);
    };
    strip(data);
    const loaded = Game.loadGame(data);
    const world = loaded.findStellarObject(3);
    expect(world.condition).toBe(1);
    loaded.advanceTicks(70, 'wait');
    expect([world.condition, world.ownedSince]).toEqual([1, 77]);
  });
});
