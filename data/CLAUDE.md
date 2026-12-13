All game content data is in this directory. In theory the game could be configured to load data from different subdirectories. The `default` directory is the default game messages, with US English messages in `en-us`. If the game is translated into other languages the default location would be in a new language encoding directory like `es-mx` (Mexican Spanish), `en-gr` (British English), or `jp` (Japanese).

Within that pattern the files are as follows:

- **game_settings.json** - Core config (starting ship, credits, data directory path)
- **game_messages.json** - Localized text with token replacement (e.g., `{playerName}`, `{systemName}`)
  - Load with: `addMessage('messages:game_start')` (group) or `addMessage('message:navigation.jump_success', { systemName })`
- **ships.json**, **goods.json**, **buildings.json**, **stellarObjects.json** - Game content definitions
- **recipes.json** - What a building turns into what (M2.1): keyed by recipe id, `{ label, building, category,
  inputs, outputs }`; outputs may be several goods
- **images/** - Asset files organized by type/class

To support new languages/variants, copy entire `data/default/en-us/` directory and update `data_directory` in game_settings.json.

## Content rules (checked by `src/content.test.js`)

- **goods.json** (D-64, D-90): no `inputs` (recipes live in recipes.json). Only goods no recipe makes (raw
  goods, and military goods until P6) carry a `value`; a made good's value is **derived when content loads**
  (`src/goods.js`) and a stored one is refused. Read goods through the catalog (`loadGoods()`,
  `Market.getGoodsData()`), never `loadContent('goods')`, or made goods have no value.
- **recipes.json** (`src/recipes.js`, `validateRecipes()`; the loader throws on any problem):
  - `building` exists and has `manufactorUnits`, and no upkeep goods (they would make values circular).
  - `category` is metal, food, chemicals, energy or `general` (the world's average rating, D-92).
  - `inputs` and `outputs` name real goods with positive quantities; outputs are never raw goods.
  - Every raw good is in some building's `products` and some recipe's inputs; every intermediate or finished
    good has a recipe (military excepted); no loop.
  - **Viability:** every recipe, at ideal prices on a `recipes.referenceRating` world, earns at least 1.2 ×
    (inputs + one run's wages and energy). Recipe batch sizes keep a run's cost small next to cheap inputs.
- **buildings.json:**
  - Every good in `buildCost.goods` and `operationCosts.goods` is a real good id from goods.json, never a
    category such as `metal` or `food`. Build-cost goods are whole units, 20 or fewer per good.
  - Every building has a `label` (the name players see) and a `buildable` flag. Only buildings that do
    something are `true`; the rest stay `false` until they have an effect.
  - `products` lists what a production building can be set to make (D-50): real **raw** good ids. Every
    buildable building with a `farming` or `mining` rate has at least one (Farm: four crops; Ranch: livestock;
    Mine: metalOre, silica, rareEarths; Well: water, crudeOil, naturalGas).
  - `maxPerWorld` (optional, whole number 0 or more) is how many of the type one world may hold, built and under
    construction (D-71). Without it the type is limited to 1.
  - `storage` is how many units of goods (any goods, counted alike) the building lets its company keep at the
    world (M2.2, D-97): Farm, Ranch, Mine and Well 300, Factory 50, Warehouse 2000. A company's capacity at a world
    is the sum over its finished buildings there (`storageCapacity()` in src/economy/companyStock.js).
- **stellarObjects.json:** classes carry no `buildingLimit`. A world's building limit comes from its
  `populationLimit` and the `buildings` block of game_internals.json (D-65, `src/buildings.js`).
- Every `image` path in ships.json and buildings.json exists.

## game_internals.json

`data/game_internals.json` sits outside the language packs and holds language-independent tuning
(issue #24), so a translated pack doesn't have to copy it. Load it with `loadInternals()` from
`src/internals.js`, or read it from a game through `game.getInternals()`. **New tuning values go
here.** Older language-independent keys (`starting_credits`, `food_per_person`,
`population_growth_divisor`, the non-text parts of `starting_system`) still live in
`game_settings.json` until a PR moves them along with their readers; the TODO is in `src/internals.js`.

The `buildings` block sets each world's building limit (M1.5). The `production`, `demand`, `drift` and `recirculation` blocks drive the daily economy (M1.4), and
`moneyGrowth` sets how new money follows production sales (M1.6, D-54); `recipes` sets the markup and
reference rating made goods' values are derived with (M2.1, D-64); `demand.basket`
is keyed by good ids from goods.json, like the other content ids below, and holds finished goods only (populations
consume them; planets feed themselves, so raw goods never belong in it). `pricing.stockCapMultiple` is where a
market stops buying (M1.7).

The `money` block sets every balance a new game starts with besides the player's `starting_credits` and
the company's `start.companyCash`. All of them are endowed through `src/economy/money.js`, so the audit
balances; never give a holder credits any other way.

Some internals name content ids: `galaxy.typeWeights` is keyed by stellar object types from
`stellarObjects.json`, and `start.homeWorldBuildings` lists building types from `buildings.json`. They are
ids, not display text, so a language pack keeps them as they are.

**Every key is documented in two places, in the PR that adds it** (#47):
- a `comment` object inside its block, keyed by the value's name: what it controls in game terms, units,
  a sensible range, what breaks outside it, and what it interacts with. Readers ignore `comment`
- a row in `docs/TUNING.md`, the guide for people tinkering with the game

Code reading a key keeps a default for missing or invalid values, and a test checks the shipped file
matches it (see `getPricingTuning` in `src/pricing.js`).

## Reading content files

Use `loadContent(fileName, dataDirectory)` from `src/contentCache.js`, not `fs.readFileSync`.
Content files never change while the game runs. The cache returns parsed, **deep-frozen** JSON, so
treat anything you get back as read-only and copy before modifying.
