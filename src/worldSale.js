/**
 * Selling a world to the people who live there, which makes it independent again (M4.1c, D-200 to D-204). They pay its full price, its
 * buildings included, but never more than `saleWalletShare` of the money they hold. Where they can pay nothing the company can still
 * abandon it. Goods stored there go with it. A company that missed its last payment to the bank pays its debt first.
 *
 * `quoteSale()` and `sellWorld()` work for any company; the player's ship must be at the world (`getSaleOffer()`, D-136).
 */
const bank = require('./bank');
const { askingPrice } = require('./acquisition');
const { REASONS } = require('./economy/money');
const { administrationOf, getHoldingsTuning, outposts } = require('./holdings');
const { recordNews, saleType } = require('./news');
const { canGiveUp, mostValuableWorld, transferWorld } = require('./ownership');
const { worldWorth } = require('./solvency');

/**
 * What selling a world would bring and change.
 * @param {Object} game - The game.
 * @param {Object} company - The owner, with at least one more world.
 * @param {Object} world - Stellar object.
 * @returns {{worth: number, price: number, toBank: number, debtAfter: number, limitAfter: number, newHome: (Object|null),
 *   administration: {before: number, after: number}, stock: number, buildings: number}} `worth` is its full price and `price` what
 *   its people pay (0 to abandon it); `toBank` is the part that goes straight to the debt; `newHome` is the world that becomes home
 *   when this one is; `stock` is units of company goods lost with it.
 * @example
 * quoteSale(game, company, world); // { worth: 67000, price: 26000, toBank: 0, ... }
 */
function quoteSale(game, company, world) {
  const internals = game.getInternals();
  const worth = askingPrice(game, world);
  const cash = world.population?.current > 0 ? Math.max(0, world.getBalance()) : 0;
  const price = Math.min(worth, Math.floor(cash * getHoldingsTuning(internals).saleWalletShare));
  const debt = company.getOutstandingDebt();
  // What an overdraft takes of the price can't go to the bank as well.
  const toBank = company.hasMissedPayment() ? Math.min(debt, Math.max(0, company.getBalance() + price), price) : 0;
  const newHome = company.getHomeWorldId() === world.id ? mostValuableWorld(game, company, world.id) : null;
  const kept = company.stellarObjects.filter(id => id !== world.id && id !== (newHome?.id ?? company.getHomeWorldId()))
    .map(id => game.findStellarObject(id));
  return {
    worth,
    price,
    toBank,
    debtAfter: debt - toBank,
    limitAfter: bank.describeCredit(game, company, -worldWorth(game, company, world)).limit,
    newHome,
    administration: {
      before: administrationOf(outposts(game, company), internals).total,
      after: administrationOf(kept, internals).total
    },
    stock: company.getStockTotal(world.id),
    buildings: world.buildings.list().length
  };
}

/**
 * Sell a world to its people, or abandon it when they can pay nothing.
 * @param {Object} game - The game.
 * @param {Object} company - The owner.
 * @param {Object} world - Stellar object.
 * @returns {{success: boolean, reason: (string|undefined), quote: (Object|undefined), cashChange: (number|undefined)}} `reason` is
 *   `not_owned` or `last_world`; `cashChange` is what the sale did to the company's cash.
 * @example
 * sellWorld(game, company, world).quote.price; // 26000
 */
function sellWorld(game, company, world) {
  if (!canGiveUp(company, world)) {
    return { success: false, reason: company.stellarObjects.includes(world.id) ? 'last_world' : 'not_owned' };
  }
  const quote = quoteSale(game, company, world);
  const must = (result, step) => {
    if (!result.success) throw new Error(`Selling ${world.name}: ${step} refused (${result.reason})`);
  };
  if (quote.price > 0) {
    must(game.getMoney().transfer(world, company, quote.price, REASONS.WORLD_SALE), 'payment');
  }
  transferWorld(game, world, null);
  if (quote.toBank > 0) {
    must(bank.repay(game, company, quote.toBank), 'repayment');
  }
  return { success: true, quote, cashChange: quote.price - quote.toBank };
}

/**
 * Turn a refusal into a localized answer.
 * @param {Object} game - The game.
 * @param {string} key - Key under `world_sale.reasons`.
 * @param {string} fallback - Used when the message is missing.
 * @param {Object} [vars={}] - Message values.
 * @returns {{success: false, reason: string}} The refusal.
 * @example
 * return refuse(game, 'not_here', 'You must be at the world to sell it');
 */
function refuse(game, key, fallback, vars = {}) {
  return { success: false, reason: game.getMessage(`world_sale.reasons.${key}`, vars, fallback) };
}

/**
 * What the player's company would get for the world the ship is at, for the confirmation window.
 * @param {Object} game - The game.
 * @returns {Object} `{ success: true, worldId, worldName, companyName, walletPercent, ...quoteSale() }` with `newHome` as a name,
 *   or `{ success: false, reason }`. `walletPercent` is the most of their money the people would pay.
 * @example
 * const offer = getSaleOffer(game);
 */
function getSaleOffer(game) {
  const company = game.getPlayer()?.corporation;
  const world = game.getCurrentLocalObject();
  if (!world) {
    return refuse(game, 'not_here', 'You must be docked or landed at a world to sell it');
  }
  if (!company || !company.stellarObjects.includes(world.id)) {
    return refuse(game, 'not_owned', 'Your company does not own this world', { worldName: world.name });
  }
  if (!canGiveUp(company, world)) {
    return refuse(game, 'last_world', 'A company must keep one world', { companyName: company.name, worldName: world.name });
  }
  const quote = quoteSale(game, company, world);
  return {
    success: true,
    worldId: world.id,
    worldName: world.name,
    companyName: company.name,
    ...quote,
    newHome: quote.newHome?.name ?? null,
    walletPercent: Math.round(getHoldingsTuning(game.getInternals()).saleWalletShare * 100)
  };
}

/**
 * Sell the world the player's ship is at, on the terms they confirmed.
 * @param {Object} game - The game.
 * @param {Object} [request={}] - What the player agreed to.
 * @param {number} request.worldId - The world.
 * @param {number} request.agreedPrice - The least they agreed to take.
 * @returns {Object} `{ success: true, worldName, companyName, price, toBank, newHome }`, or `{ success: false, reason }`, with
 *   `changed: true` and a new `offer` when the people would now pay less.
 * @example
 * sellWorldAtCurrentObject(game, { worldId: 7, agreedPrice: 26000 });
 */
function sellWorldAtCurrentObject(game, { worldId, agreedPrice } = {}) {
  const offer = getSaleOffer(game);
  if (!offer.success) return offer;
  if (offer.worldId !== worldId || !Number.isSafeInteger(agreedPrice)) {
    return refuse(game, 'not_confirmed', 'Confirm the price before selling');
  }
  if (offer.price < agreedPrice) {
    return { ...refuse(game, 'terms_changed', 'The price has changed'), changed: true, offer };
  }
  const { worldName, companyName, price, toBank, newHome } = offer;
  sellWorld(game, game.getPlayer().corporation, game.getCurrentLocalObject());
  recordNews(game, { type: saleType(price), companyName, isPlayer: true, worldId });
  return { success: true, worldName, companyName, price, toBank, newHome };
}

module.exports = { quoteSale, sellWorld, getSaleOffer, sellWorldAtCurrentObject };
