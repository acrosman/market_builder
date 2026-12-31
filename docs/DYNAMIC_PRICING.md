# Dynamic Pricing System

Every market sets its prices from how much of a good it holds, compared with how much it would like to
hold. A trade happens at the current price; then the stock has changed, and so has the price for the next
trade.

The code is in [src/pricing.js](../src/pricing.js). The values you can tune are described in
[TUNING.md](TUNING.md).

## The price of one unit

A unit's price depends on four things about the world and the good, plus the current stock.

| Factor | Where it comes from | Effect |
|---|---|---|
| **Galaxy price** | the good's value in the goods catalog (`src/goods.js`: `goods.json` for raw goods, derived from `recipes.json` for made goods) × its level in the price index (`src/economy/priceIndex.js`) | The starting point, the same on every world |
| **Ideal stock** | The world's productivity rating for the good's category, or for goods its population consumes, `demand.idealStockDays` (10) days of that demand; never below `pricing.idealStockFloor` (5) | The stock level the market aims for |
| **Supply factor** | Stock divided by ideal stock | 2.0× when empty, 1.0× at ideal, down to 0.6× when heavily oversupplied |
| **Production factor** | The world's productivity rating (0-10) | 0.7× where the good is made well, up to 1.5× where it must be imported |

- **Buy price** (you buy from the market): `galaxy price × supply factor × production factor`.
- **Sell price** (you sell to the market): the buy price at the same stock, times a **sell ratio**. The ratio
  is 80% when the market is empty and falls to 50% when it is oversupplied.

Ideal stock for general and military goods is fixed: 100 for raw goods, 50 intermediate, 25 finished. For
other goods it is the productivity rating times 50 (raw), 20 (intermediate) or 10 (finished). For the goods
in the daily basket (finished goods in three tiers, M2.4), ideal stock is at least 10 days of the population's
demand: a Farm World of 35 billion buys about 58 bread a day, so it aims to hold about 580. Comfort and premium
goods count only as far as the world's wallet health and class bring them in, so their ideal stock moves with the
wallet.

**The stock cap.** A market buys no more of a good once its stock reaches 3 times its ideal stock
(`pricing.stockCapMultiple`). A sale that would go past it is refused with the room left. Raw goods have no
buyer but traders until factories, so the cap is what stops a world paying for goods that only pile up.

## The galaxy price moves every day

Each good's galaxy price starts at its value. Every day it moves a tenth of the way toward a target set by what
companies make of the good and what their factories use of it, against a steady off-map industry (M2.5). A good
companies make 10% more of gets about 20% cheaper on every world; one their factories use up gets dearer. It stays between
half and twice the value. What a company makes and uses itself cancels out, so a whole chain moves only the price of
what it sells. The Economy window shows every good's galaxy price and its last 30 days, in tenths of a credit since
nobody pays it directly. The rules and tuning are in [TUNING.md](TUNING.md#galaxy-prices-priceindex).

## Stock moves every day

Since M1.4 stock changes without any trader:
- **Production**: a Farm or Mine sells its output into its own world's market each day, at the price a
  trader selling it would get (in per-trade-limit chunks). The world's wallet pays its owner. It makes only
  what the wallet buys and the market has room for (the stock cap), and uses upkeep goods only for that share.
- **Retail**: a company's Retail Centers sell part of the population's basket first, at a retail price the
  world's wallet pays (M2.4); then built-in retail takes the rest of the basket from stock. No money moves for
  that part: the market already paid for its stock.
- **Drift**: each market short of a good brings in a quarter (`drift.rate`) of the gap below its ideal stock
  from the wider galaxy, at the market's own price, as an outside trader would sell it (the world pays its
  sell price). A bought-out market refills over days rather than at once. Drift never takes a surplus away:
  raw goods leave a world only through trade, a factory or retail. See `docs/TUNING.md`.

## Trading: one price per transaction

A market agrees **one price per unit for the whole transaction**, set by its stock before the trade. Once
the trade is made, the stock has changed, so the next transaction gets a new price.

- **Buying** lowers the stock, so the next purchase costs more. Two purchases of 10 cost more than one
  purchase of 20.
- **Selling** raises the stock, so the next sale pays less. Two sales of 10 pay less than one sale of 20.
- **Prices are in whole credits.** The unit price is rounded up when you buy and down when you sell, and
  never goes below 1 credit. The total is exactly quantity × unit price: 10 units at 4 cr cost 40 cr.
- Cheap goods can keep the same whole-credit price for a trade or two before the change shows. The price
  never moves in your favour after a trade.

### The per-trade limit

A market trades at most **10% of its ideal stock in one transaction** (`pricing.tradeLimitShare`), and
always at least 1 unit. A larger order takes several transactions, each at the price the last one left.

Without the limit, you could buy out a market at its full-stock price and sell straight back into the
emptied market, which pays far more. That returned up to 2.67× your money. With the limit:
- **Round trips never pay.** Buying and selling straight back, or selling and buying straight back, never
  ends with more credits than you started with.
- **Where ideal stock is 10 or more, a round trip loses at least 11%.**
- **At the floor of 5 the worst case breaks even.** For example, a world holding 1 unit of a good it can't
  make: buy it, then sell it back into the empty market.

Worlds that can't make a good have an ideal stock of 5, so they trade it **1 unit per transaction**.
Worlds that make a good well trade 10-50 at a time. The trade window shows each row's limit ("Max N per
trade") and caps the quantity box at it.

The trade window shows each row's current unit price and limit. Type a quantity and it shows the total.
After a trade it reopens with the new stock and prices, ready for the next transaction. The main process
prices every trade itself when you confirm.

## Worked example

Take a refined metal whose galaxy price is 90.

**World A** makes metal well (rating 9): ideal stock 180, production factor 0.7, so 18 per trade. It holds
180.

| Buy at A | Stock before | Unit price | Total |
|---|---|---|---|
| 1st trade of 18 | 180 | 63 | 1,134 |
| 2nd trade of 18 | 162 | 67 | 1,206 |
| 3rd trade of 18 | 144 | 70 | 1,260 |

**World B** barely makes metal (rating 1): ideal stock 20, production factor 1.3, so 2 per trade. It holds
10.

| Sell at B | Stock before | Unit price | Total |
|---|---|---|---|
| 1st trade of 2 | 10 | 102 | 204 |
| 2nd trade of 2 | 12 | 96 | 192 |
| 3rd trade of 2 | 14 | 91 | 182 |
| 4th trade of 2 | 16 | 86 | 172 |
| 5th trade of 2 | 18 | 81 | 162 |

Hauling 10 units: buy them at A in one trade for 630 (63 each), then sell them at B in five trades for
912. That's a profit of 282. Each sale at B pays less than the one before, because B now holds more.

## Construction buys its goods the same way

A building's goods cost (`buildCost.goods`) is bought from the world's own market through `quotePurchase()`,
in as many transactions as the per-trade limit needs, each at the price the last one left. Whatever the
market can't supply is imported from the wider galaxy at `pricing.importPremium` (1.5) × the good's base
value, rounded up; a world without a market imports everything. The company pays the total plus the
building's credit cost, topped up from the player's own credits if it is short. The build credits and the
local goods are paid to the world's wallet, and imports to the galaxy. The build menu shows what the goods
cost now and how much of that is imported.

## A world's wallet sets what it can pay

Every world's population holds a wallet, and its market buys goods with that money: a sale pays the world's
wallet into the player's credits, and a purchase pays the other way. A new game gives each world its healthy
wallet, `money.walletPerDemandScale` (8,000) × `max(0, log10(population) − 4)`, about 52,000 credits on a
Farm World.

`walletFactor` scales what a world pays sellers. It is 1 while the wallet holds at least
`money.walletFullPriceShare` (half) of its healthy size, then falls linearly to 0 at empty. A world that
can't afford a sale refuses it. A world with people has a healthy size of at least `money.minimumWallet`
(1,000), so small worlds such as Battle Stations can still buy. Buy prices don't change. The factor never exceeds 1, so it can't make round
trips pay.

## Where you can trade

You can trade at any world with a market while you are **landed on it or docked at it**, which includes space
stations. The main process checks this on every trade.

## Implementation

- **[src/pricing.js](../src/pricing.js):** pure functions with no I/O.
  - `pricingContext(world, good, goodsData, internals)` → `{ base, idealStock, productionFactor, walletFactor }`
  - `unitPrice(stock, ctx, side)` returns the unrounded price of one unit
  - `toWholeCredits(price, side)` rounds it in the market's favour, to at least 1
  - `tradeLimit(ctx, internals)` returns the most one transaction may trade
  - `quote(world, good, quantity, side, goodsData, internals)` returns `{ unitPrice, total, tradeLimit, … }`
  - `quotePurchase(world, goods, goodsData, internals)` prices buying several goods, for construction
  - `importUnitPrice(good, internals)` is what one imported unit costs
- **[src/economy/wallets.js](../src/economy/wallets.js):** `healthyWallet(world)` and `walletFactor(world)`.
- **[src/market.js](../src/market.js):** `quoteTrade()` prices a transaction. `buyGood()` and `sellGood()`
  check the player's position, credits and cargo, then trade at the quote, paying through `money.transfer()`.
- **IPC:**
  - `get-trade-quote`: `{ stellarObjectId, goodName, quantity, side }` returns the quote
  - `trade-goods`: `{ action, goodName, quantity, stellarObjectId }` carries out the trade. It sends no price;
    the main process prices every trade itself.
- **[app/tradeModal.js](../app/tradeModal.js):** shows unit prices, limits and totals, and reopens after
  each trade.

