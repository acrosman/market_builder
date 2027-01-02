(function () {
  // Context set by modalManager.init(): api, resolveMessageText, plus the manager's shared loadModal.
  let _ctx = {};

  /**
   * Receive the shared modal context. Called by modalManager.init().
   * @param {Object} context - Shared context.
   * @param {Object} context.api - window.api IPC bridge.
   * @param {Function} context.resolveMessageText - Resolve a localized message string.
   * @param {Function} context.loadModal - modalManager.loadModal.
   * @returns {void}
   * @example
   * window.leaderboardModal.init({ api, resolveMessageText, loadModal });
   */
  function init(context) {
    _ctx = context || {};
  }

  /**
   * Name a company, saying so when it is the player's.
   * @param {{companyName: string, isPlayer: boolean}} entry - A company or a news item, from the main process.
   * @returns {Promise<string>} Text.
   * @example
   * await companyText({ companyName: 'Acme', isPlayer: true }); // 'Acme (yours)'
   */
  async function companyText({ companyName, isPlayer }) {
    return isPlayer ? _ctx.resolveMessageText('leaderboard.own_company', { companyName }) : companyName;
  }

  /**
   * Fill the ranking.
   * @param {Object[]} companies - `{ rank, companyName, netWorth, change, isPlayer }`, richest first.
   * @returns {Promise<void>}
   * @example
   * await showCompanies(state.companies);
   */
  async function showCompanies(companies) {
    const template = await window.gameHelpers.loadTemplate('./templates/leaderboard-row.html');
    const rows = [];
    for (const company of companies) {
      const holder = document.createElement('tbody');
      holder.innerHTML = template;
      const row = holder.firstElementChild;
      row.classList.toggle('leaderboard-own', company.isPlayer);
      row.querySelector('.leaderboard-rank').textContent = company.rank;
      row.querySelector('.leaderboard-company').textContent = await companyText(company);
      row.querySelector('.leaderboard-net-worth').textContent = company.netWorth.toLocaleString();
      const change = row.querySelector('.leaderboard-change');
      change.textContent = window.gameHelpers.formatSigned(company.change);
      change.classList.toggle('is-loss', company.change < 0);
      rows.push(row);
    }
    document.getElementById('leaderboard-companies').replaceChildren(...rows);
  }

  /**
   * Fill the news list, or say there is none.
   * @param {Object[]} news - `{ type, companyName, isPlayer, worldName, systemName, dayOfWeek, week }`, newest first.
   * @returns {Promise<void>}
   * @example
   * await showNews(state.news);
   */
  async function showNews(news) {
    const items = [];
    for (const entry of news) {
      const item = document.createElement('li');
      item.classList.toggle('leaderboard-own', entry.isPlayer);
      item.textContent = await _ctx.resolveMessageText(`leaderboard.news.${entry.type}`,
        { ...entry, companyName: await companyText(entry) });
      items.push(item);
    }
    document.getElementById('leaderboard-news').replaceChildren(...items);
    document.getElementById('leaderboard-news-none').classList.toggle('hidden', news.length > 0);
  }

  /**
   * Open the leaderboard window (M4.2): every company by net worth, and the news from systems the player has explored. View only.
   * @returns {Promise<void>}
   * @example
   * await window.modalManager.openLeaderboardModal();
   */
  async function openLeaderboardModal() {
    const title = await _ctx.resolveMessageText('leaderboard.modal_title');
    await _ctx.loadModal(title, './modals/leaderboard.html', async () => {
      let state;
      try {
        state = await _ctx.api.invoke('get-leaderboard');
        if (state?.success) {
          await showCompanies(state.companies);
          await showNews(state.news);
          document.getElementById('leaderboard-content').classList.remove('hidden');
          return;
        }
      } catch (error) {
        window.gameHelpers.logClientError('Error loading the leaderboard:', error);
      }
      const message = document.getElementById('leaderboard-message');
      message.textContent = state?.reason || await _ctx.resolveMessageText('leaderboard.unavailable');
      message.classList.remove('hidden');
    });
  }

  const api = { init, openLeaderboardModal };

  if (typeof window !== 'undefined') {
    window.leaderboardModal = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
