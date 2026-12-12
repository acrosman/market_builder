const {
  DEFAULT_RECIRCULATION_TUNING,
  getRecirculationTuning,
  splitByWeight,
  runRecirculation
} = require('./recirculation');
const { REASONS } = require('./money');
const { healthyWallet } = require('./wallets');
const { createTestGame } = require('../testFixtures');
const { loadInternals } = require('../internals');

/**
 * What runRecirculation needs from a started game.
 * @param {Object} game - Started game.
 * @returns {Object} Options for runRecirculation.
 */
function optionsFor(game) {
  return {
    money: game.getMoney(),
    galaxy: game.getGalaxy(),
    worlds: game.getUniverse().stellarObjects,
    internals: game.getInternals()
  };
}

describe('recirculation (M1.4, D-53; growth moved out in M1.6)', () => {
  test('tuning: the shipped file matches the defaults, and bad values fall back key by key', () => {
    expect(getRecirculationTuning(loadInternals())).toEqual(DEFAULT_RECIRCULATION_TUNING);
    expect(getRecirculationTuning({ recirculation: { rate: 2 } })).toEqual(DEFAULT_RECIRCULATION_TUNING);
    expect(getRecirculationTuning({})).toEqual(DEFAULT_RECIRCULATION_TUNING);
    expect(getRecirculationTuning({ recirculation: { rate: 0.5 } })).toEqual({ rate: 0.5 });
  });

  test('splitByWeight hands out exactly the amount, leftovers to the largest remainders', () => {
    expect(splitByWeight(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(splitByWeight(100, [3, 1])).toEqual([75, 25]);
    expect(splitByWeight(7, [0, 2, 5])).toEqual([0, 2, 5]);
    expect(splitByWeight(0, [1, 2])).toEqual([0, 0]);
    expect(splitByWeight(5, [0, 0])).toEqual([0, 0]);
  });

  test('the galaxy pays the surplus over its target to worlds, and creates no money', () => {
    const game = createTestGame();
    const money = game.getMoney();
    const worlds = game.getUniverse().stellarObjects;
    // Drift-like income: the galaxy is 2,000 over its target; 10% of it is paid out.
    money.transfer(worlds[0], game.getGalaxy(), 2000, REASONS.DRIFT);
    const endowedBefore = money.getTotalEndowed();
    const walletsBefore = worlds.map((world) => world.getBalance());

    const result = runRecirculation(optionsFor(game));

    expect(result).toEqual({ paid: 200, collected: 0 });
    expect(money.getTotalEndowed()).toBe(endowedBefore);
    const gains = worlds.map((world, index) => world.getBalance() - walletsBefore[index]);
    expect(gains.reduce((sum, gain) => sum + gain, 0)).toBe(200);
    // Split by healthy wallet: the Farm World gets more than Earth-like Terra, and a world with no healthy
    // wallet gets nothing.
    const harvest = worlds.findIndex((world) => world.id === 3);
    const terra = worlds.findIndex((world) => world.id === 1);
    expect(gains[harvest]).toBeGreaterThan(gains[terra]);
    expect(gains[terra]).toBeGreaterThan(0);
    worlds.forEach((world, index) => {
      if (healthyWallet(world, game.getInternals()) === 0) expect(gains[index]).toBe(0);
    });
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('below its target the galaxy collects from worlds, never more than a wallet holds', () => {
    const game = createTestGame({ recirculation: { rate: 1 } });
    const money = game.getMoney();
    const terra = game.findStellarObject(1);
    // Move 10,000 of the galaxy's reserves to the bank: the galaxy is 10,000 short.
    money.transfer(game.getGalaxy(), game.getBank(), 10000, REASONS.LOAN_REPAYMENT);
    money.transfer(terra, game.getBank(), terra.getBalance(), REASONS.DRIFT);

    const result = runRecirculation(optionsFor(game));

    expect(result.paid).toBe(0);
    expect(result.collected).toBeGreaterThan(0);
    expect(result.collected).toBeLessThanOrEqual(10000);
    expect(terra.getBalance()).toBe(0);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('at its target, or with no worlds to share with, nothing moves', () => {
    const game = createTestGame({ recirculation: { rate: 0.1 } });
    expect(runRecirculation(optionsFor(game))).toEqual({ paid: 0, collected: 0 });
    const other = createTestGame();
    other.getMoney().transfer(other.findStellarObject(1), other.getGalaxy(), 500, REASONS.DRIFT);
    expect(runRecirculation({ ...optionsFor(other), worlds: [] })).toEqual({ paid: 0, collected: 0 });
  });
});
