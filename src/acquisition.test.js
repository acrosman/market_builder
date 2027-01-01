const { askingPrice, quoteWorld, purchaseWorld, getWorldOffer, buyWorldAtCurrentObject } = require('./acquisition');
const bank = require('./bank');
const { grantBuilding } = require('./construction');
const { REASONS } = require('./economy/money');
const { createBuildingPricer } = require('./companyValue');
const { Corporation } = require('./corporation');
const { Game } = require('./game');
const { createTestGame, landAtWorldForSale, landPlayerAt } = require('./testFixtures');

describe('buying worlds (M3.1)', () => {
  let game;
  let player;
  let company;
  let world;

  const netWorth = (using = game) => using.getPlayer().corporation
    .calculateTotalValue(using.getUniverse(), {}, using.getStockPricer(), createBuildingPricer(using));
  const endow = (holder, amount) => game.getMoney().endow(holder, amount, REASONS.OPENING_BALANCE);
  const confirm = (offer, changes = {}) => buyWorldAtCurrentObject(game,
    { worldId: offer.worldId, agreedPrice: offer.price, agreedLoan: offer.borrows, ...changes });

  beforeEach(() => {
    game = createTestGame();
    player = game.getPlayer();
    company = player.corporation;
    world = landAtWorldForSale(game);
  });

  test('costs its value and its buildings, which net worth then counts, so buying changes no net worth', () => {
    grantBuilding(world, 'Mine', game.getBuildingsData(), game.getRecipes());
    endow(company, 100000);
    const before = netWorth();
    const wallet = world.getBalance();
    const offer = getWorldOffer(game);
    expect(offer.price).toBe(askingPrice(game, world));
    expect(offer.price).toBeGreaterThan(world.value);
    expect(offer).toMatchObject({ companyPays: offer.price, investorPays: 0, borrows: 0, short: 0, affordable: true, reason: null });

    expect(confirm(offer)).toEqual({ success: true, worldName: world.name, companyName: company.name, price: offer.price, borrows: 0 });
    expect(world.owner).toBe(company.name);
    expect(company.stellarObjects).toContain(world.id);
    expect(world.getBalance()).toBe(wallet + offer.price);
    expect(netWorth()).toBe(before);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('pays from the company, then the player, then a loan against the world itself (D-160)', () => {
    const cash = company.getBalance();
    const own = player.getBalance();
    const offer = getWorldOffer(game);
    expect(offer).toMatchObject({ companyPays: cash, investorPays: own, borrows: offer.price - cash - own, affordable: true, cashAfter: 0 });
    // More than the line allows without the new world behind it.
    expect(offer.borrows).toBeGreaterThan(bank.describeCredit(game, company).available);
    expect(offer.reserveWarning).toEqual({ reserve: 1000, cashAfter: 0 });

    expect(confirm(offer).success).toBe(true);
    expect(company.getOutstandingDebt()).toBe(offer.borrows);
    const { debt, available, rating, weeklyInterest } = bank.describeCredit(game, company);
    expect(offer).toMatchObject({ debtAfter: debt, creditAfter: available, rating, weeklyInterest });
    expect(player.getBalance()).toBe(0);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('is refused when even the bank can\'t cover it, and nothing changes', () => {
    game.getMoney().transfer(company, game.getGalaxy(), company.getBalance(), REASONS.UPKEEP);
    bank.borrow(game, company, bank.describeCredit(game, company).available);
    game.getMoney().transfer(company, game.getGalaxy(), company.getBalance(), REASONS.UPKEEP);
    const offer = getWorldOffer(game);
    expect(offer).toMatchObject({ success: true, affordable: false, reserveWarning: null });
    expect(offer.reason).toContain(offer.short.toLocaleString('en-US'));
    expect(confirm(offer)).toEqual({ success: false, reason: offer.reason });
    expect(purchaseWorld(game, company, world, player)).toMatchObject({ success: false, reason: 'short' });
    expect(world.owner).toBe('Independent');
  });

  test('a bank with little left lends only that', () => {
    game.getMoney().transfer(game.getBank(), game.getGalaxy(), game.getBank().getBalance() - 500, REASONS.INTEREST);
    expect(quoteWorld(game, company, world, player).borrows).toBe(500);
  });

  test('needs the ship there, a company, and a world nobody owns', () => {
    player.landedOn = null;
    expect(getWorldOffer(game)).toEqual({ success: false, reason: 'You must be docked or landed at a world to buy it.' });
    player.landedOn = company.getHomeWorldId();
    expect(getWorldOffer(game).reason).toBe(`${company.name} owns this world. It is not for sale.`);
    expect(purchaseWorld(game, company, game.getCurrentLocalObject())).toEqual({ success: false, reason: 'not_for_sale' });
    player.landedOn = world.id;
    player.corporation = null;
    expect(getWorldOffer(game).reason).toBe('You need a company to buy a world.');
  });

  test('the starting system is neutral territory, for the player and any other company (D-165)', () => {
    world.location = 1;
    landPlayerAt(game, world.id);
    endow(company, 100000);
    expect(getWorldOffer(game)).toEqual({ success: false, reason: `${world.name} is neutral territory. No company can own it.` });
    expect(buyWorldAtCurrentObject(game, { worldId: world.id, agreedPrice: 100000 }).success).toBe(false);
    const rival = new Corporation('Rival Co', 'Competition');
    game.addCorporation(rival);
    endow(rival, 100000);
    expect(purchaseWorld(game, rival, world)).toEqual({ success: false, reason: 'not_for_sale' });
    expect(world.owner).toBe('Independent');
    expect(rival.getBalance()).toBe(100000);
  });

  test('says what administration will cost and what the world needs (M4.1c)', () => {
    endow(company, 100000);
    const offer = getWorldOffer(game);
    expect(offer).toMatchObject({ administration: { before: 0, after: Math.round(world.value * 0.005) }, buildingsNeeded: 4, graceWeeks: 8 });
    const newcomer = new Corporation('Rival Co', 'Competition');
    game.addCorporation(newcomer);
    expect(quoteWorld(game, newcomer, world).administration).toEqual({ before: 0, after: 0 });
  });

  test('nothing is bought on terms the player didn\'t see', () => {
    const offer = getWorldOffer(game);
    for (const changes of [{ worldId: 999 }, { agreedPrice: undefined }, { agreedPrice: 1.5 }, { agreedLoan: 'all' }]) {
      expect(confirm(offer, changes)).toEqual({ success: false, reason: 'Confirm the price before buying.' });
    }
    expect(buyWorldAtCurrentObject(game)).toMatchObject({ success: false });
    expect(confirm(offer, { agreedPrice: offer.price - 1 })).toMatchObject({ success: false, changed: true, offer: { price: offer.price } });
    expect(confirm(offer, { agreedLoan: offer.borrows - 1 })).toMatchObject({ success: false, changed: true });
    expect(world.owner).toBe('Independent');
  });

  test('the price of a world nobody lives on goes to the galaxy, not into an empty wallet', () => {
    world.population.current = 0;
    const galaxy = game.getGalaxy().getBalance();
    const wallet = world.getBalance();
    const offer = getWorldOffer(game);
    confirm(offer);
    expect(world.getBalance()).toBe(wallet);
    expect(game.getGalaxy().getBalance()).toBe(galaxy + offer.price);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('a bought world runs for the company and survives a save', () => {
    endow(company, 100000);
    confirm(getWorldOffer(game));
    expect(game.buildBuildingAtCurrentObject('Retail Center').success).toBe(true);
    game.advanceTicks(70, 'wait');
    const loaded = Game.loadGame(JSON.parse(JSON.stringify(game.getSaveData())));
    expect(loaded.findStellarObject(world.id).owner).toBe(company.name);
    expect(loaded.getPlayer().corporation.stellarObjects).toContain(world.id);
    expect(netWorth(loaded)).toBe(netWorth());
    expect(loaded.auditMoney().balanced).toBe(true);
  });
});
