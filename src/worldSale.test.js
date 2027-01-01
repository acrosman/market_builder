const { quoteSale, sellWorld, getSaleOffer, sellWorldAtCurrentObject } = require('./worldSale');
const { askingPrice } = require('./acquisition');
const bank = require('./bank');
const { grantBuilding } = require('./construction');
const { REASONS } = require('./economy/money');
const { transferWorld } = require('./ownership');
const { getRivalState } = require('./rivals/state');
const { createRivalGame, giveCredits, landPlayerAt } = require('./testFixtures');

describe('selling worlds to their people (M4.1c)', () => {
  let game;
  let company;
  let home;
  let haven;

  /** Leave a world's people holding an amount. */
  const setWallet = (world, amount) => {
    const change = amount - world.getBalance();
    if (change > 0) game.getMoney().transfer(game.getGalaxy(), world, change, REASONS.RECIRCULATION);
    if (change < 0) game.getMoney().transfer(world, game.getGalaxy(), -change, REASONS.RECIRCULATION);
  };
  const sell = (offer, changes = {}) => sellWorldAtCurrentObject(game, { worldId: offer.worldId, agreedPrice: offer.price, ...changes });

  beforeEach(() => {
    game = createRivalGame();
    getRivalState(game).rivals = []; // its worlds are wanted, not a rival that might buy them first
    company = game.getPlayer().corporation;
    home = game.findStellarObject(company.getHomeWorldId());
    haven = game.findStellarObject(5);
    transferWorld(game, haven, company);
    landPlayerAt(game, haven.id);
  });

  test('the people pay the full price, buildings included, up to half of what they hold (D-202)', () => {
    grantBuilding(haven, 'Mine', game.getBuildingsData(), game.getRecipes());
    const worth = askingPrice(game, haven);
    expect(worth).toBeGreaterThan(haven.value);
    setWallet(haven, 30001);
    expect(quoteSale(game, company, haven)).toMatchObject({ worth, price: 15000, buildings: 1, newHome: null });
    setWallet(haven, 400000);
    expect(quoteSale(game, company, haven).price).toBe(worth);
  });

  test('sells on the terms shown: the money moves, the world is independent, its goods are lost', () => {
    company.addStock(haven.id, 'wheat', 40);
    const cash = company.getBalance();
    const offer = getSaleOffer(game);
    expect(offer).toMatchObject({ success: true, worldId: haven.id, worldName: haven.name, companyName: company.name, stock: 40,
      toBank: 0, newHome: null, walletPercent: 50 });
    expect(offer.administration).toEqual({ before: Math.round(haven.getFullValue() * 0.005), after: 0 });
    expect(JSON.parse(JSON.stringify(offer))).toEqual(offer);

    expect(sell(offer)).toEqual({ success: true, worldName: haven.name, companyName: company.name, price: offer.price, toBank: 0, newHome: null });
    expect(company.getBalance()).toBe(cash + offer.price);
    expect(haven.owner).toBe('Independent');
    expect(company.stellarObjects).toEqual([home.id]);
    expect(company.getStockAt(haven.id)).toEqual({});
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('people with nothing, or nobody at all, pay nothing, and the world can be abandoned', () => {
    setWallet(haven, 0);
    expect(quoteSale(game, company, haven).price).toBe(0);
    setWallet(haven, 5000);
    haven.population.current = 0;
    const cash = company.getBalance();
    const offer = getSaleOffer(game);
    expect(offer.price).toBe(0);
    expect(sell(offer)).toMatchObject({ success: true, price: 0 });
    expect([company.getBalance(), haven.owner]).toEqual([cash, 'Independent']);
  });

  test('a loan doesn\'t take the money, unless the company missed its last payment', () => {
    bank.borrow(game, company, 12000);
    expect(quoteSale(game, company, haven).toBank).toBe(0);
    company.setMissedPayment(true);
    setWallet(haven, 40000);
    const cash = company.getBalance();
    expect(quoteSale(game, company, haven)).toMatchObject({ price: 20000, toBank: 12000, debtAfter: 0 });
    expect(sellWorld(game, company, haven)).toMatchObject({ success: true, cashChange: 8000 });
    expect([company.getOutstandingDebt(), company.getBalance()]).toEqual([0, cash + 8000]);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('an overdraft is filled before the bank is paid', () => {
    bank.borrow(game, company, 12000);
    company.setMissedPayment(true);
    setWallet(haven, 10000);
    game.getMoney().transfer(company, game.getGalaxy(), company.getBalance() + 3000, REASONS.UPKEEP, { allowOverdraft: true });
    expect(quoteSale(game, company, haven)).toMatchObject({ price: 5000, toBank: 2000 });
    sellWorld(game, company, haven);
    expect([company.getBalance(), company.getOutstandingDebt()]).toEqual([0, 10000]);
  });

  test('a missed payment is one week\'s end with cash below zero, and the next good one clears it', () => {
    game.getMoney().transfer(company, game.getGalaxy(), company.getBalance() + 5000, REASONS.UPKEEP, { allowOverdraft: true });
    game.advanceTicks(70, 'wait');
    expect(company.hasMissedPayment()).toBe(true);
    giveCredits(company, 50000, game.getMoney());
    game.advanceTicks(70, 'wait');
    expect(company.hasMissedPayment()).toBe(false);
  });

  test('selling the home world moves home to the most valuable world left (D-204)', () => {
    const waypoint = game.findStellarObject(2);
    transferWorld(game, waypoint, company);
    landPlayerAt(game, home.id);
    const offer = getSaleOffer(game);
    expect(offer.newHome).toBe(haven.name);
    expect(offer.administration.after).toBe(Math.round(waypoint.getFullValue() * 0.005));
    expect(sell(offer)).toMatchObject({ success: true, newHome: haven.name });
    expect(company.getHomeWorldId()).toBe(haven.id);
  });

  test('the limit shown is the one the company has afterwards', () => {
    company.addStock(haven.id, 'wheat', 40);
    const { limitAfter } = getSaleOffer(game);
    sellWorld(game, company, haven);
    expect(bank.describeCredit(game, company).limit).toBe(limitAfter);
  });

  test('is refused in space, for another company\'s world, for the last world, and without agreed terms', () => {
    const offer = getSaleOffer(game);
    expect(sellWorldAtCurrentObject(game)).toEqual({ success: false, reason: 'Confirm the price before selling.' });
    expect(sell(offer, { worldId: home.id }).success).toBe(false);
    expect(sell(offer, { agreedPrice: offer.price + 1 })).toMatchObject({ success: false, changed: true, offer: { price: offer.price } });
    expect(haven.owner).toBe(company.name);

    landPlayerAt(game, 4);
    expect(getSaleOffer(game).reason).toBe('Your company does not own Orchard.');
    expect(sellWorld(game, company, game.findStellarObject(4))).toEqual({ success: false, reason: 'not_owned' });
    game.getPlayer().landedOn = null;
    expect(getSaleOffer(game).reason).toBe('You must be docked or landed at a world to sell it.');

    transferWorld(game, haven, null);
    landPlayerAt(game, home.id);
    expect(getSaleOffer(game).reason).toBe(`${home.name} is the last world ${company.name} has. A company must keep one.`);
    expect(sellWorld(game, company, home)).toEqual({ success: false, reason: 'last_world' });
  });
});
