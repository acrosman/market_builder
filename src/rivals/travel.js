/**
 * How a rival's ship gets around (D-183): the same ticks as the player's, spent a day at a time. A take off, dock or
 * landing costs 1 tick and a jump its route's cost. Energy isn't tracked: a Cargo Hauler holds enough for 200 jumps and
 * recharges at every dock.
 */

/**
 * Travel ticks from one system to every other.
 * @param {Object} universe - The universe.
 * @param {number} startId - System id.
 * @returns {Map<number, {ticks: number, next: (number|null)}>} By system reached: the cost, and the first jump from the
 *   start toward it (null for the start itself).
 * @example
 * routesFrom(universe, 1).get(3); // { ticks: 14, next: 2 }
 */
function routesFrom(universe, startId) {
  const systems = new Map(universe.systems.map(system => [system.id, system]));
  const found = new Map([[startId, { ticks: 0, next: null }]]);
  const open = new Set([startId]);
  while (open.size > 0) {
    let current = null;
    for (const id of open) {
      if (current === null || found.get(id).ticks < found.get(current).ticks) current = id;
    }
    open.delete(current);
    const { ticks, next } = found.get(current);
    for (const [key, cost] of Object.entries(systems.get(current)?.connections || {})) {
      const id = Number(key);
      if (!found.has(id) || ticks + cost < found.get(id).ticks) {
        found.set(id, { ticks: ticks + cost, next: next ?? id });
        open.add(id);
      }
    }
  }
  return found;
}

/**
 * The next thing the ship does on its trip.
 * @param {Object} universe - The universe.
 * @param {Object} rival - With a `destination`.
 * @returns {{type: ('takeoff'|'jump'|'arrive'|'done'), ticks: number, systemId?: number}|null} `arrive` docks or lands at
 *   the destination world, `done` means it is there (or it only wanted the system), null that there is no route.
 * @example
 * nextLeg(universe, rival); // { type: 'jump', ticks: 7, systemId: 4 }
 */
function nextLeg(universe, rival) {
  const { systemId, worldId } = rival.destination;
  if (rival.at !== null && rival.at === worldId) return { type: 'done', ticks: 0 };
  if (rival.at !== null) return { type: 'takeoff', ticks: 1 };
  if (rival.location !== systemId) {
    const route = routesFrom(universe, rival.location).get(systemId);
    if (!route) return null;
    const system = universe.systems.find(s => s.id === rival.location);
    return { type: 'jump', ticks: system.connections[route.next], systemId: route.next };
  }
  return worldId === null ? { type: 'done', ticks: 0 } : { type: 'arrive', ticks: 1 };
}

/**
 * Carry out a leg that has been paid for.
 * @param {Object} rival - The rival.
 * @param {Object} leg - From `nextLeg()`.
 * @returns {void}
 * @example
 * takeLeg(rival, { type: 'takeoff', ticks: 1 });
 */
function takeLeg(rival, leg) {
  if (leg.type === 'takeoff') {
    rival.at = null;
  } else if (leg.type === 'jump') {
    rival.moveTo(leg.systemId);
    rival.explore(leg.systemId);
  } else if (leg.type === 'arrive') {
    rival.at = rival.destination.worldId;
  }
}

module.exports = { routesFrom, nextLeg, takeLeg };
