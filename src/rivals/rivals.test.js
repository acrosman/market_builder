const { getRivalState, createRivals } = require('./state');
const { runRivalsStep, runRivalDay } = require('./step');
const { STRATEGIES, DEFAULT_STRATEGY } = require('./strategies');
const actions = require('./actions');
const { Rival } = require('./rival');
const { getSaveData, loadGame } = require('../persistence');
const { transferWorld } = require('../ownership');
const { askingPrice } = require('../acquisition');
const { createRivalGame, createTestGame, giveCredits } = require('../testFixtures');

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
    view = { game, rival, company, random: getRivalState(game).random.stream('decisions') };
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

  describe('the chain builder', () => {
    const strategy = STRATEGIES.chain_builder;

    test('goes home first and builds there, keeping its buffer and its debt limit', () => {
      expect(strategy.chooseDestination(view)).toEqual({ systemId: home.location, worldId: home.id });
      landAt(home);
      const events = strategy.visit(view, home);
      expect(events.filter(({ type }) => type === 'built').length).toBeGreaterThan(1);
      expect(home.buildings.queued().map(({ product }) => product)).toContain('yeast');
      expect(company.getBalance()).toBeGreaterThanOrEqual(rival.traits.cashBuffer);
      expect(strategy.chooseDestination(view)).toBeNull(); // waits for money
    });

    test('with its worlds full, buys one it has explored, counting the world toward the loan (D-160)', () => {
      company.stellarObjects.forEach(id => { game.findStellarObject(id).buildingLimit = 1; });
      giveCredits(company, 60000, game.getMoney());
      rival.explore(3);
      expect(strategy.chooseDestination(view)).toEqual({ systemId: 3, worldId: 5 });
      const haven = game.findStellarObject(5);
      landAt(haven);
      const events = strategy.visit(view, haven);
      expect(events.map(({ type }) => type)).toContain('bought');
      expect(company.getBalance()).toBeGreaterThanOrEqual(rival.traits.cashBuffer);
      expect(company.stellarObjects).toContain(5);
    });

    test('with its worlds full and none known for sale, explores (D-188)', () => {
      home.buildingLimit = 1;
      expect(rival.hasExplored(3)).toBe(false);
      expect(strategy.chooseDestination(view)).toEqual({ systemId: 3, worldId: null });
    });

    test('pays its loan down with cash above its buffer', () => {
      actions.borrow(view, 5000);
      const [event] = strategy.manage(view);
      expect(event).toEqual(expect.objectContaining({ type: 'repaid', cashChange: -5000 }));
      expect(strategy.manage(view)).toEqual([]);
    });

    test('rivals playing the same way differ', () => {
      const stream = getRivalState(game).random.stream('traits');
      const first = strategy.createTraits(stream, game.getInternals());
      expect(strategy.createTraits(stream, game.getInternals())).not.toEqual(first);
      expect(first.cashBuffer).toBeGreaterThanOrEqual(1500);
      expect(first.maxDebtShare).toBeLessThan(0.4);
    });
  });

  describe('the daily step', () => {
    test('a long jump takes more than a day, and nothing is built before the ship lands', () => {
      game.getUniverse().systems.find(({ id }) => id === 1).connections = { 2: 15 };
      const report = {};
      runRivalsStep({ game, report });
      expect(report.rivals).toEqual([]);
      expect(rival).toEqual(expect.objectContaining({ location: 1, travelTicks: 10 }));
      runRivalsStep({ game, report });
      expect(rival.at).toBe(home.id);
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
      runRivalsStep({ game, report });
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
