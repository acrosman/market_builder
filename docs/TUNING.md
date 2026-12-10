# Tuning the Game

This guide is for anyone who wants to change how the game plays: prices, growth, and the other numbers
behind the simulation. You don't need to change any code.

## Where the numbers live

| File | What it holds | Translated? |
|---|---|---|
| `data/game_internals.json` | Simulation tuning: pricing, money, the new game galaxy, the starting package and the calendar now, and more as the economy grows | No, one copy for every language |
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

## Calendar (`calendar`)

Time is counted in ticks. Days and weeks (7 days) are worked out from the tick clock, and the day's
business (production, upkeep, interest and the rest, as they arrive) runs once at the end of each day.

| Key | Default | Units | Range | What changing it does |
|---|---|---|---|---|
| `ticksPerDay` | 10 | ticks | 8-15 | How many ticks make a day. A jump costs 1-20 ticks (about 10.5 on average) and docking, landing and taking off 1 each, so at 10 a day is about one jump. Lower makes travel cost more days of production and upkeep; higher makes travel nearly free. Only ticks are saved, so changing it moves the day shown for an existing save. |
| `advanceCapDays` | 28 | days | 7-56 | The most one advance-time click may pass, including "until something happens". Lower means more clicks to skip a quiet stretch; much higher lets one click skip events you should have reacted to. |

## Adding a new tuning value

If you're changing the code as well as the numbers:

- Put the value in `data/game_internals.json`, inside the block for its system, or a new block.
- Give it a `comment` entry in the same block: what it controls, units, range, and interactions.
- Add a row to this guide.
- Give the code a default, so a missing or invalid value still works, and test that the shipped file
  matches it (see `src/pricing.test.js`).
