/**
 * The ways a rival can play (D-185). To add one, write a module with these parts and list it here:
 * - `id`: its key in `STRATEGIES`, saved with each rival
 * - `createTraits(stream, internals)`: what makes this rival differ from others playing the same way
 * - `manage(view)`: once a day, for what can be done from anywhere (borrowing, repaying). Returns events
 * - `chooseDestination(view)`: where to go next, `{ systemId, worldId }` (`worldId` null to only visit the system),
 *   or null to stay put
 * - `visit(view, world)`: act at the world the ship has reached. Returns events
 * - `depart(view, world)` (may be left out): as the ship leaves a world for `view.rival.destination`. Returns events
 *
 * `view` is `{ game, rival, company, random, mayPlan }`: `random` is the rivals' stream for decisions, and `mayPlan` is true
 * one day in turn for each rival, the only days to run settled estimates in `manage()`, which are slow. Act only through
 * `../actions.js`, which holds rivals to the player's rules. Keep what must last between days in `rival.memory`, as plain
 * data. Shared parts: `../plans.js` (what to build, what loses money) and `../trading.js` (what to carry).
 */
const chainBuilder = require('./chainBuilder');

/** Strategies by id. */
const STRATEGIES = Object.freeze({ [chainBuilder.id]: chainBuilder });

/** What a new rival plays. */
const DEFAULT_STRATEGY = chainBuilder.id;

module.exports = { STRATEGIES, DEFAULT_STRATEGY };
