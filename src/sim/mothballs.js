/**
 * Mothballing buildings during a harness run (M3.3). The harness has no ship, so nobody has to be there.
 */

/**
 * Set up the mothballing a run is to do.
 * @param {{game: Object, company: Object, homeWorld: Object}} scenario - From `createScenario()`.
 * @param {{type: string, day: number, world?: string}[]} mothballs - Building types, the day at whose start to mothball
 *   every finished one, and the class of the company's world they are on (the home world by default).
 * @returns {{beforeDay: Function}} `beforeDay(day)` mothballs what is due; it throws when there is nothing to mothball.
 * @example
 * createMothballer(scenario, [{ type: 'Farm', day: 30 }]).beforeDay(30);
 */
function createMothballer({ game, company, homeWorld }, mothballs) {
  const beforeDay = (today) => {
    for (const { type, world: className } of mothballs.filter(({ day }) => day === today)) {
      const world = className
        ? game.getUniverse().stellarObjects.find(candidate => candidate.className === className && candidate.owner === company.name)
        : homeWorld;
      const due = (world?.buildings.list() || []).filter(instance => instance.type === type);
      if (due.length === 0) {
        throw new Error(`No finished ${type} to mothball${className ? ` on a ${className}` : ''} on day ${today}`);
      }
      due.forEach(({ id }) => world.buildings.setMothballed(id, true));
    }
  };
  return { beforeDay };
}

module.exports = { createMothballer };
