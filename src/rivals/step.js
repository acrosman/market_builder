/**
 * The daily cycle's rivals step (M4.1): each rival does what it can from anywhere, then spends the day's ticks flying,
 * acting on every world it reaches. `report.rivals` holds what they did.
 */
const { getCalendarTuning } = require('../time/calendar');
const { getRivalState } = require('./state');
const { STRATEGIES, DEFAULT_STRATEGY } = require('./strategies');
const { nextLeg, takeLeg } = require('./travel');

/** The most legs one rival takes in a day, so a mistake in a strategy can't hang the clock. */
const MAX_LEGS = 50;

/**
 * One rival's day.
 * @param {Object} view - `{ game, rival, company, random, mayPlan }`, see `strategies/index.js`.
 * @param {number} ticks - Ticks in the day.
 * @returns {Object[]} Events.
 * @example
 * runRivalDay(view, 10);
 */
function runRivalDay(view, ticks) {
  const { game, rival } = view;
  const strategy = STRATEGIES[rival.strategy] || STRATEGIES[DEFAULT_STRATEGY];
  const events = [...strategy.manage(view)];
  let budget = ticks + rival.travelTicks;
  let visited = null;
  rival.travelTicks = 0;

  for (let legs = 0; legs < MAX_LEGS; legs++) {
    rival.destination = rival.destination || strategy.chooseDestination(view);
    if (!rival.destination) break;
    const leg = nextLeg(game.getUniverse(), rival);
    if (leg?.type === 'done' || !leg) {
      const { worldId } = rival.destination;
      rival.destination = null;
      if (!leg || worldId === null) continue;
      if (worldId === visited) break; // Once a day is enough for a world it is staying at
      visited = worldId;
      events.push(...strategy.visit(view, game.findStellarObject(worldId)));
      continue;
    }
    if (budget < leg.ticks) {
      rival.travelTicks = budget; // Carried over: a long jump takes more than a day
      break;
    }
    budget -= leg.ticks;
    if (leg.type === 'takeoff' && strategy.depart) {
      events.push(...strategy.depart(view, game.findStellarObject(rival.at)));
    }
    takeLeg(rival, leg);
  }
  return events;
}

/**
 * Move and act every rival. One whose company has been dissolved leaves the game.
 * @param {Object} context - Daily cycle context.
 * @param {Object} context.game - The game.
 * @param {number} context.day - The day that just ended.
 * @param {Object} context.report - The day's report, added to: `rivals`.
 * @returns {void}
 * @example
 * runRivalsStep({ game, day: 3, report });
 */
function runRivalsStep({ game, day, report }) {
  const state = getRivalState(game);
  const { ticksPerDay } = getCalendarTuning(game.getInternals());
  state.rivals = state.rivals.filter(rival => game.findCorporation(rival.companyName));
  const turn = day % Math.max(1, state.rivals.length); // Estimates are slow, so one rival a day makes them
  report.rivals = state.rivals.flatMap((rival, index) => runRivalDay({
    game,
    rival,
    company: game.findCorporation(rival.companyName),
    random: state.random.stream('decisions'),
    mayPlan: index === turn
  }, ticksPerDay));
}

module.exports = { runRivalsStep, runRivalDay };
