const { getRivalState, createRivals } = require('./state');
const { runRivalsStep, runRivalDay } = require('./step');
const { STRATEGIES, DEFAULT_STRATEGY } = require('./strategies');
const actions = require('./actions');
const bank = require('../bank');
const { Rival } = require('./rival');
const { getSaveData, loadGame } = require('../persistence');
const { transferWorld } = require('../ownership');
const { askingPrice } = require('../acquisition');
const { createRivalGame, createTestGame, giveCredits, setMarketStock } = require('../testFixtures');

describe('rivals (M4.1)', () => {
  let game;
  let rival;
  let company;
  let home;
  let view;

  beforeEach(() => {
    game = createRivalGame();
    [rival] = getRivalState(game).rivals;
    company = game.findCorporation(rival.companyName);
    home = game.findStellarObject(company.getHomeWorldId());
    view = { game, rival, company, random: getRivalState(game).random.stream('decisions'), mayPlan: true };
  });

  /** Put the rival's ship at a world. */
  const landAt = (world) => {
    rival.location = world.location;
    rival.at = world.id;
  };

  describe('setting up', () => {
    test('a rival starts as the player does: a Farm World, a Farm, the same money and a ship in System 1 (D-184)', () => {
      const own = game.findStellarObject(game.getPlayer().corporation.getHomeWorldId());
      expect(home.className).toBe('Farm World');
      expect(home.id).not.toBe(own.id);
      expect(home.buildings.list().map(({ type }) => type)).toEqual(['Farm']);
      expect(company.getBalance()).toBe(10000 + game.getSettings().starting_credits);
      expect(company.isPlayerOwned).toBe(false);
      expect(rival).toEqual(expect.objectContaining({ location: 1, at: null, ship: 'Cargo Hauler', credits: 0 }));
      expect(rival.exploredSystems.sort()).toEqual([1, home.location]);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('its home is not marked explored for the player, and the player owns nothing of it', () => {
      expect(game.hasExploredSystem(home.location)).toBe(false);
      expect(game.getPlayer().getOwnedCorporations(game.getCorporations())).not.toContain(company);
    });

    test('a game has none unless asked, and one with no home world to give is left out', () => {
      const without = createTestGame();
      expect(getRivalState(without).rivals).toEqual([]);
      expect(createRivals(without, 2)).toEqual([]);
      expect(without.getCorporations()).toHaveLength(1);
    });
  });

  describe('actions', () => {
    test('building needs the ship there and the world to be its own (D-136)', () => {
      const farm = { type: 'Farm', product: 'yeast' };
      expect(actions.build(view, home, farm)).toBeNull();
      landAt(home);
      const cash = company.getBalance();
      const event = actions.build(view, home, farm);
      expect(event).toEqual(expect.objectContaining({ type: 'built', worldId: home.id, product: 'yeast' }));
      expect(company.getBalance()).toBe(cash + event.cashChange);

      const other = game.findStellarObject(5);
      landAt(other);
      expect(actions.build(view, other, farm)).toBeNull();
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('building never uses the player\'s credits', () => {
      landAt(home);
      giveCredits(game.getPlayer(), 50000, game.getMoney());
      const before = game.getPlayer().getBalance();
      while (actions.build(view, home, { type: 'Factory', product: 'flour' }));
      expect(game.getPlayer().getBalance()).toBe(before);
      expect(company.getBalance()).toBeGreaterThanOrEqual(0);
    });

    test('buying needs the ship there, the cash, and a world for sale', () => {
      const haven = game.findStellarObject(5);
      giveCredits(company, askingPrice(game, haven), game.getMoney());
      expect(actions.buyWorld(view, haven)).toBeNull();
      landAt(haven);
      expect(actions.buyWorld(view, haven)).toEqual(expect.objectContaining({ type: 'bought', worldId: 5 }));
      expect(haven.owner).toBe(company.name);

      landAt(game.findStellarObject(1)); // neutral territory (D-165)
      giveCredits(company, 200000, game.getMoney());
      expect(actions.buyWorld(view, game.findStellarObject(1))).toBeNull();
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('borrowing and repaying work from anywhere, and refusals do nothing', () => {
      expect(actions.borrow(view, 5000)).toEqual({ type: 'borrowed', companyName: company.name, cashChange: 5000 });
      expect(actions.borrow(view, 10000000)).toBeNull();
      expect(actions.repay(view, 9000)).toEqual({ type: 'repaid', companyName: company.name, cashChange: -5000 });
      expect(actions.repay(view, 100)).toBeNull();
    });
  });

  describe('holding worlds (M4.1c)', () => {
    const strategy = STRATEGIES[DEFAULT_STRATEGY];
    let haven;

    beforeEach(() => {
      haven = game.findStellarObject(5);
      rival.explore(3);
    });

    /** Give the company Haven, and a week in which it earned `net` a day there with nothing worth building. */
    const ownHaven = (net) => {
      transferWorld(game, haven, company);
      rival.memory.plans = { [haven.id]: { day: 0, plan: null } };
      for (let day = 1; day <= 7; day++) {
        company.ledger.recordDay({ day, cash: 0, netWorth: 0, interest: 0, administration: 0,
          worlds: { [haven.id]: { revenue: net, upkeep: 0, inputs: 0, buildings: {} } } });
      }
      landAt(haven);
    };

    test('selling needs the ship there and another world to keep', () => {
      transferWorld(game, haven, company);
      expect(actions.sellWorld(view, haven)).toBeNull();
      landAt(haven);
      const cash = company.getBalance();
      const event = actions.sellWorld(view, haven);
      expect(event).toEqual({ type: 'sold', companyName: company.name, worldId: haven.id, price: company.getBalance() - cash,
        cashChange: company.getBalance() - cash });
      expect(haven.owner).toBe('Independent');
      landAt(home);
      expect(actions.sellWorld(view, home)).toBeNull();
    });

    test('a world that loses more than selling it would is sold, and one that earns its keep is not', () => {
      ownHaven(200);
      expect(strategy.visit(view, haven).map(({ type }) => type)).not.toContain('sold');
      transferWorld(game, haven, null);
      delete rival.memory.visits[haven.id];
      ownHaven(-3000);
      expect(strategy.visit(view, haven)).toEqual([expect.objectContaining({ type: 'sold', worldId: haven.id })]);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('a world that can\'t earn what it adds to the administration is not bought', () => {
      giveCredits(company, 200000, game.getMoney());
      rival.memory.plans = { [haven.id]: { day: 0, plan: { product: 'bread', builds: [], cost: 100, gain: 1000 } } };
      const goal = () => strategy.chooseDestination(view);
      expect(goal()).toEqual({ systemId: 3, worldId: haven.id });
      view.game = createRivalGame({ holdings: { administrationRate: 0.1 } });
      const other = getRivalState(view.game).rivals[0];
      Object.assign(view, { rival: other, company: view.game.findCorporation(other.companyName) });
      giveCredits(view.company, 200000, view.game.getMoney());
      other.explore(3);
      other.memory.plans = rival.memory.plans;
      expect(goal()).not.toEqual(expect.objectContaining({ worldId: haven.id }));
    });
  });

  describe('the chain builder', () => {
    const strategy = STRATEGIES.chain_builder;

    /** Make the rival's plans for every world it may plan now. */
    const planAll = () => { for (let day = 0; day < 6; day++) strategy.manage(view); };

    test('goes home and builds the plan that pays best, keeping its buffer and its debt limit', () => {
      strategy.manage(view);
      const { plan } = rival.memory.plans[home.id];
      expect(plan.gain).toBeGreaterThan(0);
      expect(strategy.chooseDestination(view)).toEqual({ systemId: home.location, worldId: home.id });
      landAt(home);
      const built = strategy.visit(view, home).filter(({ type }) => type === 'built');
      expect(built.map(({ buildingType }) => buildingType)).toEqual(plan.builds.map(({ type }) => type));
      expect(company.getBalance()).toBeGreaterThanOrEqual(rival.traits.cashBuffer);
      expect(bank.describeCredit(game, company).owedShare).toBeLessThanOrEqual(rival.traits.maxDebtShare);
      expect(rival.memory.plans[home.id]).toBeUndefined(); // plans again from what stands there now
    });

    test('plans only on its turn, and a plan lasts planDays', () => {
      strategy.manage({ ...view, mayPlan: false });
      expect(rival.memory.plans).toEqual({});
      strategy.manage(view);
      const planned = rival.memory.plans[home.id];
      strategy.manage(view);
      expect(rival.memory.plans[home.id]).toBe(planned);
      game.setTicks(28 * 10);
      strategy.manage(view);
      expect(rival.memory.plans[home.id].day).toBe(28);
    });

    test('goes home even with no plan, and then stays away from it until planDays have passed', () => {
      expect(strategy.chooseDestination(view)).toEqual({ systemId: home.location, worldId: home.id });
      landAt(home);
      strategy.visit(view, home);
      expect(strategy.chooseDestination(view)).not.toEqual(expect.objectContaining({ worldId: home.id }));
      game.setTicks(28 * 10);
      expect(strategy.chooseDestination(view)).toEqual({ systemId: home.location, worldId: home.id });
    });

    test('with no room at home, buys a world it has explored, counting it toward the loan (D-160)', () => {
      company.stellarObjects.forEach(id => { game.findStellarObject(id).buildingLimit = 1; });
      giveCredits(company, 60000, game.getMoney());
      rival.explore(3);
      planAll();
      expect(strategy.chooseDestination(view)).toEqual({ systemId: 3, worldId: 5 });
      const haven = game.findStellarObject(5);
      landAt(haven);
      const events = strategy.visit(view, haven);
      expect(events.map(({ type }) => type)).toEqual(expect.arrayContaining(['bought', 'built']));
      expect(company.getBalance()).toBeGreaterThanOrEqual(rival.traits.cashBuffer);
      expect(company.stellarObjects).toContain(5);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('never plans for a world it has not explored', () => {
      home.buildingLimit = 1;
      planAll();
      expect(rival.hasExplored(3)).toBe(false);
      expect(Object.keys(rival.memory.plans)).not.toContain('5');
    });

    test('with nothing that pays and its worlds seen, explores (D-188)', () => {
      home.buildingLimit = 1;
      planAll();
      landAt(home);
      strategy.visit(view, home);
      expect(strategy.chooseDestination(view)).toEqual({ systemId: 3, worldId: null });
    });

    test('refuses a plan slower than its patience', () => {
      strategy.manage(view);
      rival.traits.maxPaybackDays = 1;
      rival.memory.visits = { [home.id]: 0 };
      expect(strategy.chooseDestination(view)).not.toEqual(expect.objectContaining({ worldId: home.id }));
    });

    test('mothballs a building that only loses money when it looks in', () => {
      landAt(home);
      for (let day = 0; day < 40; day++) game.findCorporation(company.name).ledger.recordDay({ day, cash: 0, netWorth: 0,
        interest: 0, worlds: { [home.id]: { buildings: { 1: { net: -35 } } } } });
      setMarketStock(home, 'wheat', 100000);
      const events = strategy.visit(view, home);
      expect(events).toEqual([expect.objectContaining({ type: 'mothballed', buildingId: 1, cashChange: 0 })]);
      expect(home.buildings.get(1).mothballed).toBe(true);
    });

    test('a rival saved by M4.1a, without taste, patience or memory, plays on', () => {
      const data = JSON.parse(JSON.stringify(rival.toJSON()));
      delete data.memory;
      data.traits = { cashBuffer: 2000, maxDebtShare: 0.3 };
      view.rival = Rival.fromJSON(data);
      strategy.manage(view);
      expect(strategy.chooseDestination(view)).toEqual({ systemId: home.location, worldId: home.id });
    });

    test('pays its loan down with cash above its buffer', () => {
      actions.borrow(view, 5000);
      const [event] = strategy.manage(view);
      expect(event).toEqual(expect.objectContaining({ type: 'repaid', cashChange: -5000 }));
      expect(strategy.manage(view)).toEqual([]);
    });

    test('borrows back up to its buffer, so its factories never stop for want of cash', () => {
      game.getMoney().transfer(company, game.getGalaxy(), company.getBalance() - 200, 'construction');
      rival.traits.maxDebtShare = 0;
      expect(strategy.manage(view)).toContainEqual(expect.objectContaining({ type: 'borrowed' }));
      expect(company.getBalance()).toBe(rival.traits.cashBuffer);
    });

    test('rivals playing the same way differ', () => {
      const stream = getRivalState(game).random.stream('traits');
      const first = strategy.createTraits(stream, game.getInternals());
      expect(strategy.createTraits(stream, game.getInternals())).not.toEqual(first);
      expect(first.cashBuffer).toBeGreaterThanOrEqual(1500);
      expect(first.maxDebtShare).toBeLessThan(0.4);
      expect(Object.keys(first.taste)).toEqual(expect.arrayContaining(['bread', 'furniture', 'jewelry']));
    });
  });

  describe('the daily step', () => {
    test('rivals take turns to plan, one a day', () => {
      const state = getRivalState(game);
      const second = new Rival(company.name, { traits: rival.traits });
      state.rivals.push(second);
      const planned = [];
      const spy = jest.spyOn(STRATEGIES[DEFAULT_STRATEGY], 'manage')
        .mockImplementation(({ rival: who, mayPlan }) => { if (mayPlan) planned.push(state.rivals.indexOf(who)); return []; });
      try {
        [1, 2, 3].forEach(day => runRivalsStep({ game, day, report: {} }));
      } finally {
        spy.mockRestore();
      }
      expect(planned).toEqual([1, 0, 1]);
    });

    test('a strategy hears when the ship leaves a world for the next', () => {
      landAt(home);
      rival.destination = { systemId: 3, worldId: 5 };
      const depart = jest.spyOn(STRATEGIES[DEFAULT_STRATEGY], 'depart').mockReturnValue([{ type: 'loaded', cashChange: 0 }]);
      try {
        expect(runRivalDay(view, 1)).toContainEqual({ type: 'loaded', cashChange: 0 });
        expect(depart).toHaveBeenCalledWith(view, home);
      } finally {
        depart.mockRestore();
      }
    });

    test('a long jump takes more than a day, and nothing is built before the ship lands', () => {
      game.getUniverse().systems.find(({ id }) => id === 1).connections = { 2: 15 };
      const report = {};
      runRivalsStep({ game, day: 1, report });
      expect(report.rivals).toEqual([]);
      expect(rival).toEqual(expect.objectContaining({ location: 1, travelTicks: 10 }));
      runRivalsStep({ game, day: 2, report });
      expect(rival.memory.visits).toHaveProperty(String(home.id));
      expect(report.rivals.some(({ type }) => type === 'built')).toBe(true);
    });

    test('a strategy that never settles can\'t hang the day', () => {
      const spy = jest.spyOn(STRATEGIES[DEFAULT_STRATEGY], 'chooseDestination')
        .mockReturnValue({ systemId: 1, worldId: null });
      try {
        expect(runRivalDay(view, 10)).toEqual([]);
      } finally {
        spy.mockRestore();
      }
    });

    test('a strategy the game does not know plays the default one', () => {
      rival.strategy = 'gone';
      expect(() => runRivalDay(view, 10)).not.toThrow();
    });

    test('a rival whose company is gone leaves the game', () => {
      transferWorld(game, home, null);
      game.setCorporations(game.getCorporations().filter(other => other !== company));
      const report = {};
      runRivalsStep({ game, day: 1, report });
      expect(getRivalState(game).rivals).toEqual([]);
      expect(report.rivals).toEqual([]);
    });

    test('the player hears nothing of what rivals do', () => {
      const { notices, days } = game.advanceTicks(140, 'wait');
      expect(days.flatMap(({ rivals }) => rivals).some(({ type }) => type === 'built')).toBe(true);
      expect(home.buildings.list().length).toBeGreaterThan(1);
      expect(notices).toEqual([]);
      expect(days.flatMap(({ alerts }) => alerts).every(({ companyName }) => companyName !== company.name)).toBe(true);
      expect(days.flatMap(({ weekly }) => weekly).map(({ companyName }) => companyName)).not.toContain(company.name);
      expect(game.auditMoney().balanced).toBe(true);
    });
  });

  describe('saving', () => {
    test('a rival comes back as it was', () => {
      rival.destination = { systemId: 2, worldId: 4 };
      rival.travelTicks = 7;
      const restored = Rival.fromJSON(JSON.parse(JSON.stringify(rival.toJSON())));
      expect(restored).toBeInstanceOf(Rival);
      expect(restored).toEqual(rival);
    });

    test('a loaded game goes on exactly as the one that was saved', () => {
      game.advanceTicks(95, 'wait');
      const loaded = loadGame(JSON.parse(JSON.stringify(getSaveData(game))));
      expect(getRivalState(loaded).rivals).toHaveLength(1);
      game.advanceTicks(205, 'wait');
      loaded.advanceTicks(205, 'wait');
      const state = saved => JSON.parse(JSON.stringify(getSaveData(saved)));
      expect(state(loaded).rivalry).toEqual(state(game).rivalry);
      expect(state(loaded).corporations).toEqual(state(game).corporations);
    });

    test('a save from before rivals loads without any', () => {
      const save = JSON.parse(JSON.stringify(getSaveData(createTestGame())));
      delete save.rivalry;
      expect(getRivalState(loadGame(save)).rivals).toEqual([]);
    });
  });
});
