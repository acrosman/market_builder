/**
 * The remote orders on their way to worlds (M1.8, D-05, D-131): what `src/orders.js` places and the clock lands.
 * This module only keeps them; the rules for placing and landing an order live in `src/orders.js`.
 */
const { cloneData, toPlainData, restoreFields } = require('./serialization');

/**
 * What an order may do. M3.1 adds acquiring a world.
 * @type {Readonly<{BUILD: string, SET_PRODUCT: string}>}
 */
const ORDER_TYPES = Object.freeze({
  BUILD: 'build',
  SET_PRODUCT: 'set-product'
});

/**
 * Every order on its way, in the order they were placed.
 *
 * Order: `{ id, issuer, type, targetId, payload, placedTick, dueTick, escrow, lockedQuote }`. `issuer` is the
 * company's name (null when the player owns the world in person), `targetId` the world, `payload` what its type
 * needs, `escrow` the credits held for it, and `lockedQuote` what a build agreed to pay and the goods set aside
 * for it (`{ toWorld, toGalaxy, localGoods }`, null for an order that costs nothing).
 */
class OrderQueue {
  /**
   * Start with no orders.
   * @example
   * const orders = new OrderQueue();
   */
  constructor() {
    this.orders = [];
    this.nextId = 1;
  }

  /**
   * Keep a new order.
   * @param {Object} details - The order, without its id.
   * @returns {Object} Copy of the order, with its id.
   * @example
   * game.getOrders().add({ issuer: 'Acme', type: ORDER_TYPES.BUILD, targetId: 3, payload, placedTick: 4, dueTick: 12,
   *   escrow: 1200, lockedQuote });
   */
  add(details) {
    const order = {
      issuer: null, payload: {}, escrow: 0, lockedQuote: null, ...cloneData(details), id: this.nextId++
    };
    this.orders.push(order);
    return cloneData(order);
  }

  /**
   * The orders on their way, as copies, soonest first.
   * @param {number} [worldId] - Only orders for this world.
   * @returns {Object[]} Orders.
   * @example
   * const incoming = game.getOrders().list(world.id);
   */
  list(worldId) {
    return this.orders
      .filter(order => worldId === undefined || order.targetId === worldId)
      .sort((a, b) => a.dueTick - b.dueTick || a.id - b.id)
      .map(cloneData);
  }

  /**
   * Remove and return the orders due by a tick, soonest first.
   * @param {number} ticks - The game clock.
   * @returns {Object[]} Orders to land now.
   * @example
   * const due = game.getOrders().takeDue(game.getTicks());
   */
  takeDue(ticks) {
    const due = this.list().filter(order => order.dueTick <= ticks);
    if (due.length > 0) {
      this.orders = this.orders.filter(order => order.dueTick > ticks);
    }
    return due;
  }

  /**
   * The building types on their way to a world, one entry per building. They count toward its limits.
   * @param {number} worldId - Stellar object id.
   * @returns {string[]} Building types.
   * @example
   * game.getOrders().pendingBuildTypes(3); // ['Farm', 'Farm']
   */
  pendingBuildTypes(worldId) {
    return this.list(worldId)
      .filter(order => order.type === ORDER_TYPES.BUILD)
      .map(order => order.payload.buildingType);
  }

  /**
   * Credits held in escrow, for one issuer or for every order.
   * @param {string|null} [issuer] - Company name.
   * @returns {number} Whole credits.
   * @example
   * const held = game.getOrders().escrowTotal('Acme');
   */
  escrowTotal(issuer) {
    return this.orders
      .filter(order => issuer === undefined || order.issuer === issuer)
      .reduce((sum, order) => sum + order.escrow, 0);
  }

  /**
   * Follow a company's new name, which is how orders know their issuer.
   * @param {string} previousName - Name before.
   * @param {string} name - Name now.
   * @returns {void}
   * @example
   * game.getOrders().renameIssuer('Acme', 'Acme Prime');
   */
  renameIssuer(previousName, name) {
    this.orders.forEach((order) => {
      if (order.issuer === previousName) {
        order.issuer = name;
      }
    });
  }

  /**
   * Serialize for a save file.
   * @returns {Object} Plain data.
   * @example
   * const data = game.getOrders().toJSON();
   */
  toJSON() {
    return toPlainData(this);
  }

  /**
   * Rebuild from saved data.
   * @param {Object} [data] - From `toJSON()`; missing in saves from before M1.8, which had no orders.
   * @returns {OrderQueue} Restored queue.
   * @example
   * const orders = OrderQueue.fromJSON(saveData.orders);
   */
  static fromJSON(data) {
    return restoreFields(new OrderQueue(), data || {});
  }
}

module.exports = { ORDER_TYPES, OrderQueue };
