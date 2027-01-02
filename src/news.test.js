const { NEWS_TYPES, MAX_NEWS, getNews, recordNews, runNewsStep, renameInNews } = require('./news');
const { getWorldOffer, buyWorldAtCurrentObject } = require('./acquisition');
const { REASONS } = require('./economy/money');
const { transferWorld } = require('./ownership');
const { getSaveData, loadGame } = require('./persistence');
const actions = require('./rivals/actions');
const { getRivalState } = require('./rivals/state');
const { SOLVENCY_EVENTS } = require('./solvency');
const { getSaleOffer, sellWorldAtCurrentObject } = require('./worldSale');
const { createRivalGame, giveCredits, landPlayerAt } = require('./testFixtures');

describe('news (M4.2)', () => {
  let game;
  let company;
  let haven;

  beforeEach(() => {
    game = createRivalGame();
    company = game.getPlayer().corporation;
    haven = game.findStellarObject(5);
  });

  test('the bank\'s events are known here by the names the bank gives them', () => {
    expect([NEWS_TYPES.SEIZED, NEWS_TYPES.DISSOLVED]).toEqual([SOLVENCY_EVENTS.WORLD_SEIZED, SOLVENCY_EVENTS.DISSOLVED]);
  });

  test('a new game has none, and what it gives out is a copy', () => {
    expect(getNews(game)).toEqual([]);
    recordNews(game, { type: 'bought', companyName: 'Vega Works', worldId: 5 });
    getNews(game)[0].companyName = 'Changed';
    expect(getNews(game)).toEqual([{ type: 'bought', day: 1, companyName: 'Vega Works', isPlayer: false, worldId: 5 }]);
  });

  test('keeps the newest items only', () => {
    for (let day = 1; day <= MAX_NEWS + 3; day++) recordNews(game, { type: 'bought', companyName: 'Vega Works', worldId: 5, day });
    expect(getNews(game)).toHaveLength(MAX_NEWS);
    expect([getNews(game)[0].day, getNews(game).at(-1).day]).toEqual([4, MAX_NEWS + 3]);
  });

  test('the daily step keeps worlds changing hands and companies closing, dated the day that ended, and nothing else', () => {
    runNewsStep({
      game,
      day: 14,
      report: {
        solvency: [
          { type: 'bank_warning', companyName: 'Vega Works', isPlayer: false },
          { type: 'world_seized', companyName: company.name, isPlayer: true, worldId: 3, credited: 400 },
          { type: 'home_moved', companyName: company.name, isPlayer: true },
          { type: 'company_dissolved', companyName: 'Vega Works', isPlayer: false, writtenOff: 90 }
        ],
        rivals: [
          { type: 'built', companyName: 'Io Resources', worldId: 4 },
          { type: 'bought', companyName: 'Io Resources', worldId: 5, cashChange: -900 },
          { type: 'sold_goods', companyName: 'Io Resources', worldId: 5 },
          { type: 'sold', companyName: 'Io Resources', worldId: 4, price: 700, cashChange: 0 },
          { type: 'sold', companyName: 'Io Resources', worldId: 5, price: 0, cashChange: 0 }
        ]
      }
    });
    const rival = { day: 14, companyName: 'Io Resources', isPlayer: false };
    expect(getNews(game)).toEqual([
      { type: 'world_seized', day: 14, companyName: company.name, isPlayer: true, worldId: 3 },
      { type: 'company_dissolved', day: 14, companyName: 'Vega Works', isPlayer: false, worldId: null },
      { ...rival, type: 'bought', worldId: 5 },
      { ...rival, type: 'sold', worldId: 4 }, // all of it went to the bank, but it was paid for
      { ...rival, type: 'abandoned', worldId: 5 }
    ]);
  });

  test('a rival\'s own sale says what it was paid, so the news can tell a sale from giving up', () => {
    const { rivals: [rival] } = getRivalState(game);
    const view = { game, rival, company: game.findCorporation(rival.companyName) };
    transferWorld(game, haven, view.company);
    rival.at = haven.id;
    const sold = actions.sellWorld(view, haven);
    expect(sold).toMatchObject({ type: 'sold', price: sold.cashChange });
    expect(sold.price).toBeGreaterThan(0);
  });

  test('the player\'s purchase and sale are news the day they happen; a refused one is not', () => {
    game.advanceTicks(10 * 8, 'wait');
    game.news = [];
    transferWorld(game, haven, null);
    landPlayerAt(game, haven.id);
    giveCredits(company, 500000, game.getMoney());
    const offer = getWorldOffer(game);
    const terms = { worldId: offer.worldId, agreedPrice: offer.price, agreedLoan: offer.borrows };
    expect(buyWorldAtCurrentObject(game, { ...terms, agreedPrice: 1 }).success).toBe(false);
    expect(getNews(game)).toEqual([]);

    expect(buyWorldAtCurrentObject(game, terms).success).toBe(true);
    expect(sellWorldAtCurrentObject(game, { worldId: haven.id, agreedPrice: getSaleOffer(game).price }).success).toBe(true);

    transferWorld(game, haven, company);
    if (haven.getBalance() > 0) game.getMoney().transfer(haven, game.getGalaxy(), haven.getBalance(), REASONS.RECIRCULATION);
    expect(sellWorldAtCurrentObject(game, { worldId: haven.id, agreedPrice: 0 }).success).toBe(true);

    const own = { day: 9, companyName: company.name, isPlayer: true, worldId: haven.id };
    expect(getNews(game)).toEqual([{ ...own, type: 'bought' }, { ...own, type: 'sold' }, { ...own, type: 'abandoned' }]);
  });

  test('a rename changes only the player\'s own items', () => {
    recordNews(game, { type: 'bought', companyName: 'Acme', isPlayer: true, worldId: 5 });
    recordNews(game, { type: 'company_dissolved', companyName: 'Acme' });
    renameInNews(game, 'Acme', 'Acme Hauling');
    expect(getNews(game).map(({ companyName }) => companyName)).toEqual(['Acme Hauling', 'Acme']);
  });

  test('comes back from a save; a save from before it loads with none', () => {
    recordNews(game, { type: 'bought', companyName: 'Vega Works', worldId: 5 });
    const saved = JSON.parse(JSON.stringify(getSaveData(game)));
    expect(getNews(loadGame(saved))).toEqual(getNews(game));
    delete saved.news;
    expect(getNews(loadGame(saved))).toEqual([]);
  });
});
