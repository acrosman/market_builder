const { loadInternals } = require('../internals');
const { DEFAULT_RIVAL_TUNING, getRivalTuning, normalizeRivalCount } = require('./tuning');

describe('rival tuning (M4.1)', () => {
  test('falls back to the defaults for what is missing or invalid', () => {
    expect(getRivalTuning()).toEqual({ ...DEFAULT_RIVAL_TUNING });
    const tuning = getRivalTuning({ rivals: { count: -1, maxCount: 2.5, cashBuffer: [3, 1], maxDebtShare: [0.1, 1.5],
      maxPaybackDays: [90], taste: 'bread', lowestLevel: 2, administrationMargin: -1, plansCompared: 0, planDays: 1.5, tradeMargin: -1, tradeWalletShare: null } });
    expect(tuning).toEqual(getRivalTuning());
    expect(getRivalTuning({ rivals: { count: 9, maxCount: 4, cashBuffer: [1, 2] } })).toEqual(
      expect.objectContaining({ count: 4, maxCount: 4, cashBuffer: [1, 2] }));
  });

  test('the shipped file has every key, and only values the reader accepts', () => {
    const { rivals } = loadInternals();
    expect(Object.keys(rivals.comment).filter(key => key !== '_block').sort()).toEqual(Object.keys(DEFAULT_RIVAL_TUNING).sort());
    expect({ ...getRivalTuning({ rivals }), comment: rivals.comment }).toEqual(rivals);
  });

  test.each([[undefined, 3], ['', 3], [NaN, 3], ['two', 3], [0, 0], ['2', 2], [2.9, 2], [-4, 0], [50, 6]])(
    'a count of %p becomes %p', (value, expected) => {
      expect(normalizeRivalCount(value)).toBe(expected);
    });
});
