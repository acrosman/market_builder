const { getCompanyDashboard } = require('./companyDashboard');
const { companyFigures } = require('./economy/companyReports');
const { getLeaderboard, rankCompanies, visibleNews } = require('./leaderboard');
const { recordNews } = require('./news');
const { getRivalState } = require('./rivals/state');
const { createRivalGame, createTestGame, giveCredits } = require('./testFixtures');

describe('leaderboard (M4.2)', () => {
  let game;
  let company;
  let rivalName;

  beforeEach(() => {
    game = createRivalGame();
    company = game.getPlayer().corporation;
    rivalName = getRivalState(game).rivals[0].companyName;
  });

  describe('companies', () => {
    test('richest first, with the dashboard\'s figure for the player, and nothing else about a rival (D-206, D-207)', () => {
      giveCredits(game.findCorporation(rivalName), 50000, game.getMoney());
      const [first, second] = rankCompanies(game);
      expect(first).toEqual({ rank: 1, companyName: rivalName, netWorth: expect.any(Number), change: 50000, isPlayer: false });
      expect(second).toEqual({ rank: 2, companyName: company.name, netWorth: getCompanyDashboard(game, company).netWorth, change: 0, isPlayer: true });
      giveCredits(company, 90000, game.getMoney());
      expect(rankCompanies(game).map(({ companyName }) => companyName)).toEqual([company.name, rivalName]);
    });

    test('the player\'s own credits don\'t count (D-206)', () => {
      const before = rankCompanies(game).find(({ isPlayer }) => isPlayer).netWorth;
      giveCredits(game.getPlayer(), 5000, game.getMoney());
      expect(rankCompanies(game).find(({ isPlayer }) => isPlayer).netWorth).toBe(before);
    });

    test('companies worth the same share a rank', () => {
      const [a, b] = game.getCorporations();
      const gap = companyFigures(game, a).netWorth - companyFigures(game, b).netWorth;
      if (gap !== 0) giveCredits(gap > 0 ? b : a, Math.abs(gap), game.getMoney());
      expect(rankCompanies(game).map(({ rank }) => rank)).toEqual([1, 1]);
    });

    test('the change is this week\'s; as a week ends it is that week\'s, as in its summary', () => {
      const own = () => rankCompanies(game).find(({ isPlayer }) => isPlayer);
      const opening = own().netWorth;
      const { days } = game.advanceTicks(70, 'wait');
      const [summary] = days.at(-1).weekly;
      expect(own()).toMatchObject({ netWorth: summary.netWorth, change: summary.netWorthChange });
      expect(own().change).toBe(own().netWorth - opening);
      expect(getCompanyDashboard(game, company).week).toEqual({ cashChange: summary.cashChange, netWorthChange: summary.netWorthChange });

      const weekEnd = own().netWorth;
      game.advanceTicks(10, 'wait');
      expect(own().change).toBe(own().netWorth - weekEnd);
    });

    test('works with no rivals, and with no company of the player\'s', () => {
      expect(getLeaderboard(createTestGame())).toEqual({ companies: [expect.objectContaining({ rank: 1, isPlayer: true })], news: [] });
      game.setCorporations(game.getCorporations().filter(other => other !== company));
      game.getPlayer().corporation = null;
      expect(rankCompanies(game)).toEqual([expect.objectContaining({ rank: 1, companyName: rivalName, isPlayer: false })]);
    });
  });

  describe('news', () => {
    test('shows worlds in explored systems only, past news included once the player gets there (D-208, D-210)', () => {
      const haven = game.findStellarObject(5);
      game.setExploredSystems([1]);
      recordNews(game, { type: 'bought', companyName: rivalName, worldId: haven.id, day: 10 });
      expect(visibleNews(game)).toEqual([]);

      game.addExploredSystem(haven.location);
      const systemName = game.getUniverse().systems.find(({ id }) => id === haven.location).name;
      expect(visibleNews(game)).toEqual([
        { type: 'bought', companyName: rivalName, isPlayer: false, worldName: 'Haven', systemName, dayOfWeek: 3, week: 2 }
      ]);
    });

    test('a company closing shows wherever the player has been (D-212), and the newest comes first', () => {
      game.setExploredSystems([1]);
      recordNews(game, { type: 'company_dissolved', companyName: 'Vega Works', day: 7 });
      recordNews(game, { type: 'company_dissolved', companyName: 'Io Resources', day: 14 });
      expect(visibleNews(game)).toEqual([
        { type: 'company_dissolved', companyName: 'Io Resources', isPlayer: false, worldName: null, systemName: null, dayOfWeek: 7, week: 2 },
        { type: 'company_dissolved', companyName: 'Vega Works', isPlayer: false, worldName: null, systemName: null, dayOfWeek: 7, week: 1 }
      ]);
    });
  });
});
