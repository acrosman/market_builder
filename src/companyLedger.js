/**
 * A company's recent books (M1.10): its last week of days, where the current week started, and which warnings it has
 * had lately. The company dashboard and the weekly summary read it; it is saved with the company, so a save made in the
 * middle of a week keeps that week. It records what happened and moves no money.
 *
 * A day is `{ day, cash, netWorth, interest, worlds }`, `worlds` by world id: `{ revenue, stockRevenue, upkeep, inputs,
 * buildings }`, `buildings` by building id (see `recordOfBuilding()` in src/economy/companyReports.js).
 */
const { DAYS_PER_WEEK } = require('./time/calendar');
const { cloneData, toPlainData, restoreFields } = require('./serialization');

class CompanyLedger {
  /**
   * Start with nothing recorded.
   * @example
   * const ledger = new CompanyLedger();
   */
  constructor() {
    this.days = [];
    this.weekStart = null;
    this.lastWeekStart = null;
    this.alerts = {};
  }

  /**
   * The recorded days, oldest first, at most a week of them.
   * @returns {Object[]} Copies.
   * @example
   * company.ledger.getDays().at(-1).cash;
   */
  getDays() {
    return cloneData(this.days);
  }

  /**
   * Record a day that just ended, dropping the oldest beyond a week. A ledger with no week open (an older save)
   * opens one at the day's figures.
   * @param {Object} record - The day.
   * @returns {void}
   * @example
   * company.ledger.recordDay({ day: 3, cash: 9000, netWorth: 58000, interest: 0, worlds: {} });
   */
  recordDay(record) {
    this.days = [...this.days, cloneData(record)].slice(-DAYS_PER_WEEK);
    if (!this.weekStart) {
      this.startWeek(record);
    }
  }

  /**
   * Set the figures the current week is measured against. The week before keeps its own.
   * @param {{cash: number, netWorth: number}} figures - Whole credits.
   * @returns {void}
   * @example
   * company.ledger.startWeek({ cash: 10000, netWorth: 58000 });
   */
  startWeek({ cash, netWorth }) {
    this.lastWeekStart = this.weekStart;
    this.weekStart = { cash, netWorth };
  }

  /**
   * What the company had when the current week started.
   * @returns {{cash: number, netWorth: number}|null} Null before the first day of a game that never opened a week.
   * @example
   * const { cash } = company.ledger.getWeekStart();
   */
  getWeekStart() {
    return this.weekStart ? { ...this.weekStart } : null;
  }

  /**
   * What the company had when the week before this one started.
   * @returns {{cash: number, netWorth: number}|null} Null in the first week, and in saves from before M4.2 until a week ends.
   * @example
   * const { netWorth } = company.ledger.getLastWeekStart();
   */
  getLastWeekStart() {
    return this.lastWeekStart ? { ...this.lastWeekStart } : null;
  }

  /**
   * Note the warnings true on a day, and tell which are new. One that comes and goes (a full market that sells a few
   * units) is new again only after a week without it.
   * @param {number} day - The day that just ended.
   * @param {string[]} keys - The warnings true that day, such as 'market_full:3:wheat'.
   * @returns {string[]} The new ones.
   * @example
   * company.ledger.noteAlerts(12, ['low_cash']); // ['low_cash'], then [] on day 13
   */
  noteAlerts(day, keys) {
    const recent = Object.fromEntries(Object.entries(this.alerts).filter(([, last]) => day - last <= DAYS_PER_WEEK));
    const fresh = keys.filter(key => !(key in recent));
    keys.forEach((key) => { recent[key] = day; });
    this.alerts = recent;
    return fresh;
  }

  /**
   * Serialize for a save file.
   * @returns {Object} Plain data.
   * @example
   * const data = company.ledger.toJSON();
   */
  toJSON() {
    return toPlainData(this);
  }

  /**
   * Rebuild from saved data.
   * @param {Object} [data] - From `toJSON()`; missing in saves from before M1.10, which start empty.
   * @returns {CompanyLedger} The ledger.
   * @example
   * const ledger = CompanyLedger.fromJSON(data.ledger);
   */
  static fromJSON(data) {
    return restoreFields(new CompanyLedger(), data);
  }
}

module.exports = { CompanyLedger };
