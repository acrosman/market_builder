const { loadContent } = require('../contentCache');
const {
  DEFAULT_MONEY_TUNING,
  getMoneyTuning,
  demandScale,
  healthyWallet,
  walletFactor
} = require('./wallets');
const { Money, REASONS } = require('./money');
const { Reserve } = require('./reserve');
const { StellarObject } = require('../stellarObject');

const stellarObjects = loadContent('stellarObjects', 'data/default/en-us');

/**
 * A real world with an exact population and wallet.
 * @param {number} population - People.
 * @param {number} wallet - Credits in its wallet.
 * @returns {StellarObject} The world.
 * @example
 * const world = createWorld(1e9, 20000);
 */
function createWorld(population, wallet) {
  const world = new StellarObject(1, 'Planet', 'Earth-like', 2, stellarObjects.Planet, 'Testworld');
  world.population.current = population;
  if (wallet > 0) new Money().endow(world, wallet, REASONS.OPENING_BALANCE);
  return world;
}

describe('money tuning', () => {
  test('the shipped game_internals.json matches the code defaults and documents every key', () => {
    const internals = loadContent('game_internals', 'data');
    expect(getMoneyTuning(internals)).toEqual(DEFAULT_MONEY_TUNING);
    expect(internals.money.comment).toEqual(expect.objectContaining({
      bankReserves: expect.any(String),
      galaxyReserves: expect.any(String),
      walletPerDemandScale: expect.any(String),
      walletFullPriceShare: expect.any(String)
    }));
  });

  test('starts the bank at 500k and the galaxy at 5M (D-39)', () => {
    expect(DEFAULT_MONEY_TUNING.bankReserves).toBe(500000);
    expect(DEFAULT_MONEY_TUNING.galaxyReserves).toBe(5000000);
  });

  test('falls back to the defaults key by key', () => {
    expect(getMoneyTuning()).toEqual(DEFAULT_MONEY_TUNING);
    expect(getMoneyTuning({ money: { bankReserves: 1.5, galaxyReserves: -1, walletPerDemandScale: 'x', walletFullPriceShare: 1.5 } }))
      .toEqual(DEFAULT_MONEY_TUNING);
    expect(getMoneyTuning({ money: { bankReserves: 0, walletFullPriceShare: 1 } }))
      .toEqual({ ...DEFAULT_MONEY_TUNING, bankReserves: 0, walletFullPriceShare: 1 });
  });
});

describe('demandScale', () => {
  test('is log10(population) - 4, and never below 0', () => {
    expect(demandScale(1e9)).toBeCloseTo(5);
    expect(demandScale(4e10)).toBeCloseTo(6.602, 3);
    expect(demandScale(10000)).toBe(0);
    expect(demandScale(500)).toBe(0);
    expect(demandScale(0)).toBe(0);
    expect(demandScale(undefined)).toBe(0);
  });
});

describe('healthyWallet', () => {
  test('is 8,000 credits per point of demand scale, in whole credits', () => {
    expect(healthyWallet({ population: { current: 1e9 } })).toBe(40000);
    expect(healthyWallet({ population: { current: 4e10 } })).toBe(52816);
    expect(healthyWallet({ population: { current: 50000 } })).toBe(Math.round(8000 * (Math.log10(50000) - 4)));
    expect(healthyWallet({ population: { current: 1e9 } }, { money: { walletPerDemandScale: 1000 } })).toBe(5000);
    expect(healthyWallet({})).toBe(0);
  });
});

describe('walletFactor (D-40)', () => {
  test('pays full price while the wallet holds at least half its healthy size', () => {
    expect(walletFactor(createWorld(1e9, 40000))).toBe(1);
    expect(walletFactor(createWorld(1e9, 20000))).toBe(1);
    expect(walletFactor(createWorld(1e9, 90000))).toBe(1);
  });

  test('falls linearly below half, to nothing at empty', () => {
    expect(walletFactor(createWorld(1e9, 10000))).toBeCloseTo(0.5);
    expect(walletFactor(createWorld(1e9, 2000))).toBeCloseTo(0.1);
    expect(walletFactor(createWorld(1e9, 0))).toBe(0);
  });

  test('worlds too small for a healthy size pay full price while they have any money', () => {
    expect(walletFactor(createWorld(5000, 10))).toBe(1);
    expect(walletFactor(createWorld(5000, 0))).toBe(0);
  });

  test('a bare object with no wallet pays full price, and the factor is never above 1', () => {
    expect(walletFactor({ population: { current: 1e9 } })).toBe(1);
    const reserve = new Reserve('not a world');
    new Money().endow(reserve, 5, REASONS.OPENING_BALANCE);
    expect(walletFactor(reserve)).toBe(1);
  });

  test('respects a tuned full-price share', () => {
    const internals = { money: { walletFullPriceShare: 1 } };
    expect(walletFactor(createWorld(1e9, 20000), internals)).toBeCloseTo(0.5);
  });
});
