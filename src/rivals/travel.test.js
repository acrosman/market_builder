const { Rival } = require('./rival');
const { routesFrom, nextLeg, takeLeg } = require('./travel');
const { createTestUniverse } = require('../testFixtures');

describe('rival travel (M4.1, D-183)', () => {
  const universe = createTestUniverse(); // 1 -3- 2 -5- 3

  test('routes cost what the player pays and agree with the jump planner', () => {
    const routes = routesFrom(universe, 1);
    expect(routes.get(1)).toEqual({ ticks: 0, next: null });
    expect(routes.get(3)).toEqual({ ticks: 8, next: 2 });
    expect(routes.get(3).ticks).toBe(universe.findShortestPath(1, 3).cost);
  });

  test('takes the cheapest way, not the fewest jumps', () => {
    const detour = { systems: [
      { id: 1, connections: { 2: 2, 3: 20 } }, { id: 2, connections: { 1: 2, 3: 4 } }, { id: 3, connections: { 1: 20, 2: 4 } }
    ] };
    expect(routesFrom(detour, 1).get(3)).toEqual({ ticks: 6, next: 2 });
  });

  test('a trip takes off, jumps, lands, and explores what it passes', () => {
    const rival = new Rival('Vega Works');
    rival.at = 1;
    rival.destination = { systemId: 3, worldId: 3 };
    const legs = [];
    for (let leg = nextLeg(universe, rival); leg.type !== 'done'; leg = nextLeg(universe, rival)) {
      legs.push([leg.type, leg.ticks]);
      takeLeg(rival, leg);
    }
    expect(legs).toEqual([['takeoff', 1], ['jump', 3], ['jump', 5], ['arrive', 1]]);
    expect(rival).toEqual(expect.objectContaining({ location: 3, at: 3, exploredSystems: [1, 2, 3] }));
  });

  test('a trip to a system alone ends in space; one with no route has no leg', () => {
    const rival = new Rival('Vega Works');
    rival.destination = { systemId: 1, worldId: null };
    expect(nextLeg(universe, rival).type).toBe('done');
    rival.destination = { systemId: 99, worldId: null };
    expect(nextLeg(universe, rival)).toBeNull();
  });
});
