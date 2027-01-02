const { CompanyLedger } = require('./companyLedger');

describe('CompanyLedger (M1.10)', () => {
  const day = (number, cash = 1000) => ({ day: number, cash, netWorth: cash * 5, interest: 0, worlds: {} });

  test('keeps the last seven days, as copies', () => {
    const ledger = new CompanyLedger();
    for (let number = 1; number <= 9; number++) ledger.recordDay(day(number));
    expect(ledger.getDays().map(entry => entry.day)).toEqual([3, 4, 5, 6, 7, 8, 9]);
    ledger.getDays()[0].cash = 0;
    expect(ledger.getDays()[0].cash).toBe(1000);
  });

  test('a ledger with no week open starts one at its first day; an open week stays', () => {
    const ledger = new CompanyLedger();
    expect(ledger.getWeekStart()).toBeNull();
    ledger.recordDay(day(3, 900));
    expect(ledger.getWeekStart()).toEqual({ cash: 900, netWorth: 4500 });
    ledger.recordDay(day(4, 1200));
    expect(ledger.getWeekStart()).toEqual({ cash: 900, netWorth: 4500 });
  });

  test('starting a week keeps where the last one started (M4.2)', () => {
    const ledger = new CompanyLedger();
    ledger.startWeek({ cash: 1, netWorth: 10 });
    expect(ledger.getLastWeekStart()).toBeNull();
    ledger.startWeek({ cash: 2, netWorth: 20 });
    expect(ledger.getLastWeekStart()).toEqual({ cash: 1, netWorth: 10 });
    ledger.getLastWeekStart().cash = 99;
    expect(ledger.getLastWeekStart().cash).toBe(1);
    expect(CompanyLedger.fromJSON(JSON.parse(JSON.stringify(ledger))).getLastWeekStart()).toEqual({ cash: 1, netWorth: 10 });
  });

  test('a warning is new once, stays quiet while it lasts or flickers, and is new again after a week without it', () => {
    const ledger = new CompanyLedger();
    expect(ledger.noteAlerts(1, ['low_cash'])).toEqual(['low_cash']);
    expect(ledger.noteAlerts(2, ['low_cash', 'market_full:3:wheat'])).toEqual(['market_full:3:wheat']);
    expect(ledger.noteAlerts(3, [])).toEqual([]);
    expect(ledger.noteAlerts(9, ['low_cash'])).toEqual([]);
    expect(ledger.noteAlerts(17, ['low_cash'])).toEqual(['low_cash']);
  });

  test('survives a save, and a save without one starts empty', () => {
    const ledger = new CompanyLedger();
    ledger.recordDay(day(5));
    ledger.noteAlerts(5, ['low_cash']);
    const loaded = CompanyLedger.fromJSON(JSON.parse(JSON.stringify(ledger)));
    expect(loaded).toEqual(ledger);
    expect(loaded.noteAlerts(6, ['low_cash'])).toEqual([]);
    expect(CompanyLedger.fromJSON(undefined)).toEqual(new CompanyLedger());
  });
});
