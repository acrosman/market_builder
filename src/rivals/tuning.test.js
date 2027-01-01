const { DEFAULT_RIVAL_TUNING, getRivalTuning, normalizeRivalCount } = require('./tuning');

describe('rival tuning (M4.1)', () => {
  test('falls back to the defaults for what is missing or invalid', () => {
    expect(getRivalTuning()).toEqual({ ...DEFAULT_RIVAL_TUNING, cashBuffer: [1500, 3000], maxDebtShare: [0.25, 0.4] });
    const tuning = getRivalTuning({ rivals: { count: -1, maxCount: 2.5, cashBuffer: [3, 1], maxDebtShare: [0.1, 1.5] } });
    expect(tuning).toEqual(getRivalTuning());
    expect(getRivalTuning({ rivals: { count: 9, maxCount: 4, cashBuffer: [1, 2] } })).toEqual(
      expect.objectContaining({ count: 4, maxCount: 4, cashBuffer: [1, 2] }));
  });

  test.each([[undefined, 3], ['', 3], [NaN, 3], ['two', 3], [0, 0], ['2', 2], [2.9, 2], [-4, 0], [50, 6]])(
    'a count of %p becomes %p', (value, expected) => {
      expect(normalizeRivalCount(value)).toBe(expected);
    });
});
