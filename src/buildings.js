/**
 * A world's buildings (D-60, D-73): each building is an instance with its own id, product and carried
 * fractions, so two Farms on one world can grow different crops. `WorldBuildings` keeps the instances and the
 * construction queue; the rules for what may be built live in `src/construction.js`. Also here: the limits on
 * how many buildings a world, and a type, may have (D-65, D-71).
 */

const { toPlainData, restoreFields } = require('./serialization');

/**
 * Defaults for the `buildings` block of game_internals.json.
 * @type {Readonly<{limitPerDecade: number, limitFloorLog10: number}>}
 */
const DEFAULT_BUILDING_TUNING = Object.freeze({
  limitPerDecade: 4,
  limitFloorLog10: 2
});

/**
 * Read the `buildings` block of game_internals.json, key by key, falling back to the defaults for any missing
 * or invalid value.
 * @param {Object} [internals={}] - Parsed game_internals.json.
 * @returns {{limitPerDecade: number, limitFloorLog10: number}} Building tuning.
 * @example
 * const { limitPerDecade } = getBuildingTuning(game.getInternals());
 */
function getBuildingTuning(internals = {}) {
  const block = internals?.buildings || {};
  const pick = (key) => (Number.isFinite(block[key]) && block[key] >= 0 ? block[key] : DEFAULT_BUILDING_TUNING[key]);
  return {
    limitPerDecade: pick('limitPerDecade'),
    limitFloorLog10: pick('limitFloorLog10')
  };
}

/**
 * How many buildings a world may hold, built and under construction together (D-65): `limitPerDecade` for each
 * power of ten of its maximum population above 10^`limitFloorLog10`. A Farm World (8e10 people) holds 36, an
 * Ice asteroid (500) 3, a world nobody can live on none.
 * @param {number} populationLimit - The world's maximum population.
 * @param {Object} [tuning=DEFAULT_BUILDING_TUNING] - From `getBuildingTuning()`.
 * @returns {number} Whole number of buildings, 0 or more.
 * @example
 * worldBuildingLimit(8e10); // 36
 */
function worldBuildingLimit(populationLimit, tuning = DEFAULT_BUILDING_TUNING) {
  if (!(populationLimit > 0)) {
    return 0;
  }
  const decades = Math.max(0, Math.log10(populationLimit) - tuning.limitFloorLog10);
  return Math.round(tuning.limitPerDecade * decades);
}

/**
 * How many of a building type one world may hold, built and under construction together (D-71): its
 * `maxPerWorld` in buildings.json, 1 when it has none.
 * @param {Object} buildingData - Building definition from buildings.json.
 * @returns {number} Whole number, 0 or more.
 * @example
 * maxPerWorld(buildingsData.Farm); // 4
 */
function maxPerWorld(buildingData) {
  const max = buildingData?.maxPerWorld;
  return Number.isInteger(max) && max >= 0 ? max : 1;
}

/**
 * A world's finished buildings that are running: all but the mothballed ones (M3.3, D-172). Ask this for what a world
 * makes, uses, stores or sells, and `world.buildings.list()` for what stands there.
 * @param {Object} world - Stellar object.
 * @returns {Object[]} Copies of the running instances, oldest first; empty for a world without buildings.
 * @example
 * runningBuildings(homeWorld).length; // 1 while the other Farm is mothballed
 */
function runningBuildings(world) {
  const instances = typeof world?.buildings?.list === 'function' ? world.buildings.list() : [];
  return instances.filter(({ mothballed }) => !mothballed);
}

/**
 * Copy an instance or queue entry so callers can't change the stored one.
 * @param {Object} entry - Stored instance or queue entry.
 * @returns {Object} Copy, with its own `upkeepCarry` and `switchedFrom`.
 * @example
 * const farm = copyEntry(stored);
 */
function copyEntry(entry) {
  const copy = { ...entry };
  if (entry.upkeepCarry) copy.upkeepCarry = { ...entry.upkeepCarry };
  if (entry.switchedFrom) copy.switchedFrom = { ...entry.switchedFrom };
  return copy;
}

/**
 * The buildings on one world: finished instances, the construction queue, and the next id to hand out. Ids are
 * unique within the world and given when a building is queued, so it keeps its id once built.
 *
 * Instance: `{ id, type, product, outputCarry, upkeepCarry, experienceDays, switchedFrom, mothballed }` (product null for a
 * building that makes nothing; the last two are a Factory's experience, M2.6, and stay 0 and null on other
 * buildings; saves from before M2.6 lack them, so read them through src/economy/factoryExperience.js).
 * `mothballed` (M3.3) is missing in older saves, which means running. Queue entry: `{ id, type, label, product, ticksRemaining }`.
 */
class WorldBuildings {
  /**
   * Start with no buildings.
   * @example
   * const buildings = new WorldBuildings();
   */
  constructor() {
    this.instances = [];
    this.queue = [];
    this.nextId = 1;
  }

  /**
   * The finished buildings, as copies, oldest first.
   * @returns {Object[]} Instances.
   * @example
   * for (const building of world.buildings.list()) { ... }
   */
  list() {
    return this.instances.map(copyEntry);
  }

  /**
   * The buildings under construction, as copies, in the order they were queued.
   * @returns {Object[]} Queue entries.
   * @example
   * const queued = world.buildings.queued();
   */
  queued() {
    return this.queue.map(copyEntry);
  }

  /**
   * One finished building, as a copy.
   * @param {number} id - Instance id.
   * @returns {Object|null} The instance, or null when there is no finished building with that id.
   * @example
   * const farm = world.buildings.get(1);
   */
  get(id) {
    const instance = this.instances.find(entry => entry.id === id);
    return instance ? copyEntry(instance) : null;
  }

  /**
   * How many buildings of a type are built.
   * @param {string} type - Building type from buildings.json.
   * @returns {number} Count.
   * @example
   * world.buildings.countBuilt('Shield Generator');
   */
  countBuilt(type) {
    return this.instances.filter(entry => entry.type === type).length;
  }

  /**
   * How many buildings of a type are built or under construction: what the type limit counts.
   * @param {string} type - Building type from buildings.json.
   * @returns {number} Count.
   * @example
   * world.buildings.count('Farm'); // 2
   */
  count(type) {
    return this.countBuilt(type) + this.queue.filter(entry => entry.type === type).length;
  }

  /**
   * How many buildings there are, built and under construction: what the world limit counts.
   * @returns {number} Count.
   * @example
   * world.buildings.total();
   */
  total() {
    return this.instances.length + this.queue.length;
  }

  /**
   * Queue a building for construction. The caller checks the limits first.
   * @param {string} type - Building type from buildings.json.
   * @param {Object} options - Queue details.
   * @param {string} [options.label] - Display label, for the completion notice.
   * @param {number} options.ticks - Ticks until it is finished.
   * @param {string|null} [options.product=null] - What it will make.
   * @returns {Object} Copy of the queue entry, with its id.
   * @example
   * const entry = world.buildings.enqueue('Farm', { label: 'Farm', ticks: 10, product: 'cotton' });
   */
  enqueue(type, { label = type, ticks, product = null }) {
    const entry = { id: this.nextId++, type, label, product, ticksRemaining: ticks };
    this.queue.push(entry);
    return copyEntry(entry);
  }

  /**
   * Take a building off the construction queue without building it (when paying for it fails).
   * @param {number} id - Queue entry id.
   * @returns {boolean} True when it was in the queue.
   * @example
   * world.buildings.cancel(entry.id);
   */
  cancel(id) {
    const index = this.queue.findIndex(entry => entry.id === id);
    if (index < 0) {
      return false;
    }
    this.queue.splice(index, 1);
    return true;
  }

  /**
   * Add a finished building straight away, with no construction (a new company's starting buildings). The
   * caller checks the limits first.
   * @param {string} type - Building type from buildings.json.
   * @param {Object} [options={}] - Details.
   * @param {string|null} [options.product=null] - What it makes.
   * @returns {Object} Copy of the new instance.
   * @example
   * world.buildings.add('Farm', { product: 'wheat' });
   */
  add(type, { product = null } = {}) {
    return this.finish({ id: this.nextId++, type, product });
  }

  /**
   * Turn a queue entry (or a new id) into a finished instance.
   * @param {{id: number, type: string, product: (string|null)}} entry - What to finish.
   * @returns {Object} Copy of the new instance.
   * @example
   * this.finish({ id: 3, type: 'Farm', product: 'wheat' });
   */
  finish({ id, type, product }) {
    const instance = { id, type, product: product || null, outputCarry: 0, upkeepCarry: {}, experienceDays: 0,
      switchedFrom: null, mothballed: false };
    this.instances.push(instance);
    return copyEntry(instance);
  }

  /**
   * Advance construction by some ticks. Buildings whose time is up become finished instances, keeping their id.
   * @param {number} elapsed - Ticks that passed (a tick event's `delta`, never the clock).
   * @returns {Object[]} Copies of the queue entries that finished, in queue order.
   * @example
   * const finished = world.buildings.advance(1);
   */
  advance(elapsed) {
    const finished = [];
    this.queue = this.queue.filter((entry) => {
      entry.ticksRemaining -= elapsed;
      if (entry.ticksRemaining > 0) {
        return true;
      }
      this.finish(entry);
      finished.push(copyEntry(entry));
      return false;
    });
    return finished;
  }

  /**
   * Remove a finished building.
   * @param {number} id - Instance id.
   * @returns {boolean} True when it existed.
   * @example
   * world.buildings.remove(2);
   */
  remove(id) {
    const index = this.instances.findIndex(entry => entry.id === id);
    if (index < 0) {
      return false;
    }
    this.instances.splice(index, 1);
    return true;
  }

  /**
   * Set what a finished building makes. The caller checks the product is one the type can make.
   * @param {number} id - Instance id.
   * @param {string} product - Good id.
   * @returns {boolean} True when the building exists.
   * @example
   * world.buildings.setProduct(1, 'cotton');
   */
  setProduct(id, product) {
    const instance = this.instances.find(entry => entry.id === id);
    if (!instance) {
      return false;
    }
    instance.product = product;
    return true;
  }

  /**
   * Store the fractions of a unit a building has made or used but not yet traded, so whole units are traded
   * each day and nothing is lost to rounding.
   * @param {number} id - Instance id.
   * @param {Object} carries - Carries to store; a missing one is left as it is.
   * @param {number} [carries.outputCarry] - Fraction of a unit of output made but not sold.
   * @param {Object<string, number>} [carries.upkeepCarry] - Fractions of upkeep goods used but not bought.
   * @returns {void}
   * @example
   * world.buildings.setCarries(1, { outputCarry: 0.4 });
   */
  setCarries(id, { outputCarry, upkeepCarry } = {}) {
    const instance = this.instances.find(entry => entry.id === id);
    if (!instance) {
      return;
    }
    if (outputCarry !== undefined) {
      instance.outputCarry = outputCarry;
    }
    if (upkeepCarry !== undefined) {
      instance.upkeepCarry = { ...upkeepCarry };
    }
  }

  /**
   * Store a Factory's experience after its recipe is switched (D-124), from `switchedExperience()`
   * (src/economy/factoryExperience.js).
   * @param {number} id - Instance id.
   * @param {Object} experience - What to store.
   * @param {number} experience.experienceDays - Days run counted toward the recipe it is set to.
   * @param {{product: string, experienceDays: number}|null} experience.switchedFrom - What switching back restores.
   * @returns {void}
   * @example
   * world.buildings.setExperience(2, { experienceDays: 50, switchedFrom: { product: 'chemicals', experienceDays: 130 } });
   */
  setExperience(id, { experienceDays, switchedFrom }) {
    const instance = this.instances.find(entry => entry.id === id);
    if (!instance) {
      return;
    }
    instance.experienceDays = experienceDays;
    instance.switchedFrom = switchedFrom ? { ...switchedFrom } : null;
  }

  /**
   * Count a day a Factory ran toward its experience (D-123). From then on a recipe switch made before it can't be
   * undone.
   * @param {number} id - Instance id.
   * @returns {void}
   * @example
   * world.buildings.addExperienceDay(2);
   */
  addExperienceDay(id) {
    const instance = this.instances.find(entry => entry.id === id);
    if (!instance) {
      return;
    }
    instance.experienceDays = (instance.experienceDays || 0) + 1;
    instance.switchedFrom = null;
  }

  /**
   * Take a day off a mothballed Factory's experience, down to none (D-174), and off what switching back would restore.
   * @param {number} id - Instance id.
   * @returns {void}
   * @example
   * world.buildings.fadeExperienceDay(2);
   */
  fadeExperienceDay(id) {
    const instance = this.instances.find(entry => entry.id === id);
    if (!instance) {
      return;
    }
    instance.experienceDays = Math.max(0, (instance.experienceDays || 0) - 1);
    if (instance.switchedFrom) {
      const experienceDays = instance.switchedFrom.experienceDays - 1;
      instance.switchedFrom = experienceDays > 0 ? { ...instance.switchedFrom, experienceDays } : null;
    }
  }

  /**
   * Mothball a finished building, or reopen it (M3.3). The daily cycle reads it, so it counts from the next one.
   * @param {number} id - Instance id.
   * @param {boolean} mothballed - True to mothball, false to reopen.
   * @returns {boolean} True when the building exists.
   * @example
   * world.buildings.setMothballed(1, true);
   */
  setMothballed(id, mothballed) {
    const instance = this.instances.find(entry => entry.id === id);
    if (!instance) {
      return false;
    }
    instance.mothballed = Boolean(mothballed);
    return true;
  }

  /**
   * Serialize for a save file: every own field.
   * @returns {Object} Plain data.
   * @example
   * const data = world.buildings.toJSON();
   */
  toJSON() {
    return toPlainData(this);
  }

  /**
   * Rebuild from saved data.
   * @param {Object} data - From `toJSON()`.
   * @returns {WorldBuildings} Restored buildings.
   * @example
   * const buildings = WorldBuildings.fromJSON(data.buildings);
   */
  static fromJSON(data) {
    return restoreFields(new WorldBuildings(), data);
  }
}

module.exports = {
  DEFAULT_BUILDING_TUNING,
  getBuildingTuning,
  worldBuildingLimit,
  maxPerWorld,
  runningBuildings,
  WorldBuildings
};
