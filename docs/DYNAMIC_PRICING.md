# Dynamic Pricing System

Every market sets its prices from how much of a good it holds, compared with how much it would like to
hold. Prices move **while you trade**: each unit you buy makes the next one dearer, and each unit you sell
makes the next one cheaper. A big order pays for the price it pushes.

The code is in [src/pricing.js](../src/pricing.js). The values you can tune are described in
[TUNING.md](TUNING.md).

## The price of one unit

A unit's price depends on four things about the world and the good, plus the current stock.

| Factor | Where it comes from | Effect |
|---|---|---|
| **Base value** | `value` in `goods.json` | The starting point |
| **Ideal stock** | The world's productivity rating for the good's category, never below `pricing.idealStockFloor` (5) | The stock level the market aims for |
| **Supply factor** | Stock divided by ideal stock | 2.0× when empty, 1.0× at ideal, down to 0.6× when heavily oversupplied |
| **Production factor** | The world's productivity rating (0-10) | 0.7× where the good is made well, up to 1.5× where it must be imported |

- **Buy price** (you buy from the market): `base × supply factor × production factor`.
- **Sell price** (you sell to the market): the buy price at the same stock, times a **sell ratio**. The ratio
  is 80% when the market is empty and falls to 50% when it is oversupplied.

Ideal stock for general and military goods is fixed: 100 for raw goods, 50 intermediate, 25 finished. For
other goods it is the productivity rating times 50 (raw), 20 (intermediate) or 10 (finished).

## Quotes: pricing a whole order

The game never prices an order at a single unit price. It **quotes** it: it adds up the price of every
unit as the stock moves one unit at a time.

- When you **buy**, each unit is priced at the stock before it leaves.
- When you **sell**, each unit is priced at the stock after it arrives.
- Large orders are priced in at most `pricing.quoteMaxEvaluations` (100) chunks. Each chunk is priced at its
  end that favours the market, so chunking never helps the trader.
- Only the total is rounded: **up** for purchases and **down** for sales.

The trade window shows the price of the next unit on each row. Type a quantity and it shows the quoted
total for that order. The trade itself is priced again by the main process at the moment you confirm.

## Why buying and selling straight back always loses

The buy price never rises as stock rises, and a market never pays more than 80% of its buy price at the
same stock level. A purchase and the matching sale back price exactly the same stock levels. So whatever
the good, world or quantity, **selling back what you just bought returns at most 80% of what you paid.**
A test checks this for every good, at many stock levels and order sizes.

## Worked example

Refined metal has a base value of 60.

**World A** makes metal well (rating 9): ideal stock 180, production factor 0.7. It holds 180.

| Buy at A | Total | Average per unit |
|---|---|---|
| 1 unit | 42 | 42.00 |
| 10 units | 426 | 42.60 |
| 50 units | 2,243 | 44.86 |

**World B** barely makes metal (rating 1): ideal stock 20, production factor 1.3. It holds 10.

| Sell at B | Total | Average per unit |
|---|---|---|
| 1 unit | 66 | 66.00 |
| 10 units | 584 | 58.40 |
| 50 units | 2,047 | 40.94 |

- Hauling **10 units** from A to B: pay 426, receive 584, a profit of 158.
- Hauling **50 units**: pay 2,243, receive 2,047, a **loss**. Fifty units floods a market that wants 20.
- Buying 50 at A and selling them straight back at A: pay 2,243, get 1,489 back, a 33.6% loss.

## Where you can trade

You can trade at any world with a market while you are **landed on it or docked at it**, which includes space
stations. The main process checks this on every trade.

## Implementation

- **[src/pricing.js](../src/pricing.js):** pure functions with no I/O.
  - `pricingContext(world, good, goodsData, internals)` → `{ base, idealStock, productionFactor, walletFactor }`
  - `unitPrice(stock, ctx, side)` returns the unrounded price of one unit
  - `quote(world, good, quantity, side, goodsData, internals)` returns the order's total
- **[src/market.js](../src/market.js):** `quoteTrade()` prices an order. `buyGood()` and `sellGood()` check
  the player's position, credits and cargo, then trade at the quoted total.
- **IPC:**
  - `get-trade-quote`: `{ stellarObjectId, goodName, quantity, side }` returns the quote
  - `trade-goods`: `{ action, goodName, quantity, stellarObjectId }` carries out the trade. It sends no price;
    the main process prices every trade itself.
- **[app/tradeModal.js](../app/tradeModal.js):** shows unit prices and quoted totals.

`walletFactor` is always 1 for now. Once worlds hold money, it will lower what a world with little money
can pay sellers. It can never exceed 1, which keeps the round-trip guarantee.
