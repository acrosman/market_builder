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

describe('recirculation (M1.4, D-53)', () => {
  test('tuning: the shipped file matches the defaults, and bad values fall back key by key', () => {
    expect(getRecirculationTuning(loadInternals())).toEqual(DEFAULT_RECIRCULATION_TUNING);
    expect(getRecirculationTuning({ recirculation: { rate: 2, galaxyGrowthPerDay: 0 } }))
      .toEqual({ rate: DEFAULT_RECIRCULATION_TUNING.rate, galaxyGrowthPerDay: 0 });
    expect(getRecirculationTuning({ recirculation: { rate: 0.5, galaxyGrowthPerDay: 2.5 } }))
      .toEqual({ rate: 0.5, galaxyGrowthPerDay: DEFAULT_RECIRCULATION_TUNING.galaxyGrowthPerDay });
  });

  test('splitByWeight hands out exactly the amount, leftovers to the largest remainders', () => {
    expect(splitByWeight(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(splitByWeight(100, [3, 1])).toEqual([75, 25]);
    expect(splitByWeight(7, [0, 2, 5])).toEqual([0, 2, 5]);
    expect(splitByWeight(0, [1, 2])).toEqual([0, 0]);
    expect(splitByWeight(5, [0, 0])).toEqual([0, 0]);
  });

  test('the galaxy is endowed its daily growth and pays the surplus over its target to worlds', () => {
    const game = createTestGame();
    const money = game.getMoney();
    const endowedBefore = money.getTotalEndowed();
    const worlds = game.getUniverse().stellarObjects;
    const walletsBefore = worlds.map((world) => world.getBalance());

    // The galaxy starts at its target, so only today's 2,000 is surplus: 10% of it is paid out.
    const result = runRecirculation(optionsFor(game));

    expect(result).toEqual({ growth: 2000, paid: 200, collected: 0 });
    expect(money.getTotalEndowed()).toBe(endowedBefore + 2000);
    expect(money.endowedByReason[REASONS.GALAXY_GROWTH]).toBe(2000);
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
    const game = createTestGame({ recirculation: { rate: 1, galaxyGrowthPerDay: 0 } });
    const money = game.getMoney();
    const terra = game.findStellarObject(1);
    // Move 10,000 of the galaxy's reserves to the bank: the galaxy is 10,000 short.
    money.transfer(game.getGalaxy(), game.getBank(), 10000, REASONS.LOAN_REPAYMENT);
    money.transfer(terra, game.getBank(), terra.getBalance(), REASONS.DRIFT);

    const result = runRecirculation(optionsFor(game));

    expect(result.growth).toBe(0);
    expect(result.paid).toBe(0);
    expect(result.collected).toBeGreaterThan(0);
    expect(result.collected).toBeLessThanOrEqual(10000);
    expect(terra.getBalance()).toBe(0);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('at its target with no growth, or with no worlds to share with, nothing moves', () => {
    const game = createTestGame({ recirculation: { rate: 0.1, galaxyGrowthPerDay: 0 } });
    expect(runRecirculation(optionsFor(game))).toEqual({ growth: 0, paid: 0, collected: 0 });
    expect(runRecirculation({ ...optionsFor(createTestGame()), worlds: [] }))
      .toEqual({ growth: 2000, paid: 0, collected: 0 });
  });
});
