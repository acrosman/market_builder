const { SETTLE_DAYS, MEASURE_DAYS, settledWorldNet, estimateNewBuilding, estimateSwitch } = require('./estimates');
const { grantBuilding } = require('../construction');
const { getSaveData } = require('../persistence');
const { createTestGame, giveCredits } = require('../testFixtures');

describe('estimates (M1.10, D-148)', () => {
  /**
   * A started game with its home world and company.
   * @returns {{game: Object, world: Object, company: Object}} The parts.
   * @example
   * const { game, world, company } = start();
   */
  function start() {
    const game = createTestGame();
    return { game, world: game.findStellarObject(3), company: game.getPlayer().corporation };
  }

  /**
   * What the real game's home world nets a day over the measured days, after the settling ones.
   * @param {Object} parts - From `start()`.
   * @returns {number} Credits a day.
   * @example
   * const net = playedNet(start());
   */
  function playedNet({ game, world }) {
    let sum = 0;
    for (let day = 1; day <= SETTLE_DAYS + MEASURE_DAYS; day++) {
      const report = game.advanceTime({ mode: 'days', days: 1 }).days[0];
      const summary = report.worlds.find(({ worldId }) => worldId === world.id);
      if (day > SETTLE_DAYS) sum += summary.revenue - summary.upkeep - summary.inputs;
    }
    return sum / MEASURE_DAYS;
  }

  test('changes nothing in the game, and gives the same answer twice', () => {
    const { game, world, company } = start();
    const before = JSON.stringify(getSaveData(game));
    const first = estimateNewBuilding(game, world, company, 'Factory', 'bread');
    estimateSwitch(game, world, company, 1, 'cotton');
    const clean = text => text.replace(/"(timestamp|savedAt|savedDate)":"[^"]*"/g, '');
    expect(clean(JSON.stringify(getSaveData(game)))).toBe(clean(before));
    expect(estimateNewBuilding(game, world, company, 'Factory', 'bread')).toBe(first);
    expect(game.auditMoney().balanced).toBe(true);
  });

  test('comes close to what the game goes on to pay', () => {
    const parts = start();
    grantBuilding(parts.world, 'Factory', parts.game.getBuildingsData(), parts.game.getRecipes());
    parts.world.buildings.setProduct(parts.world.buildings.list().at(-1).id, 'flour');
    giveCredits(parts.company, 50000, parts.game.getMoney());
    const estimated = settledWorldNet(parts.game, parts.world, parts.company);
    const played = playedNet(parts);
    expect(Math.abs(estimated - played)).toBeLessThan(Math.max(15, Math.abs(played) * 0.15));
  });

  test('a switch to what a building already makes changes nothing; a cash reserve doesn\'t lower an estimate', () => {
    const { game, world, company } = start();
    expect(estimateSwitch(game, world, company, 1, 'wheat')).toBe(0);
    const rich = estimateNewBuilding(game, world, company, 'Factory', 'bread');
    company.setFactoryCashReserve(1e9); // Far above its cash: in play, nothing would be bought
    expect(estimateNewBuilding(game, world, company, 'Factory', 'bread')).toBe(rich);
  });

  test('counts a building under construction as finished', () => {
    const { game, world, company } = start();
    const alone = settledWorldNet(game, world, company);
    world.buildings.enqueue('Factory', { label: 'Factory', ticks: 50, product: 'flour' });
    expect(settledWorldNet(game, world, company)).not.toBe(alone);
    expect(world.buildings.queued()).toHaveLength(1);
  });

  test('counts how far a building\'s own output would push galaxy prices (M2.5)', () => {
    const estimate = (strength) => {
      const game = createTestGame({ priceIndex: { strength } });
      const world = game.findStellarObject(3);
      Object.assign(world.marketState.inventory, { flour: 400, bread: 300, water: 500, yeast: 500 }); // Stock starts random
      const before = game.getPriceIndex().toJSON();
      const perDay = estimateNewBuilding(game, world, game.getPlayer().corporation, 'Factory', 'bread');
      expect(game.getPriceIndex().toJSON()).toEqual(before);
      return perDay;
    };
    expect(estimate(2)).toBeLessThan(estimate(0));
  });
});
