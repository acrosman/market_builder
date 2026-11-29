# Tuning the Game

This guide is for anyone who wants to change how the game plays: prices, growth, and the other numbers
behind the simulation. You don't need to change any code.

## Where the numbers live

| File | What it holds | Translated? |
|---|---|---|
| `data/game_internals.json` | Simulation tuning: pricing now, and more as the economy grows | No, one copy for every language |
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

**Watch `tradeLimitShare`.** One trade happens at a single price, so the limit is what stops round trips
paying. At 0.1, buying a good and selling it straight back never makes money, and loses at least 11%
wherever ideal stock is 10 or more. At about 0.2 a round trip can break even, and above that it can pay.
The round-trip tests in `src/pricing.test.js` check the shipped value; run `npm test` after changing it.

## Adding a new tuning value

If you're changing the code as well as the numbers:

- Put the value in `data/game_internals.json`, inside the block for its system, or a new block.
- Give it a `comment` entry in the same block: what it controls, units, range, and interactions.
- Add a row to this guide.
- Give the code a default, so a missing or invalid value still works, and test that the shipped file
  matches it (see `src/pricing.test.js`).
