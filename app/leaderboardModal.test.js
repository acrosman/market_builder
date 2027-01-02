const modalManager = require('./modalManager');
const gameHelpers = require('./gameHelpers');
const { setupModalDom, createModalTestContext, createMessageResolver, createAppFileFetch } = require('./testFixtures');

describe('leaderboardModal (M4.2)', () => {
  const vega = { rank: 1, companyName: 'Vega Works', netWorth: 331000, change: 12400, isPlayer: false };
  const own = { rank: 2, companyName: 'Acme', netWorth: 73000, change: -450, isPlayer: true };
  const when = { dayOfWeek: 3, week: 8, worldName: 'Haven', systemName: 'Alpha' };
  const isHidden = (id) => document.getElementById(id).classList.contains('hidden');
  const newsLines = () => [...document.querySelectorAll('#leaderboard-news li')].map(({ textContent }) => textContent);
  let mockApi;
  let messages;

  beforeEach(() => {
    setupModalDom();
    let mockContext;
    ({ mockApi, mockContext } = createModalTestContext());
    messages = createMessageResolver();
    mockContext.resolveMessageText.mockImplementation(messages.resolve);
    window.gameHelpers = gameHelpers;
    global.fetch = createAppFileFetch();
    modalManager.init(mockContext);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    document.body.innerHTML = '';
    delete window.gameHelpers;
  });

  test('lists the companies with the player\'s marked, and says when there is no news', async () => {
    mockApi.invoke.mockResolvedValue({ success: true, companies: [vega, own], news: [] });
    await modalManager.openLeaderboardModal();
    expect(mockApi.invoke).toHaveBeenCalledWith('get-leaderboard');
    expect(document.getElementById('modal-title').textContent).toBe('Leaderboard');
    const rows = [...document.querySelectorAll('#leaderboard-companies tr')];
    expect(rows.map(row => [...row.cells].map(({ textContent }) => textContent))).toEqual([
      ['1', 'Vega Works', '331,000', '+12,400'],
      ['2', 'Acme (yours)', '73,000', gameHelpers.formatSigned(-450)]
    ]);
    expect(rows.map(row => row.classList.contains('leaderboard-own'))).toEqual([false, true]);
    expect(rows.map(row => row.querySelector('.leaderboard-change').classList.contains('is-loss'))).toEqual([false, true]);
    expect([isHidden('leaderboard-content'), isHidden('leaderboard-news-none'), isHidden('leaderboard-message')]).toEqual([false, false, true]);
    expect(messages.missingKeys).toEqual([]);
  });

  test('tells each kind of news in a line, in the order given', async () => {
    const rival = { companyName: 'Vega Works', isPlayer: false, ...when };
    mockApi.invoke.mockResolvedValue({
      success: true,
      companies: [vega],
      news: [
        { ...rival, type: 'bought' },
        { ...rival, type: 'sold' },
        { ...rival, type: 'abandoned' },
        { ...rival, type: 'world_seized', companyName: 'Acme', isPlayer: true },
        { ...rival, type: 'company_dissolved', worldName: null, systemName: null }
      ]
    });
    await modalManager.openLeaderboardModal();
    expect(newsLines()).toEqual([
      'Day 3, Week 8: Vega Works bought Haven in Alpha.',
      'Day 3, Week 8: Vega Works sold Haven in Alpha to its people.',
      'Day 3, Week 8: Vega Works abandoned Haven in Alpha.',
      'Day 3, Week 8: the bank seized Haven in Alpha from Acme (yours).',
      'Day 3, Week 8: Vega Works could not pay its debt and was dissolved.'
    ]);
    expect(isHidden('leaderboard-news-none')).toBe(true);
    expect(messages.missingKeys).toEqual([]);
  });

  test('shows why there is nothing to show', async () => {
    jest.spyOn(gameHelpers, 'logClientError').mockImplementation(() => {});
    mockApi.invoke.mockResolvedValue({ success: false, reason: 'No active game' });
    await modalManager.openLeaderboardModal();
    expect(document.getElementById('leaderboard-message').textContent).toBe('No active game');
    expect([isHidden('leaderboard-message'), isHidden('leaderboard-content')]).toEqual([false, true]);

    mockApi.invoke.mockRejectedValue(new Error('gone'));
    await modalManager.openLeaderboardModal();
    expect(document.getElementById('leaderboard-message').textContent).toBe('The leaderboard is not available.');
    expect(gameHelpers.logClientError).toHaveBeenCalled();
  });
});
