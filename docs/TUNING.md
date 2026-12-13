# Tuning the Game

This guide is for anyone who wants to change how the game plays: prices, growth, and the other numbers
behind the simulation. You don't need to change any code.

## Where the numbers live

| File | What it holds | Translated? |
|---|---|---|
| `data/game_internals.json` | Simulation tuning: pricing, money, the new game galaxy, the starting package, the calendar, production, demand, drift, recirculation and money growth now, and more as the economy grows | No, one copy for every language |
| `data/default/en-us/game_settings.json` | Starting setup: ship, credits, the home system, and some older tuning values | Each language pack has its own |
| `data/default/en-us/goods.json`, `buildings.json`, `ships.json`, `stellarObjects.json` | Game content: what exists and what it is worth | Each language pack has its own |

New tuning values always go in `game_internals.json`. A few older ones (`starting_credits`,
`food_per_person`, `population_growth_divisor`, `starting_system`) still live in `game_settings.json` and
will move later.

## How to experiment

1. Close the game.
2. Edit the value in `data/game_internals.json`. Keep the file valid JSON: quotes around keys, no trailing
   commas.
3. Start the game again. The file is read once at startup.

Saved games don't store tuning. A save you load uses whatever the file holds now, so you can try a change
on an existing game.

Invalid values, such as text where a number belongs or a number outside what the game accepts, are
ignored, and the built-in default is used.

## Every key documents itself

Each block in `game_internals.json` has a `comment` object next to its values. It says, for each key, what
it controls, its units, a sensible range, and what goes wrong outside that range. The game ignores
`comment`. Read it before changing a value.

```json
"pricing": {
  "comment": { "idealStockFloor": "Units, above 0. The lowest stock level any market aims for..." },
  "idealStockFloor": 5
}
```

## Pricing (`pricing`)

How prices work is explained in [DYNAMIC_PRICING.md](DYNAMIC_PRICING.md). These values shape it.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `idealStockFloor` | 5 | units | 5-50 | The lowest stock any market aims for. Raising it makes goods a world can't produce dearer and steadier, and raises their per-trade limit (`tradeLimitShare` × floor, at least 1): 1 unit at 5, 2 at 20, 5 at 50. 0 or below is ignored. |
| `tradeLimitShare` | 0.1 | fraction of ideal stock | 0.05-0.15 | The most one transaction may trade, as a share of the market's ideal stock (at least 1 unit). Larger orders take several trades, each at the price the last one left. Raise it for fewer clicks per big order; lower it to make prices react more often. Outside (0, 1] it's ignored. |
| `importPremium` | 1.5 | × the good's base value | 1.25-2 | What one unit costs when construction imports it from the wider galaxy because the local market is short, rounded up. At 1 there's no penalty for building far from supply; much above 2, building away from supply worlds gets hard. Below 1 it's ignored. |
| `stockCapMultiple` | 3 | × ideal stock | 2-5 | A market buys no more of a good once its stock reaches this many times its ideal stock (D-79): producers there make nothing more (they still pay wages and energy) and traders can't sell it there. Raw goods have no other way out until factories, so this sets how much a market absorbs. Lower makes production stall sooner; higher lets a world's wallet pay for stock that only piles up, near the bottom of the price curve. Below 1 it's ignored. |

**Watch `tradeLimitShare`.** One trade happens at a single price, so the limit is what stops round trips
paying. At 0.1, buying a good and selling it straight back never makes money, and loses at least 11%
wherever ideal stock is 10 or more. At about 0.2 a round trip can break even, and above that it can pay.
The round-trip tests in `src/pricing.test.js` check the shipped value; run `npm test` after changing it.

## Money (`money`)

Every credit in a game is created on purpose, so the game can check that none appear or vanish. These are
the amounts a new game starts with, besides the player's `starting_credits` and the company's
`start.companyCash`. The money supply may grow later in a game; these only set the start.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `bankReserves` | 500000 | credits | 250000-1000000 | What the bank holds, which caps all lending: no loan can be bigger than the reserves. Too low and companies can't borrow to grow; too high and credit never runs short. |
| `galaxyReserves` | 5000000 | credits | 2000000-10000000 | The wider galaxy's money. Construction imports are paid into it now; later it pays for market drift, so it must not run dry. |
| `walletPerDemandScale` | 8000 | credits per point of demand scale | 4000-16000 | A world's healthy wallet is this × max(0, log10(population) − 4): about 52,000 on a Farm World, 1,500 on a Trading Post. Each world starts there. Lower means worlds run out of money to buy goods sooner. |
| `walletFullPriceShare` | 0.5 | fraction of the healthy wallet | 0.25-1 | While a world's wallet holds at least this share of its healthy size, its market pays full price for goods. Below it, what it pays falls to nothing at empty, and it refuses sales it can't afford. At 1 any drop lowers prices. |

## New game galaxy (`galaxy`)

The galaxy a new game generates. The three counts are what the New Universe form starts with; players can
change them there, and the game checks what they enter (at least 2 systems, connections between "every
system joined" and "every pair joined", enough objects for System 1 plus a home world).

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `systemCount` | 30 | systems | 15-60 | More systems means longer trips between worlds and emptier space for the same number of objects. The form accepts 2-1000. |
| `connectionCount` | 75 | jump routes | 1.5-4 × systems | Every galaxy first joins all systems in one chain, then adds random routes up to this total. Fewer gives long detours; many more makes distance stop mattering. Capped at one route per pair of systems. |
| `stellarObjectCount` | 60 | planets, stations and asteroids | about 2 × systems | Includes the 2 objects placed in System 1. Too few leaves most systems empty, with nothing to trade or build. |
| `typeWeights` | Planet 0.5, Space Station 0.3, Asteroid 0.2 | share of objects per type | any non-negative numbers | Every galaxy has exactly this mix (60 objects: 30 planets, 18 stations, 12 asteroids), counting System 1's objects and the home world. Classes are equally likely within a type. Asteroids have no market, so raising their weight leaves fewer places to trade. A type left out is never generated. Weights don't have to add up to 1. |

## Starting package (`start`)

What the player's company starts with. The player's own credits are `starting_credits` in
`game_settings.json`. The company's home world is always a Farm World outside System 1; the player starts in
System 1 and travels there.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `companyCash` | 10000 | credits | 3000-20000 | The company's cash at the start. A Farm or Mine costs about 1,000-1,500 with its goods, a Factory about 4,500 or more. Much lower and the company can't build until it trades; much higher and the first choices stop mattering. |
| `homeWorldBuildings` | `["Farm"]` | building type ids | | Buildings already standing on the home world, free. Each must be one a Farm World can have; others are skipped. `[]` starts the home world empty. |

## Buildings (`buildings`)

How many buildings a world may hold, counting those under construction. A world's limit is `limitPerDecade`
for each power of ten of its maximum population above 10^`limitFloorLog10`, so it is set by the world's class:
Farm World 36, Earth-like 32, Metal World 24, Trading Post 11, Battle Station 8, Ice asteroid 3, an abandoned
station none. The limit is worked out when a world is made and saved with it, so a change applies to new
games only. Each building type also has its own limit, `maxPerWorld` in `buildings.json` (Farm and Mine 4,
Factory 8, 1 when a type has none). A world's value includes 500 per building slot, so these values also set
world values.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `limitPerDecade` | 4 | buildings per power of ten of population | 2-8 | How much one world can hold. Higher lets one world host a whole industry and makes expanding less necessary; lower pushes the company onto more worlds sooner. |
| `limitFloorLog10` | 2 | power of ten of population | 0-4 | Where worlds stop having room. Each step up takes `limitPerDecade` buildings off every world, which hits small stations and asteroids hardest. |

## Company storage (`storage` in `buildings.json`)

Not a game_internals key: each building's `storage` is content, in `buildings.json`. A company keeps goods at
a world it owns up to the sum of its buildings' storage there (M2.2, D-97). Held goods (a per-good setting at
each world, D-95) go into storage instead of the market until it is full; stock of goods not held sells to the
market at the end of each day.

| Building | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| Farm, Ranch, Mine, Well | 300 | units each | 0-1000 | How much an extraction building lets its company hold, about 5 days of a Farm's output. Higher makes holding through a weak market free without a Warehouse; 0 means nothing is held until a Warehouse is built. |
| Factory | 50 | units each | 0-500 | Storage beside a Factory; M2.3 revisits it with factory inputs. |
| Warehouse | 2000 | units each | 500-10000 | What a Warehouse adds, about 33 days of a Farm's output, at 500 credits and 20 refinedMetal to build and 2 a day upkeep. Much higher (it was 10000) makes the limit meaningless; lower makes a second Warehouse (at most 2 per world) necessary for a chain's buffers. |

## Calendar (`calendar`)

Time is counted in ticks. Days and weeks (7 days) are worked out from the tick clock, and the day's
business (production, upkeep, interest and the rest, as they arrive) runs once at the end of each day.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `ticksPerDay` | 10 | ticks | 8-15 | How many ticks make a day. A jump costs 1-20 ticks (about 10.5 on average) and docking, landing and taking off 1 each, so at 10 a day is about one jump. Lower makes travel cost more days of production and upkeep; higher makes travel nearly free. Only ticks are saved, so changing it moves the day shown for an existing save. |
| `advanceCapDays` | 28 | days | 7-56 | The most one advance-time click may pass, including "until something happens". Lower means more clicks to skip a quiet stretch; much higher lets one click skip events you should have reacted to. |

## Production (`production`)

Each day every Farm and Mine makes its product, puts it into company storage if the good is held (M2.2) or
sells it into its own world's market, and its company pays the world its upkeep. A building makes its rate (`farming` or `mining` in `buildings.json`) × the world's 0-10
productivity rating in the product's category ÷ 10 × `unitsPerRatePoint`. Upkeep is wages and energy in
credits, plus the goods in `operationCosts.goods`, bought from the world's market or imported.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `unitsPerRatePoint` | 6 | units per day | 3-10 | How much a building makes. At 6 a Farm on a Farm World (food 10) makes 60 wheat a day. Raw goods have no demand and no way out but trade until factories (D-78), so higher output fills the local market to its stock cap sooner, and output past the cap isn't made; lower makes buildings take longer to pay back. |
| `wagePerStaff` | 0.05 | credits per staff per day | 0.02-0.2 | The wage bill: `operationCosts.staff` × this. A Farm (500 staff) pays 25 a day. Higher turns thin margins into losses; 0 makes staff free. |
| `energyUnitCost` | 1 | credits per energy unit per day | 0.5-3 | The energy bill: `operationCosts.energy` × this. A Farm (10) pays 10 a day, a Mine (50) pays 50, so it weighs most on Mines and Factories. |

## Recipes (`recipes`)

`recipes.json` says what a Factory turns into what. Only raw goods have a value in `goods.json`; when the game
loads, every made good's value is derived from its recipe: `markup` × (the inputs' values + the cost of one
run), split evenly across the recipe's outputs and rounded up. A run's cost is the Factory's daily wages and
energy (the `production` block) ÷ its runs a day at `referenceRating`; a Factory runs `manufactorUnits` ×
rating ÷ 10 × `unitsPerRatePoint` times a day (15 at rating 5). Changing either key, or `wagePerStaff`,
`energyUnitCost` or `unitsPerRatePoint`, re-prices every made good, compounding down long chains.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `markup` | 1.9 | × a run's costs | 1.85-2.5 | How much each stage adds. At ideal stock a market pays sellers 0.65 of a good's price, so a factory buying inputs and selling output through markets earns 0.65 × this × its costs: 1.235 at 1.9. Below about 1.85 recipes stop clearing 1.2 × their costs and the content test fails. Higher makes long chains dear fast: consumer goods go from about 3,000 at 1.9 to about 5,000 at 2.2. |
| `referenceRating` | 5 | world rating, 1-10 | 3-7 | The rating a run's cost is worked out at. Lower means fewer runs a day, so each run carries more of the Factory's upkeep and cheap goods (flour, glass) get dearer; higher does the opposite. Deep goods barely notice: their inputs dwarf the run cost. |

## Demand (`demand`)

Each world's population consumes a daily basket of finished goods from its market (D-59, D-77). Planets feed
themselves, so raw goods are never in it. Its demand for a good is the basket amount × the world's demand
scale, max(0, log10(population) − 4): about 6.5 on a Farm World, 5.5 on an Earth-like world, and 0 to 0.25 on
a Trading Post. Consumption moves no money; the population buys from its own market. Until factories (M2) the
basket goods reach a market only through drift, which the world's wallet pays for. The amounts are
provisional until M2's tuning.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `basket` | bread 2, clothing 0.5 | units per scale point per day, by good id | | What every world consumes. Raising an amount raises that good's price everywhere and what wallets spend on it; adding a good gives it demand on every world. Use real ids of finished goods from `goods.json`, never categories or raw goods. |
| `idealStockDays` | 10 | days of demand | 5-20 | A market's ideal stock of a basket good is at least this many days of its demand. Higher makes markets hold more, so prices react more slowly. |

## Drift (`drift`)

The edge of the simulation: each day each market short of a good brings in part of the gap below its ideal
stock from the wider galaxy, at the market's own price: the galaxy trades like an outside trader, in
per-trade-limit chunks through `quote()`. The world's wallet pays the market's sell price (so a thin wallet
pays less). This is how populations get the finished goods they consume until factories exist. Drift never
takes a surplus away (D-78): raw goods leave a world only through trade, a factory or retail, and a full
market stops buying (`pricing.stockCapMultiple`).

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `rate` | 0.25 | share of the gap per day | 0.1-0.5 | How fast short markets refill. Lower lets a bought-out market stay short, and dear, for longer; higher pins short goods near their ideal price. |

## Recirculation (`recirculation`)

Keeps the closed economy from stalling. Drift and imports pay the galaxy for the goods worlds bring in;
recirculation pays it back. Each day the galaxy moves `rate` × the gap between its reserves and its target
(`money.galaxyReserves`) to or from world wallets, split by each world's healthy wallet. It makes no new money:
that is `moneyGrowth`. With drift bringing in every world's basket, the galaxy settles about (daily drift
inflow ÷ `rate`) over its target: in the M1.7 runs about 118,000 at 0.1, leaving world wallets about 8% below
where they started.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `rate` | 0.1 | share of the gap per day | 0.02-0.3 | Lower lets money pool in the galaxy while world wallets drain and their prices fall (at 0.05 world wallets end 18% lower over 180 days); higher passes every swing straight to the worlds (at 0.2, 4% lower). |

## Money growth (`moneyGrowth`)

How the money supply grows with the economy (decisions D-54, D-74, D-76). Each day the galaxy is given the
day's new money and pays it straight on to every world whose buildings sold production into its market:
`salesShare` × those sales, at most `worldDailyCapShare` × its healthy wallet. The galaxy's own balance doesn't
change, so recirculation is unaffected. Profits companies take out of wallets come back where the activity
is, so busy worlds become richer markets; a world with no production gets nothing. Both values are
provisional (D-75): with no buyer for raw goods yet (D-78), production barely sells, so they can't be tuned
until it does (D-83). `npm run simulate` shows their effect.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `salesShare` | 0.25 | share of production sales | 0-1 | New money per credit of production sold. 0 fixes the money supply, so wallets drain as companies profit; about a building's profit margin keeps its world's wallet level; above 1 creates more than was spent. |
| `worldDailyCapShare` | 0.02 | share of the world's healthy wallet per day | 0.005-0.05 | The most one world gets a day (a Farm World about 1,040, a Trading Post 30). Credits over the cap are never created. Lower keeps busy worlds from running away from the rest; 0 turns growth off. |

## Adding a new tuning value

If you're changing the code as well as the numbers:

- Put the value in `data/game_internals.json`, inside the block for its system, or a new block.
- Give it a `comment` entry in the same block: what it controls, units, range, and interactions.
- Add a row to this guide.
- Give the code a default, so a missing or invalid value still works, and test that the shipped file
  matches it (see `src/pricing.test.js`).
