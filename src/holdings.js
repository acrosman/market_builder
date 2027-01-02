/**
 * What it takes to hold worlds (M4.1c, D-198 to D-203), so that owning one is never free:
 *
 * - **Administration**: each week a company pays for every world beyond its home world. Each costs `administrationRate` x the number
 *   of such worlds x its full value, so the bill grows with the square of their number. The people there are paid.
 * - **Neglect**: a world with fewer than one building running for every `slotsPerBuilding` slots loses `neglectLoss` of its value a
 *   week, once it has been held for `graceWeeks`. Used again, or given up, it recovers. The home world is not spared.
 *
 * A world's `condition` is the share of its full value it is still worth. Administration is charged on the full value, so neglect
 * never makes a world cheaper to hold. Tuning is the `holdings` block of `data/game_internals.json`.
 */
const { runningBuildings } = require('./buildings');
const { REASONS } = require('./economy/money');
const { ensureHomeWorld } = require('./ownership');
const { DAYS_PER_WEEK, daysPassed } = require('./time/calendar');

/** Used when `game_internals.json` has no usable `holdings` block. Keep in step with that file. */
const DEFAULT_HOLDINGS_TUNING = Object.freeze({
  administrationRate: 0.005,
  slotsPerBuilding: 7,
  neglectLoss: 0.08,
  graceWeeks: 8,
  lowestCondition: 0.2,
  recovery: 0.05,
  saleWalletShare: 0.5
});

/**
 * Read the holdings tuning block, falling back to the defaults key by key.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{administrationRate: number, slotsPerBuilding: number, neglectLoss: number, graceWeeks: number, lowestCondition: number,
 *   recovery: number, saleWalletShare: number}} Holdings tuning.
 * @example
 * getHoldingsTuning(game.getInternals()).administrationRate; // 0.005
 */
function getHoldingsTuning(internals = {}) {
  const block = internals?.holdings || {};
  const pick = (key, valid) => (valid(block[key]) ? block[key] : DEFAULT_HOLDINGS_TUNING[key]);
  const isShare = value => Number.isFinite(value) && value >= 0 && value <= 1;
  return {
    administrationRate: pick('administrationRate', isShare),
    slotsPerBuilding: pick('slotsPerBuilding', value => Number.isFinite(value) && value > 0),
    neglectLoss: pick('neglectLoss', isShare),
    graceWeeks: pick('graceWeeks', value => Number.isInteger(value) && value >= 0),
    lowestCondition: pick('lowestCondition', isShare),
    recovery: pick('recovery', isShare),
    saleWalletShare: pick('saleWalletShare', isShare)
  };
}

/**
 * The worlds a company pays administration for: all but its home world.
 * @param {Object} game - The game.
 * @param {Object} company - Corporation.
 * @returns {Object[]} Stellar objects.
 * @example
 * outposts(game, company).length; // 2 with three worlds
 */
function outposts(game, company) {
  return company.stellarObjects.filter(id => id !== company.getHomeWorldId())
    .map(id => game.findStellarObject(id)).filter(Boolean);
}

/**
 * What a set of worlds beyond the home world costs in a week.
 * @param {Object[]} worlds - From `outposts()`, or the set a company would have after a purchase or a sale.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {{total: number, bills: {world: Object, amount: number}[]}} Whole credits, in all and for each world.
 * @example
 * administrationOf([...outposts(game, company), world], internals).total; // 1340 for two Farm Worlds
 */
function administrationOf(worlds, internals = {}) {
  const { administrationRate } = getHoldingsTuning(internals);
  const bills = worlds.map(world => ({ world, amount: Math.round(world.getFullValue() * administrationRate * worlds.length) }));
  return { total: bills.reduce((sum, { amount }) => sum + amount, 0), bills };
}

/**
 * The buildings a world needs running so as not to be neglected.
 * @param {Object} world - Stellar object.
 * @param {Object} [internals={}] - Parsed `game_internals.json`.
 * @returns {number} At least 1, or 0 where nothing can be built.
 * @example
 * requiredBuildings(farmWorld, internals); // 5 of its 36 slots
 */
function requiredBuildings(world, internals = {}) {
  const limit = world.buildingLimit || 0;
  return limit > 0 ? Math.max(1, Math.floor(limit / getHoldingsTuning(internals).slotsPerBuilding)) : 0;
}

/**
 * How well a company's world is looked after. Buildings under construction count as running, mothballed ones don't.
 * @param {Object} game - The game.
 * @param {Object} world - A world a company owns.
 * @returns {{status: ('fine'|'grace'|'neglected'|'recovering'), running: number, required: number, daysHeld: number, daysLeft: number,
 *   percent: number}} `grace` is too few buildings with `daysLeft` still to go before it counts; `percent` is the share of its full
 *   value it is worth.
 * @example
 * describeCare(game, home); // { status: 'grace', running: 1, required: 5, daysHeld: 14, daysLeft: 42, percent: 100 }
 */
function describeCare(game, world) {
  const internals = game.getInternals();
  const required = requiredBuildings(world, internals);
  const running = runningBuildings(world).length + world.buildings.queued().length;
  const today = daysPassed(game);
  const daysHeld = today - (world.ownedSince ?? today);
  const daysLeft = Math.max(0, (getHoldingsTuning(internals).graceWeeks * DAYS_PER_WEEK) - daysHeld);
  let status = world.condition < 1 ? 'recovering' : 'fine';
  if (running < required) status = daysLeft > 0 ? 'grace' : 'neglected';
  return { status, running, required, daysHeld, daysLeft, percent: Math.round(world.condition * 100) };
}

/**
 * Move a world's condition on by a week.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @param {boolean} owned - Whether a company owns it; one nobody owns recovers.
 * @returns {void}
 * @example
 * ageWorld(game, world, true);
 */
function ageWorld(game, world, owned) {
  const { neglectLoss, graceWeeks, lowestCondition, recovery } = getHoldingsTuning(game.getInternals());
  const care = owned ? describeCare(game, world) : null;
  // The day it starts to count is also the day it is first warned about: nothing is lost before the next week's end.
  if (care?.status === 'neglected' && care.daysHeld > graceWeeks * DAYS_PER_WEEK) {
    world.setCondition(Math.min(world.condition, Math.max(lowestCondition, world.condition * (1 - neglectLoss))));
  } else if (world.condition < 1) {
    world.setCondition(Math.min(1, world.condition + recovery));
  }
}

/**
 * The daily cycle's holdings step: on the last day of a week, every world gains or loses condition, then every company pays for
 * its worlds beyond the home world, overdrawing if it must. Runs after the week's values are set and before interest.
 * @param {Object} context - Daily cycle context.
 * @param {Object} context.game - The game.
 * @param {Object} context.report - The day's report, added to: `holdings`, one `{ companyName, worldId, worldName, amount,
 *   isPlayer }` for each world paid for.
 * @returns {void}
 * @example
 * runHoldingsStep({ game, day: 7, report, tuning });
 */
function runHoldingsStep({ game, report }) {
  report.holdings = [];
  if (!report.weekEnded) return;
  const today = daysPassed(game);
  const ownerOf = new Map(game.getCorporations().flatMap(company => company.stellarObjects.map(id => [id, company])));
  for (const world of game.getUniverse().stellarObjects) {
    const owned = ownerOf.has(world.id);
    // A world from a save made before M4.1c: its grace starts now.
    if (owned && world.ownedSince === null) world.setOwnedSince(today);
    ageWorld(game, world, owned);
  }

  const playerCompanies = new Set(game.getPlayer()?.getOwnedCorporations?.(game.getCorporations()) || []);
  for (const company of game.getCorporations()) {
    ensureHomeWorld(game, company);
    for (const { world, amount } of administrationOf(outposts(game, company), game.getInternals()).bills) {
      if (amount <= 0) continue;
      // Where nobody lives there is no one to pay, and credits put there would never come back out.
      const receiver = world.population?.current > 0 ? world : game.getGalaxy();
      game.getMoney().transfer(company, receiver, amount, REASONS.ADMINISTRATION, { allowOverdraft: true });
      report.holdings.push({ companyName: company.name, worldId: world.id, worldName: world.name, amount,
        isPlayer: playerCompanies.has(company) });
    }
  }
}

module.exports = {
  DEFAULT_HOLDINGS_TUNING,
  getHoldingsTuning,
  outposts,
  administrationOf,
  requiredBuildings,
  describeCare,
  runHoldingsStep
};
