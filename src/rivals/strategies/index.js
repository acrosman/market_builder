/**
 * The ways a rival can play (D-185). To add one, write a module with the same four parts and list it here:
 * - `id`: its key in `STRATEGIES`, saved with each rival
 * - `createTraits(stream, internals)`: what makes this rival differ from others playing the same way
 * - `manage(view)`: once a day, for what can be done from anywhere (borrowing, repaying). Returns events
 * - `chooseDestination(view)`: where to go next, `{ systemId, worldId }` (`worldId` null to only visit the system),
 *   or null to stay put
 * - `visit(view, world)`: act at the world the ship has reached. Returns events
 *
 * `view` is `{ game, rival, company, random }`, `random` being the rivals' stream for decisions. Act only through
 * `../actions.js`, which holds rivals to the player's rules.
 */
const chainBuilder = require('./chainBuilder');

/** Strategies by id. */
const STRATEGIES = Object.freeze({ [chainBuilder.id]: chainBuilder });

/** What a new rival plays. */
const DEFAULT_STRATEGY = chainBuilder.id;

module.exports = { STRATEGIES, DEFAULT_STRATEGY };
