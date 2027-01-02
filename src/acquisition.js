/**
 * Buying worlds (M3.1, D-137, D-157 to D-160). Any world nobody owns is for sale, except in the neutral starting system
 * (D-165). It costs its value plus its buildings at build cost, so a purchase leaves the buyer's net worth unchanged. The
 * people who live there are paid.
 *
 * The company pays from its cash, topped up from the player's credits as for a build, then borrows the rest; the world
 * being bought counts toward its credit limit, like a mortgage (D-160). `quoteWorld()` and `purchaseWorld()` work for any
 * company; the player's own actions add that the ship must be there and that the price was agreed to.
 */
const bank = require('./bank');
const { createBuildingPricer } = require('./companyValue');
const { REASONS } = require('./economy/money');
const { companyCashReserve } = require('./economy/factoryTuning');
const { administrationOf, getHoldingsTuning, outposts, requiredBuildings } = require('./holdings');
const { NEWS_TYPES, recordNews } = require('./news');
const { isForSale, isNeutral, transferWorld } = require('./ownership');

/**
 * What a world costs: its value and its finished buildings at build cost.
 * @param {Object} game - The game.
 * @param {Object} world - Stellar object.
 * @returns {number} Whole credits.
 * @example
 * askingPrice(game, world); // 48200
 */
function askingPrice(game, world) {
  return world.value + createBuildingPricer(game)(world);
}

/**
 * What buying a world would take, changing nothing.
 * @param {Object} game - The game.
 * @param {Object} company - The buyer.
 * @param {Object} world - Stellar object.
 * @param {Object|null} [investor=null] - Whose own credits top the company up before it borrows: the player, or null.
 * @returns {{price: number, companyPays: number, investorPays: number, borrows: number, short: number, cashAfter: number,
 *   debtAfter: number, creditAfter: number, rating: string, weeklyInterest: number}} Who pays what, and the company's cash,
 *   debt and what it could still borrow after. `short` is what is still missing once the bank has lent all it will; 0 when
 *   the company can buy.
 * @example
 * quoteWorld(game, company, world, game.getPlayer()).borrows; // 12280
 */
function quoteWorld(game, company, world, investor = null) {
  const price = askingPrice(game, world);
  const companyPays = Math.min(price, Math.max(0, company.getBalance()));
  const investorPays = Math.min(price - companyPays, Math.max(0, investor?.getBalance() ?? 0));
  const missing = price - companyPays - investorPays;
  const credit = bank.describeCredit(game, company, price);
  const borrows = Math.min(missing, credit.available);
  const debtAfter = credit.debt + borrows;
  const { rating, weeklyRate } = bank.priceLoan(game, company, debtAfter, credit.collateral);
  const internals = game.getInternals();
  const held = outposts(game, company);
  return {
    price,
    companyPays,
    investorPays,
    borrows,
    short: missing - borrows,
    cashAfter: company.getBalance() - companyPays,
    debtAfter,
    creditAfter: credit.available - borrows,
    rating,
    weeklyInterest: Math.round(debtAfter * weeklyRate),
    administration: {
      before: administrationOf(held, internals).total,
      // A company's first world becomes its home world, which costs nothing.
      after: company.stellarObjects.length > 0 ? administrationOf([...held, world], internals).total : 0
    }
  };
}

/**
 * Buy a world for a company. Nothing changes when it is refused.
 * @param {Object} game - The game.
 * @param {Object} company - The buyer.
 * @param {Object} world - Stellar object.
 * @param {Object|null} [investor=null] - See `quoteWorld()`.
 * @returns {{success: boolean, reason?: ('not_for_sale'|'short'), quote?: Object}} The quote it was bought at, or why not.
 * @throws {Error} When a payment the quote covered is refused, which would be a bug.
 * @example
 * purchaseWorld(game, company, world, game.getPlayer());
 */
function purchaseWorld(game, company, world, investor = null) {
  if (!isForSale(world)) {
    return { success: false, reason: 'not_for_sale' };
  }
  const quote = quoteWorld(game, company, world, investor);
  if (quote.short > 0) {
    return { success: false, reason: 'short', quote };
  }
  const money = game.getMoney();
  const must = (result, step) => {
    if (!result.success) throw new Error(`Buying ${world.name}: ${step} refused (${result.reason})`);
  };
  if (quote.borrows > 0) {
    must(bank.borrow(game, company, quote.borrows, quote.price), 'loan');
  }
  if (quote.investorPays > 0) {
    must(money.transfer(investor, company, quote.investorPays, REASONS.OWNER_INVESTMENT), 'owner investment');
  }
  if (quote.price > 0) {
    // Where nobody lives there is no one to pay, and credits put there would never come back out.
    const seller = world.population?.current > 0 ? world : game.getGalaxy();
    must(money.transfer(company, seller, quote.price, REASONS.WORLD_PURCHASE), 'payment');
  }
  transferWorld(game, world, company);
  return { success: true, quote };
}

/**
 * A refusal with its localized text.
 * @param {Object} game - The game.
 * @param {string} key - Key under `acquisition.reasons`.
 * @param {string} fallback - English text.
 * @param {Object} [vars={}] - Message values.
 * @returns {{success: false, reason: string}} The refusal.
 * @example
 * return refuse(game, 'not_here', 'You must be docked or landed at a world to buy it');
 */
function refuse(game, key, fallback, vars = {}) {
  return { success: false, reason: game.getMessage(`acquisition.reasons.${key}`, vars, fallback) };
}

/**
 * The offer on the world the player's ship is at, for the purchase window.
 * @param {Object} game - The game.
 * @returns {Object} `{ success: true, worldId, worldName, className, companyName, slots, population, wallet, hasMarket,
 *   affordable, reason, reserveWarning, ...quoteWorld() }`, where `reason` says what is missing and `reserveWarning` is
 *   `{ reserve, cashAfter }` when factories would stop buying; or `{ success: false, reason }` when it can't be bought.
 * @example
 * const offer = getWorldOffer(game);
 */
function getWorldOffer(game) {
  const player = game.getPlayer();
  const company = player?.corporation;
  const world = game.getCurrentLocalObject();
  if (!world) {
    return refuse(game, 'not_here', 'You must be docked or landed at a world to buy it');
  }
  if (!company) {
    return refuse(game, 'no_company', 'You need a company to buy a world');
  }
  if (isNeutral(world)) {
    return refuse(game, 'neutral', 'This world is neutral territory', { worldName: world.name });
  }
  if (!isForSale(world)) {
    return refuse(game, 'not_for_sale', 'This world is not for sale', { owner: world.owner });
  }
  const quote = quoteWorld(game, company, world, player);
  const affordable = quote.short === 0;
  const reserve = companyCashReserve(company, game.getInternals());
  return {
    success: true,
    worldId: world.id,
    worldName: world.name,
    className: world.className,
    companyName: company.name,
    slots: world.getBuildingSlots(),
    population: world.population.current,
    wallet: world.getBalance(),
    hasMarket: Boolean(world.marketState),
    buildingsNeeded: requiredBuildings(world, game.getInternals()),
    graceWeeks: getHoldingsTuning(game.getInternals()).graceWeeks,
    ...quote,
    affordable,
    reason: affordable ? null : refuse(game, 'short', 'Not enough credits, even with a loan',
      { companyName: company.name, short: quote.short.toLocaleString('en-US') }).reason,
    reserveWarning: affordable && quote.cashAfter < reserve ? { reserve, cashAfter: quote.cashAfter } : null
  };
}

/**
 * Buy the world the player's ship is at, never above the price they agreed to.
 * @param {Object} game - The game.
 * @param {Object} [request={}] - What the player confirmed.
 * @param {number} request.worldId - The world the offer was for.
 * @param {number} request.agreedPrice - The price shown.
 * @param {number} [request.agreedLoan] - The loan shown; a bigger one needs another look, as a higher price does.
 * @returns {Object} `{ success: true, worldName, companyName, price, borrows }`; `{ success: false, changed: true, reason,
 *   offer }` when it would now cost or borrow more; or `{ success: false, reason }`.
 * @example
 * buyWorldAtCurrentObject(game, { worldId: 7, agreedPrice: 48200, agreedLoan: 12280 });
 */
function buyWorldAtCurrentObject(game, { worldId, agreedPrice, agreedLoan = 0 } = {}) {
  const offer = getWorldOffer(game);
  if (!offer.success) return offer;
  if (offer.worldId !== worldId || !Number.isSafeInteger(agreedPrice) || !Number.isSafeInteger(agreedLoan)) {
    return refuse(game, 'not_confirmed', 'Confirm the price before buying');
  }
  if (offer.price > agreedPrice || offer.borrows > agreedLoan) {
    return { ...refuse(game, 'terms_changed', 'The price or the loan has changed'), changed: true, offer };
  }
  if (!offer.affordable) {
    return { success: false, reason: offer.reason };
  }
  const player = game.getPlayer();
  purchaseWorld(game, player.corporation, game.getCurrentLocalObject(), player);
  recordNews(game, { type: NEWS_TYPES.BOUGHT, companyName: offer.companyName, isPlayer: true, worldId });
  return { success: true, worldName: offer.worldName, companyName: offer.companyName, price: offer.price, borrows: offer.borrows };
}

module.exports = {
  askingPrice,
  quoteWorld,
  purchaseWorld,
  getWorldOffer,
  buyWorldAtCurrentObject
};
