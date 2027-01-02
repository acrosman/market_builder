# Tuning the Game

This guide is for anyone who wants to change how the game plays: prices, growth, and the other numbers
behind the simulation. You don't need to change any code.

## Where the numbers live

| File | What it holds | Translated? |
|---|---|---|
| `data/game_internals.json` | Simulation tuning: pricing, money, the new game galaxy, the starting package, the calendar, production, demand, drift, recirculation, galaxy prices and money growth now, and more as the economy grows | No, one copy for every language |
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
| `importPremium` | 1.5 | × the good's galaxy price (its value until companies move it, see [Galaxy prices](#galaxy-prices-priceindex)) | 1.25-2 | What one unit costs when construction imports it from the wider galaxy because the local market is short, rounded up. At 1 there's no penalty for building far from supply; much above 2, building away from supply worlds gets hard. Below 1 it's ignored. |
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
| `bankReserves` | 500000 | credits | 250000-1000000 | What the bank holds, which caps all lending (each company also has its own limit, see [Credit](#credit-credit)). Interest adds to it. Too low and companies can't borrow to grow; too high and credit never runs short. |
| `galaxyReserves` | 5000000 | credits | 2000000-10000000 | The wider galaxy's money. Construction imports are paid into it now; later it pays for market drift, so it must not run dry. |
| `walletPerDemandScale` | 8000 | credits per point of demand scale | 4000-16000 | A world's healthy wallet is this × max(0, log10(population) − 4): about 52,000 on a Farm World, 1,500 on a Trading Post. Each world starts there. Lower means worlds run out of money to buy goods sooner. |
| `walletFullPriceShare` | 0.5 | fraction of the healthy wallet | 0.25-1 | While a world's wallet holds at least this share of its healthy size, its market pays full price for goods. Below it, what it pays falls to nothing at empty, and it refuses sales it can't afford. At 1 any drop lowers prices. |
| `minimumWallet` | 1000 | credits | 500-1500 | The smallest healthy wallet of any world with people (nobody-lives-here worlds have none). The formula above gives 0 below 10,000 people, so without it a Battle Station (5,000-7,000 people) refuses every sale. Kept below a Trading Post's 1,500. 0 restores the plain formula. |

## Credit (`credit`)

Each company has one credit line with the bank. How much it may owe depends on its **collateral**: its worlds, their
finished buildings at build cost, and its stock. Cash is left out, or borrowed cash would raise the limit. Interest is
taken at the end of each week, on the average owed over the week, and the bank keeps it.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `limitShare` | 0.5 | fraction of collateral | 0.25-0.75 | The most a company may owe. At 0.5 a new company can borrow about 35,500, more than three times its starting cash. Lower makes growth wait for profits; higher lets one bad build leave more debt than a company can earn back. Below 0 it's ignored. |
| `rate.lowest` | 0.01 | fraction of the debt a week | 0.005-0.02 | What a small loan costs a company with little debt. Every other rate is a multiple of it. |
| `rate.freeLeverage` | 0.1 | debt ÷ collateral | 0-0.2 | How deep in debt a company may be before it costs more. Keep it at the first tier's `maxLeverage`, so an AAA company pays the lowest rate. |
| `rate.leverageWeight` | 25 | multiplier | 10-30 | How steeply debt raises the rate. Higher makes borrowing near the limit dearer, and sinks a company in trouble faster. |
| `rate.sizeWeight` | 2 | multiplier | 0-4 | What a large loan adds. At 2, owing a fifth of all the bank's money makes the rate 1.4 times as high. |
| `rate.lentWeight` | 1 | multiplier | 0-3 | What other companies' loans add. At 1, others owing 40% of the bank's money makes every rate 1.4 times as high. |
| `tiers` | five, AAA to CCC | list | see below | The rating players see for debt ÷ collateral, from the safest to the riskiest. It doesn't set the rate. A list with a bad entry is ignored as a whole. |

A loan's weekly rate is worked out from these (M3.4, decisions D-176 and D-178):

    rate = lowest × (1 + leverageWeight × over²) × (1 + sizeWeight × own loan ÷ bank's money) × (1 + lentWeight × lent to others ÷ bank's money)

`over` is debt ÷ collateral beyond `freeLeverage`, with debt ÷ collateral counted up to 1. The bank's money is what it holds
plus what it has lent. There is no top rate to set: the highest follows from the weights. It applies to the whole debt and
changes as the debt, the collateral and other companies' loans do. For a loan too small for its size to count:

| Debt ÷ collateral | 0.1 | 0.2 | 0.35 | 0.5 | 0.75 | 1 |
|---|---|---|---|---|---|---|
| Rate a week | 1% | 1.3% | 2.6% | 5% | 11.6% | 21.3% |

Each tier has:
- `rating`: the name players see
- `maxLeverage`: the most debt ÷ collateral it covers, rising from tier to tier. The last is `null` and takes
  everything above; a company lands there when its collateral falls after it borrowed

**Compare rates with what chains earn.** A bread chain earns about 20% of its cost a week and a glassware chain about
7%. A modest loan at 1-3% pays for either; near the limit, at 5% and more, it pays for the bread chain only.

**Check changes with the credit cases.** `npm run simulate -- --credit` plays ten short games, from a small loan to a dissolved
company, and says whether the bank did what it should in each. `--credit-case idle-limit` shows one week by week. Add `--set
credit.rate.leverageWeight=15` or similar to try a value.

**Check changes with a second world.** Borrowing to build at home should always pay. A second world on credit should pay, but
only after about four to five months, and ruin a company that buys it before it earns anything. `npm run simulate -- --borrow
15000 --repay --buy "Farm World"` with builds on both worlds plays it; `src/sim/expansion.test.js` holds it.

## Solvency (`solvency`)

What the bank does about a company that owes too much (M3.2 and M3.4, decisions D-166 to D-170, D-180 and D-182), at the end of each
week. Cash below zero is a missed payment, and becomes debt. While the debt is more than `warningDebtShare` of everything the
company owns, cash included, the bank warns it. If a warned company misses a payment with its debt above `seizureDebtShare`, the
bank takes worlds, cheapest first, until the debt is back within that share. Cash is never taken, and a company that keeps paying
keeps its worlds. A company left with debt and no worlds is dissolved.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `warningDebtShare` | 0.65 | debt ÷ everything owned | 0.55-0.7 | When warnings start. Ordinary expansion peaks at about 0.52. Close to `credit.limitShare` (0.5), a dip in galaxy prices brings warnings to a company that only borrowed what it was allowed. Must be below 1. |
| `seizureDebtShare` | 0.75 | debt ÷ everything owned | 0.7-0.85 | Above this, a missed payment costs a warned company worlds. The gap from `warningDebtShare` is the time a player has to react: about a week once cash has run out. Must be below 1; below `warningDebtShare` it counts as equal to it. |
| `seizureShare` | 1 | fraction of a world's worth | 0.9-1 | What a seized world takes off the debt; anything beyond the debt is paid to the company. Below 1 the rest is a penalty. Once debt passes this share, each seizure leaves the rest deeper in debt: at 0.8, every company that ignored its warnings lost all its worlds in test runs. |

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
System 1 and travels there. System 1's worlds are neutral: no company can own them, so they are never for sale.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `companyCash` | 10000 | credits | 3000-20000 | The company's cash at the start. A Farm or Mine costs about 1,000-1,500 with its goods, a Factory about 4,500 or more. Much lower and the company can't build until it trades; much higher and the first choices stop mattering. |
| `homeWorldBuildings` | `["Farm"]` | building type ids | | Buildings already standing on the home world, free. Each must be one a Farm World can have; others are skipped. `[]` starts the home world empty. |

## Rivals (`rivals`)

Rival companies. Each starts like the player's: a home Farm World with the `start` buildings, and `start.companyCash` plus
`starting_credits` in company cash. They fly at the player's speed and pay the same prices and loan rates.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `count` | 3 | companies | 0 to `maxCount` | What the New Universe form starts with. More rivals compete for worlds and push down the galaxy price of what they all make. |
| `maxCount` | 6 | companies | 1-10 | The most the form accepts. The galaxy gets one more guaranteed Farm World for each, so many more crowd out other classes. |
| `cashBuffer` | [1500, 3000] | credits a world, lowest and highest | 1000-5000 | Cash a rival keeps back for each world it owns; each draws its own. Below `factories.cashReserve` its Factories stop buying after every build. Higher makes rivals slower and safer. |
| `maxDebtShare` | [0.25, 0.4] | share of collateral, lowest and highest | 0.1-0.5 | The most a rival will owe; each draws its own. `credit.limitShare` caps it anyway. Loan rates climb steeply past 0.35, so higher makes rivals grow faster and fail more often. |
| `maxPaybackDays` | [50, 100] | days, lowest and highest | 20-150 | The slowest payback, interest counted, a rival accepts; each draws its own. Lower makes rivals pickier and slower to grow. |
| `taste` | [0.7, 1.3] | multiplier, lowest and highest | 0.5-1.5 | How much a rival favors a finished good, drawn for each good. A wider spread makes rivals differ more and choose worse. |
| `lowestLevel` | 0.85 | galaxy price level | 0.5-0.95 | A rival won't add to a good if that would push its price below this (1 is usual). It decides how hard rivals press on prices: at 0.9 a player with one bread chain earns about what they would alone; at 0.8, about a third. |
| `administrationMargin` | 2 | ratio | 0-4 | A rival buys a world only if what it is appraised to earn (`worldValue`) is at least this many times what it would add to the rival's administration (`holdings`). At 2 rivals stop at about seven Farm Worlds, and have 4-6 worlds after 180 days. Higher keeps them smaller; at 0 they ignore the cost. |
| `plansCompared` | 3 | chains | 1-6 | How many chains a rival estimates each time it plans a world. More choose better and make the day slower. |
| `planDays` | 28 | days | 14-60 | How long before a rival plans a world again or looks in on it. Lower makes rivals react faster and the day slower. |
| `tradeMargin` | 0.15 | share of cost | 0.05-0.5 | The least profit for which a rival carries goods on a trip it is making anyway. |
| `tradeWalletShare` | 0.25 | share of wallet | 0.1-0.5 | The most of a world's wallet a rival plans to sell one load for. Higher empties small worlds. |

## Buildings (`buildings`)

How many buildings a world may hold, counting those under construction. A world's limit is `limitPerDecade`
for each power of ten of its maximum population above 10^`limitFloorLog10`, so it is set by the world's class:
Farm World 36, Earth-like 32, Metal World 24, Trading Post 11, Battle Station 8, Ice asteroid 3, an abandoned
station none. The limit is worked out when a world is made and saved with it, so a change applies to new
games only. Each building type also has its own limit, `maxPerWorld` in `buildings.json` (Farm and Mine 4,
Factory 8, Retail Center 3, 1 when a type has none). A world's value includes 500 per building slot, so these values also set
world values.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `limitPerDecade` | 4 | buildings per power of ten of population | 2-8 | How much one world can hold. Higher lets one world host a whole industry and makes expanding less necessary; lower pushes the company onto more worlds sooner. |
| `limitFloorLog10` | 2 | power of ten of population | 0-4 | Where worlds stop having room. Each step up takes `limitPerDecade` buildings off every world, which hits small stations and asteroids hardest. |

## Company storage (`storage` in `buildings.json`)

A mothballed building's storage doesn't count (M3.3, D-173).

Not a game_internals key: each building's `storage` is content, in `buildings.json`. A company keeps goods at
a world it owns up to the sum of its buildings' storage there (M2.2, D-97), measured in metric tons like a
ship's hold (D-101): 300 t holds 300 wheat or 30,000 jewelry. Held goods (a per-good setting at
each world, D-95) go into storage instead of the market until it is full; stock of goods not held sells to the
market at the end of each day.

| Building | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| Farm, Ranch, Mine, Well | 300 | tons each | 0-1000 | How much an extraction building lets its company hold, about 5 days of a Farm's output. Higher makes holding through a weak market free without a Warehouse; 0 means nothing is held until a Warehouse is built. |
| Factory | 50 | tons each | 0-500 | Storage beside a Factory, kept small (D-106): a flour mill on a Farm World makes about 19 t of flour a day (D-113), so a few days of held factory output needs a Warehouse. Goods the company's own buildings pass to its factories don't need room for the day. |
| Retail Center | 50 | tons each | 0-500 | Storage beside a Retail Center (M2.4). It sells what is in stock, so this only matters for goods the company holds to sell later. |
| Warehouse | 2000 | tons each | 500-10000 | What a Warehouse adds, about 33 days of a Farm's output, at 500 credits and 20 refinedMetal to build and 2 a day upkeep. Much higher (it was 10000) makes the limit meaningless; lower makes a second Warehouse (at most 2 per world) necessary for a chain's buffers. |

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
| `energyUnitCost` | 1 | credits per energy unit per day | 0.5-3 | The energy bill: `operationCosts.energy` × this. A Farm (10) pays 10 a day, a Mine (50) pays 50, so it weighs most on Mines, Wells and Factories. |
| `operationCosts.goods` (buildings.json) | Farm 0.5 chemicals, Ranch 5 wheat, Mine 0.2 chemicals, Well 0.05 metalComponents | units a day at full output | 0-5 | Goods a building uses up. Worlds that make none of a good import it dear, so small amounts matter: the Mine's 2 and the Well's 0.5 were cut in M2.7 (D-129) because they cost more a day than wages and energy together. Higher makes extraction pay only near a supplier. |

## Recipes (`recipes`)

`recipes.json` says what a Factory turns into what. Only raw goods have a value in `goods.json`; when the game
loads, every made good's value is derived from its recipe: `markup` × (the inputs' values + the cost of one
run), split evenly across the recipe's outputs and rounded up. A run's cost is the Factory's daily wages and
energy (the `production` block) ÷ its runs a day at `referenceRating`; a Factory runs `manufactorUnits` ×
rating ÷ 10 × `unitsPerRatePoint` times a day (3 at rating 5 with `manufactorUnits` 1). Changing either key, or `wagePerStaff`,
`energyUnitCost` or `unitsPerRatePoint`, re-prices every made good, compounding down long chains.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `markup` | 1.9 | × a run's costs | 1.85-2.5 | How much each stage adds. At ideal stock a market pays sellers 0.65 of a good's price, so a factory buying inputs and selling output through markets earns 0.65 × this × its costs: 1.235 at 1.9. Below about 1.85 recipes stop clearing 1.2 × their costs and the content test fails. Higher makes long chains dear fast: consumer goods go from about 3,000 at 1.9 to about 5,000 at 2.2. |
| `referenceRating` | 5 | world rating, 1-10 | 3-7 | The rating a run's cost is worked out at. Lower means fewer runs a day, so each run carries more of the Factory's upkeep and cheap goods (flour, glass) get dearer; higher does the opposite. Deep goods barely notice: their inputs dwarf the run cost. |

## Factories (`factories`)

A Factory runs the recipe it was set to (picked at build, switchable, M2.3). Each day it runs as often as its
capacity (`manufactorUnits` × the world's rating in the recipe's category ÷ 10 × `unitsPerRatePoint`), its
inputs and the takers for its output allow, with its experience adding runs (below): own factories that use the output, storage if held, then what the
market buys. Inputs come from the company's stock at the world first, including what its own extraction made
that day (no money moves, D-61), then are bought from the world's market. Factory inputs at a world are never sold
overnight (D-108). A world's ideal stock of a good counts what its Factories use beyond what its own buildings can
make (D-112), so drift brings in inputs the company doesn't make there.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `cashReserve` | 1000 | credits | 0-5000 | The default cash a company's factories and Retail Centers keep back when buying from the market (D-110); the player sets their own in the company window. At 1000 a company keeps about a week of one Farm's and one Factory's wages and energy. Higher leaves factories idle on thin cash; 0 lets purchases spend the company down to nothing before wages are due. |
| `experience.stageDays` | 20, 50, 120, 300, 730 | days run, rising | 10-1000 | When a Factory reaches each experience stage (D-123). Only days with at least one run count. Each stage takes about 2.5 times as long as the last, so gains slow down like a log curve. Shorter favours old Factories sooner; an empty list turns experience off. |
| `experience.stageBonus` | 0.05 | share of runs a day, per stage | 0.02-0.1 | What each stage adds: +25% runs at the fifth. Higher pushes more output into the market. Where a new Factory already meets demand the extra runs lower the good's price, so a chain can earn less as it ages, until goods can travel between worlds (D-126). |

Switching a Factory to another recipe for the same goods drops one stage; any other switch loses all its experience
(D-124). Switching back before it has run restores it.

A Factory's size is content, in `buildings.json` (D-113, M2.4):

| Field | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `manufactorUnits` | 1 | capacity points | 1-5 | Runs a day = this × rating ÷ 10 × `unitsPerRatePoint`: a bakery on a Farm World runs 6 times, 60 bread, about what that world's people buy. It was 5 until M2.4, when a bakery made 300 bread against 13 wanted. Change it together with the Factory's `energy` (20) so a run's cost, and so every made good's value, stays put; higher alone makes made goods cheaper and lets one Factory swamp a world's demand. |

## Demand (`demand`)

Each world's population buys a daily basket of finished goods (D-59, D-77, D-116), in three tiers: basic
(bread, clothing, glassware), comfort (prepared meals, furniture, jackets) and premium (electronics, consumer
goods, jewelry). Planets feed themselves, so raw goods are never in it. Its demand for a good is the amount ×
the world's demand scale, max(0, log10(population) − 4) (about 6.5 on a Farm World, 5.5 on an Earth-like world,
0 to 0.25 on a Trading Post) × the tier's factor there: the world class's weight for the tier × how far its
wallet health (balance ÷ healthy wallet) has phased the tier in. Retail Centers sell first (`retail`); built-in
retail covers the rest from market stock, with no money moving, since the market paid for its stock. Drift
refills what's short, paid by the world's wallet. The amounts are what make chains pay (M2.7, D-114, D-127): check
a change with `npm run simulate -- --chains`. A world's Factories add to its
demand for their inputs in pricing's ideal stock (see Factories), but not to what its population buys.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `tiers` | basic: bread 10, clothing 1.5, glassware 3.5; comfort: preparedMeals 8.5, furniture 2.5, jackets 2.5; premium: electronics 0.5, consumerGoods 0.5, jewelry 0.7 | units per scale point per day, by tier and good id | | Tuned so a whole basic or comfort chain, raw good to finished good, pays back in 30-60 days without a Retail Center; clothing, glassware and jackets take up to about 95 (D-127), because one Factory's output, not demand, limits them. A Farm World wants about 65 bread a day, a little more than one new bakery there makes (60). Premium goods round to about one a day on the richest worlds, too few for a Factory, and wait for trade routes (D-128). Raising an amount raises that good's price everywhere and what wallets spend on it (more drift, so more money parked in the galaxy, see `recirculation`); adding a good gives it demand on every world. Use real ids of finished goods from `goods.json`, never categories or raw goods. |
| `walletPhase` | comfort [0.5, 1], premium [1, 1.5] | wallet health, [from, to] | from 0-1.5, to above from | A tier isn't bought below `from` and is fully bought at `to`, linearly between; basic is always bought. A healthy wallet buys all its comfort goods and no premium ones. Lower values make poorer worlds buy dearer goods and spend their wallets faster. |
| `classWeights` | Farm World 1/0.4/0.1, Earth-like 1/1/0.5, Metal World 1/0.6/0.3, Trading Post 1/1/1, Battle Station 1/0.5/0.2 | share of each tier (basic/comfort/premium), by class | 0-2 | Which classes buy which tiers; a class or tier not listed is 1. Lower a weight to keep a tier off a class's markets. |
| `idealStockDays` | 10 | days of demand | 5-20 | A market's ideal stock of a basket good is at least this many days of its demand. Higher makes markets hold more, so prices react more slowly. |

## Retail (`retail`, and `retail` in `buildings.json`)

A company's Retail Center (M2.4, D-63, D-68, D-115) sells to its world's people before built-in retail: up to its
`retail` share of each basket good wanted that day, from the company's stock at the world first (a Factory's
output that day included), then from goods it buys from the local market while the market's price is below its
own. Its price is the market's buy price × `priceMarkup`; the world's wallet pays the company. Retail sales of
goods made on the world that day count toward money growth like production sold (D-117).

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `priceMarkup` | 1.1 | × the market's buy price | 1.05-1.5 | A Retail Center's margin. At 1.1 a center alone pays back in about 16 days on a Farm World and 25 on an Earth-like world. Lowered from 1.2 in M2.7: with M2.7's bigger basket 1.2 paid back in 7 days, which made it an automatic build (D-68). Higher makes centers pay on smaller worlds and drains wallets faster; at 1 a center earns nothing on goods it buys and sells own goods only at the market's price. |
| `retail` (buildings.json) | 40 | percent of each good's daily demand per center | 10-100 | How much of a world's demand one center serves; three serve it all at 34% or more. Higher makes one center enough; lower makes the second and third worth building. |
| Retail Center upkeep (buildings.json) | 150 a day (staff 2000, energy 50) | credits a day | 50-300 | What keeps a center from paying everywhere (D-68): at 40 a day it paid back in 4 days. Lower makes centers pay on poorer worlds. |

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
inflow ÷ `rate`) over its target, and that money is missing from world wallets. The target is world wallets within
10% of their start after 180 days with one chain running and no Retail Center (D-80, D-130); bigger setups drain
them further (about 18% with two mills and a Retail Center).

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `rate` | 0.6 | share of the gap per day | 0.1-0.8 | Raised from 0.1 in M2.4 and 0.3 in M2.7 (D-120), each time for a bigger basket. Lower lets money pool in the galaxy while world wallets drain and their prices fall; higher passes every swing straight to the worlds. |

## Galaxy prices (`priceIndex`)

What each good is worth across the galaxy (M2.5, decisions D-62, D-152, D-155). A good's galaxy price is its value ×
a level that starts at 1. Market prices, off-map deliveries (drift) and construction imports all start from it. Every
day the level closes `adjustRate` of its gap to

    ((off-map + used) ÷ (off-map + made)) ^ strength

where *made* and *used* are what companies' buildings made and their factories used that day, and *off-map* is the
industry outside the simulation. Making a good lowers its price everywhere, using it raises it, and goods passed between a
company's own buildings cancel out. What people buy sets the size of off-map industry but doesn't move prices (D-152),
and nothing moves by chance (D-153). Building values stay on the fixed value (D-141); world values, and so credit limits,
follow galaxy prices once a week (`worldValue`).

Off-map industry is each market's ideal stock ÷ `offMapStockDays`, without what company factories add to it, and
always enough inputs for its own output: about 1,660 bread and 2,640 flour a day in a default galaxy, where one bakery makes
about 60-70. The harness lists every level that moved.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `strength` | 2 | exponent | 1-3 | How hard prices answer. At 2, 10% more made is about 20% cheaper; one bread chain takes bread to 0.92 of its value, three to 0.79, six to 0.64. A bread chain pays back in 38-43 days at 2, 34-39 at 1 and 32-35 at 0, which turns the index off. Higher makes copying one chain pay less and slows new companies. |
| `adjustRate` | 0.1 | share of the gap per day | 0.03-0.3 | How fast. At 0.1 a price is half way after a week and 95% there after a month. Lower gives a company weeks at the old price; higher makes prices jump. |
| `min` | 0.5 | × value | 0.3-0.8 | The lowest a galaxy price goes, however much is made. |
| `max` | 2 | × value | 1.5-3 | The highest, however much factories use. |
| `offMapStockDays` | 10 | days | 5-20 | The size of off-map industry: the days it would take to make every market's ideal stock. Higher means a smaller one, so companies move prices more. |
| `minMarkets` | 40 | markets | 20-60 | A galaxy with fewer markets counts as if it had this many like its own, so one Factory can't swing a small galaxy's prices. A default galaxy has about 48. |

## World values (`worldValue`)

What a world is worth (M3.1 and M3.4, decisions D-157 to D-163 and D-179): its asking price, and its part of a company's value and credit limit.

    value = earningsShare × earningsDays × (what its chains would net a day), at least its building slots

The net is worked out for each class of world by running it until its market settles, moved with today's galaxy prices, and
scaled by how many people live there. Values are set when a game starts and at the end of each week. Finished buildings are
added at build cost. At the defaults a Farm World or an Earth-like world is worth about 67,000 and a Metal World 19,000;
stations and asteroids, whose people are too few to earn from, are worth their slots.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `earningsShare` | 0.6 | share of possible earnings | 0.4-0.8 | The discount for risk: prices may fall, and the chains still have to be built. Lower makes expanding easy and shrinks every credit limit, since worlds are most of a company's collateral; higher does the opposite. A Farm World bought with a loan overtakes staying home after about 90 days at 0.4, 125 at 0.6 and 160 at 0.8. It moves every planet class alike; stations follow `valuePerSlot`. |
| `earningsDays` | 90 | days | 30-180 | Days of earnings the share is taken of. It only multiplies `earningsShare`; change one or the other. |
| `peopleWealth` | 0.4 | × healthy wallet | 0.3-0.5 | How rich the people are taken to be. Company worlds settle at half to two thirds; 0.4 also stands in for the company's own output pushing prices down. Above 0.5 people start to buy comfort goods and `chains` is no longer the best set. |
| `valuePerSlot` | 750 | credits per building slot | 0-1500 | The least a world is worth, for places that can't earn: a Trading Post 8,250, a Battle Station 6,000. |
| `minimumValue` | 1500 | credits | 0-10000 | No world is worth less, an Abandoned Station with no slots included. |
| `chains` | bread, clothing and glassware chains and a Retail Center, for the three planet classes | buildings, `Type` or `Type:product` | | What each class is appraised as running. A test fails when adding or dropping a whole chain would earn clearly more; update the list after changing recipes, demand or building costs. A class not listed is worth its slots. |

## Holding worlds (`holdings`)

What it takes to own worlds (M4.1c, decisions D-198 to D-205), for the player's company and rivals alike, at the end of each week.
Without it an empty world was free to hold, and buying every one in reach did as well as any plan.

    administration of a world = administrationRate × (worlds beyond the home world) × its full value
    buildings needed = building slots ÷ slotsPerBuilding, rounded down, at least 1
    what the people pay for a world = its full price, at most saleWalletShare × the money they hold

Administration goes to the people of each world. The home world costs nothing, but it can be neglected. Neglect changes a world's value, so its
company's net worth and credit limit, and never what the world costs to hold. `npm run simulate` lists the administration each company paid.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `administrationRate` | 0.005 | share of full value a week, for each such world | 0.0025-0.01 | At 0.005 one extra Farm World costs about 335 a week, three about 3,000, ten about 33,500; about the 13th costs more than it can earn. Four well-run worlds end a year 6% poorer than at 0 (3% at 0.0025, 13% at 0.01). A company that puts every spare credit into empty worlds ends with about a quarter of what staying home brings, where at 0 it ended level. |
| `slotsPerBuilding` | 7 | slots | 5-12 | A Farm World needs 5 buildings running, an Earth-like world 4, a Metal World 3, a station or asteroid 1. Those under construction count, mothballed ones don't. One bread chain and the starting Farm are 5. Lower asks for more. |
| `neglectLoss` | 0.08 | share of value a week | 0.04-0.1 | A neglected world has 72% of its value left after 4 weeks and 51% after 8. Higher brings the bank sooner: a company that borrows to its limit and builds nothing is warned in week 14 at 0.08 and week 16 at 0.04. |
| `graceWeeks` | 8 | weeks | 4-12 | How long a company can hold a world before it can be neglected, from the day it got it; for a home world, from the start. |
| `lowestCondition` | 0.2 | share of full value | 0-0.5 | What a neglected world always keeps. |
| `recovery` | 0.05 | share of full value a week | 0.02-0.1 | How fast a world comes back once it has enough buildings running, or nobody owns it. |
| `saleWalletShare` | 0.5 | share of the people's money | 0.25-0.75 | What the people will pay at most. At 0.5 a Farm World whose people hold 52,000 brings 26,000. Near 1 a sale leaves them nothing to spend, and the market there stops. At 0 worlds can only be abandoned. |

## Money growth (`moneyGrowth`)

How the money supply grows with the economy (decisions D-54, D-74, D-76). Each day the galaxy is given the
day's new money and pays it straight on to every world whose buildings sold production into its market or
through a Retail Center (only output made and sold that day; company stock sold at the end of the day, and goods a
Retail Center bought or the company hauled in, don't count, D-99, D-117):
`salesShare` × those sales, at most `worldDailyCapShare` × its healthy wallet. The galaxy's own balance doesn't
change, so recirculation is unaffected. Profits companies take out of wallets come back where the activity
is, so busy worlds become richer markets; a world with no production gets nothing. M2.7 checked both values with
chains running and kept them (D-130): the share changes the home world's wallet, not what a chain earns.
`npm run simulate` shows their effect.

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
