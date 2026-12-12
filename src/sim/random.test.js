const { createSeededRandom, withRandom } = require('./random');

describe('harness random source (M1.6)', () => {
  test('the same seed gives the same sequence, in [0, 1), and another seed a different one', () => {
    const first = createSeededRandom(42);
    const again = createSeededRandom(42);
    const other = createSeededRandom(43);
    const a = Array.from({ length: 100 }, () => first());
    expect(Array.from({ length: 100 }, () => again())).toEqual(a);
    expect(Array.from({ length: 100 }, () => other())).not.toEqual(a);
    expect(a.every((value) => value >= 0 && value < 1)).toBe(true);
    expect(a[0]).toBe(0.6011037519201636);
  });

  test('a seed that is not a number is treated as 0', () => {
    expect(createSeededRandom(Number.NaN)()).toBe(createSeededRandom(0)());
  });

  test('withRandom swaps Math.random for the work and restores it, even when the work throws', () => {
    const original = Math.random;
    expect(withRandom(() => 0.5, () => Math.random())).toBe(0.5);
    expect(Math.random).toBe(original);
    expect(() => withRandom(() => 0.5, () => { throw new Error('boom'); })).toThrow('boom');
    expect(Math.random).toBe(original);
  });
});
