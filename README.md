# Market Builder

[![Lint](https://github.com/acrosman/market_builder/actions/workflows/lint.yml/badge.svg?branch=main)](https://github.com/acrosman/market_builder/actions/workflows/lint.yml)
[![Test](https://github.com/acrosman/market_builder/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/acrosman/market_builder/actions/workflows/test.yml)

A trading game. Travel the universe, grow or harvest raw materials, create finished goods, sell them through companies, invest to company stock, and whatever else comes to mind over time.

Inspired by the old Capitalism and TradeWarz games. Meant to be some kind of intersection of the two.

## Project Structure

### Source Directory (`src/`)

The backend game logic runs in Electron's main process. Module-level detail for contributors is in
[src/CLAUDE.md](src/CLAUDE.md).

**Game state**

- **game.js** - `Game` class: the universe, player, NPCs, corporations, the tick clock and the event bus. All
  state is reached through accessor methods. Delegates movement, passengers and save/load to the modules below
- **navigation.js** - Take off, jump, dock and land. Each action advances game time
- **construction.js** - Building at the player's current world, and choosing what a Farm or Mine makes
- **time/** - The calendar (days and weeks from the tick clock), the clock that advances time, and the daily
  cycle that runs the day's business in a fixed order
- **passengers.js** - Loading passengers from a world's population and unloading them elsewhere
- **persistence.js** - Saving and loading games. Saves carry a version, and older saves are refused
- **serialization.js** - `toJSON()` / `fromJSON()` helpers used by every saved class

**Characters and companies**

- **trader.js** - `Trader` base class: location, ship, credits and cargo
- **player.js** - `Player` (extends `Trader`): docking and landing state, ship energy, statistics
- **npc.js** - `NPC` (extends `Trader`): AI traders
- **corporation.js** - `Corporation`: owned worlds, ships and goods, and their value
- **rivals/** - Rival companies: how they start, fly and act, and the strategies they play by

**Worlds and economy**

- **universe.js** - `Universe` and `System`, procedural generation (`createUniverse()`), and route finding
  (`findShortestPath()`)
- **galaxy.js** - New galaxy defaults and checks on the counts a player enters
- **startingPackage.js** - What a new company starts with: cash, and a home Farm World with a Farm
- **stellarObject.js** - `StellarObject`: planets, stations and asteroids, with population, buildings,
  construction and market stock. Grows and builds on every tick, and runs its economy once a day
- **market.js** - `Market`: stocks markets at game start and carries out trades
- **pricing.js** - Every price in the game, as pure functions. See [Dynamic Pricing System](docs/DYNAMIC_PRICING.md)
- **bank.js** - Company credit lines: limits, ratings, borrowing, repaying and weekly interest
- **companyValue.js** - What a company's buildings are worth, and what the bank lends against
- **economy/** - Closed money (`money.js` is the only code that changes a balance), world wallets, company
  finance, and the daily economy: production, upkeep, what populations consume, drift and recirculation.
  Tuning in `data/game_internals.json`, explained in [Tuning the Game](docs/TUNING.md)

**Infrastructure**

- **windowManager.js** - Registers every IPC handler between the interface and the game
- **eventBus.js** - `EventBus`: publish/subscribe for game events such as `tick`. Methods: `on()`, `emit()`,
  `clear()`, `listenerCount()`, plus `subscribe()` / `unsubscribe()` for objects with `onEventName()` methods
- **gameMessages.js** - Reads localized text from `game_messages.json`
- **contentCache.js** - Cached, read-only loader for the content files in `data/`
- **internals.js** - Loads the language-independent tuning in `data/game_internals.json`
- **logger.js** - Scoped logging on electron-log
- **testFixtures.js** - Shared test fixtures built from real classes

`shared/messageUtils.js` holds the `{token}` replacement used by both processes.

### Application Directory (`app/`)

The renderer process handles the interface. It has no Node.js access and talks to the main process only
through `preload.js`. Module-level detail for contributors is in [app/CLAUDE.md](app/CLAUDE.md).

**Screens**

- **index.html** / **interface.js** - Main menu: new game and load game
- **new_game.html/js** - Universe settings and a preview map of the generated galaxy
- **player_creation.html/js** - Character and company creation
- **game.html** / **game.js** - The main game screen: location and ship status, action buttons and the console

**Game screen modules**

- **navigationHandlers.js** - Jump, dock, land, take off, multi-jump routes, trading and building actions
- **commandParser.js** - Parses commands typed into the console
- **modalManager.js** - Shared modal machinery, plus the player status, corporation status, universe map and
  jump planner windows
- **companyModal.js** - Company management, with a list of your worlds
- **buildingsModal.js**, **buildConfirmModal.js** - The build menu, and confirming what a build costs
- **tradeModal.js** - Buying and selling at a market
- **gameHelpers.js** - Shared helpers (template loading, cargo mass, message labels) on `window.gameHelpers`

**Other**

- **preload.js** - Secure IPC bridge: the only channels the renderer may use
- **css/** - Stylesheets: `base.css` is shared, the rest belong to particular screens
- **modals/** - Modal markup
- **templates/** - Reusable HTML fragments
- **images/** - Interface images such as the logo. Game content images live in the data directory

### Time System

The game uses a tick-based time system to track the passage of time:

- **Ticks** - The fundamental unit of game time
- **advanceTicks()** - Advances game time by a specified number of ticks
- Actions consume ticks:
  - Jumping between systems: 1-20 ticks (varies by connection)
  - Docking at stations: 1 tick
  - Landing on planets: 1 tick
  - Taking off: 1 tick
- The tick count is displayed in the ship's clock interface
- Each tick advances emits a `tick` event on the EventBus with data:
  - `ticks` - Current total tick count (the cumulative game clock)
  - `delta` - Ticks elapsed in this event (always 1). Time-based systems must use `delta`, not `ticks`
  - `action` - The action that triggered the tick (e.g., 'jump', 'dock', 'land', 'takeoff')

The EventBus allows game systems to react to the passage of time by subscribing to tick events.

### Message Template System

The game uses a message template system for displaying text to players with dynamic content:

**Template Loading:**

- Messages are stored in `data/default/en-us/game_messages.json`
- Templates can be loaded as message groups (`messages:group_name`) or individual messages (`message:category.key`)
- Message groups display a title and multiple related messages
- Individual messages are processed with variable substitution

**Replacement Tokens:**
All tokens use the format `{tokenName}` and are replaced at runtime. Common ones include:

- `{playerName}` - Player's character name
- `{corporationName}` - Player's corporation name
- `{systemId}` - System ID number
- `{systemName}` - System name
- `{objectName}` - Stellar object name (planet, station, asteroid)
- `{savePath}` - File path for saved games
- `{destinationId}` - Destination system ID for jump sequences
- `{route}` - Formatted route display (e.g., "System 1 → System 31 → System 38")
- `{current}` - Current step number in a sequence
- `{total}` - Total steps in a sequence

**Usage Examples:**

```javascript
// Load a message group (displays title + all messages)
addMessage('messages:game_start');

// Load a single message with variable substitution
addMessage('message:navigation.jump_success', { systemName: 'Alpha Centauri' });

// Direct text (no template processing). Debugging only: player-facing text always comes from
// game_messages.json
addMessage('Custom message text');
```

**Message Categories:**

- `game_start` - Welcome messages and backstory
- `tutorial` - Getting started instructions
- `ui` - User interface messages
- `navigation` - Jump, dock, land, takeoff messages
- `passengers` - Loading and unloading passengers
- `trade` - The trade window
- `market` - Trade results
- `save_load` - Save and load operation feedback
- `jump_planner` - Multi-jump route planning messages
- `commands` - Console commands
- `construction` - The build menu and construction results
- `company_management` - The company window
- `settings` - Game settings interface messages
- `errors` - Error messages

### Main Entry Point

- **main.js** - Electron main process:
  - Window management, app lifecycle and security settings
  - Loads game settings and holds the current game
  - Hands IPC registration to `src/windowManager.js`

## Data Directory Structure

The game uses a configurable data directory system to support multiple languages and game configurations. By default, game data is stored in `data/default/en-us/`.

### Configuration Files

- **data/game_internals.json** - Simulation tuning shared by every language pack: pricing, money, the new game galaxy, and the starting package. Each block documents its own keys in a `comment` object. For what each value does and how to experiment safely, see [Tuning the Game](docs/TUNING.md).
- **game_settings.json** - Core game configuration including:
  - `data_directory` - Path to the active data directory (default: `data/default/en-us`)
  - `initial_ship` - Starting ship type for new players
  - `starting_credits` - Initial credits for new players
  - `food_per_person` - Food consumption per person (not read by any code yet)
  - `population_growth_divisor` - Divisor for population growth rate calculations (default: 1000000). A reproduction rate of 2 with divisor 1000000 equals 0.0002% growth per tick. Lower divisor = faster growth
  - `starting_system` - Configuration for the home system (System 1)
  - `pronoun_options` - Available pronoun sets for player creation

### Game Content Files

- **buildings.json** - Building types with properties:
  - `label` - Name shown to players
  - `buildable` - Whether players can build it. Only Farm, Ranch, Mine, Well, Factory, Retail Center and Warehouse
    are buildable for now; the others wait until they have an effect
  - `products` - What a production building can be set to make: a Farm grows wheat, yeast, cotton or wood, a
    Ranch raises livestock, a Mine extracts metal ore, silica or rare earths, and a Well pumps water, crude oil
    or natural gas. Each makes its product every day and sells it into its world's market, or stores it when the
    company holds that good there
  - `value` - Base value of the building
  - `image` - Path to building image
  - `retail` - For a Retail Center, the percent of each good a world's people buy each day that it can sell (40)
  - `storage` - Metric tons of goods the building lets its company keep at the world (Farm, Ranch, Mine and Well 300,
    Factory and Retail Center 50, Warehouse 2000). The player can load the company's stock into the ship's hold and unload it at
    another company world, or sell it at any market for the company
  - Energy, shields, and weapon capabilities
  - Production capabilities (manufacturing, farming, mining, etc.)
  - Build costs and operational costs. `buildCost.goods` names real goods from goods.json (20 units or fewer
    each), bought from the local market at its current price when you confirm the build. `maxPerWorld` is how
    many of a type one world may hold (1 when missing); a world's total is limited by its population

- **ships.json** - Ship types including:
  - `value` - Base value of the ship
  - `image` - Path to ship image
  - `price` - Purchase price
  - Combat stats (hitPoints, shields, weapons)
  - Cargo capacity and crew requirements
  - Energy consumption and recharge rates

- **goods.json** - Tradeable goods:
  - `value` - Base market value, for raw goods (and goods no recipe makes yet) only. A made good's value is
    derived from its recipe when the game loads (see [Production Chains](#production-chains))
  - `type` - Stage (raw, intermediate, finished)
  - `category` - Production category matching productivity modifiers (food, metal, chemicals, energy, general, military)
  - `finishedMass` - Weight/volume of finished product

- **recipes.json** - What factories turn into what, keyed by recipe id:
  - `label` - Name shown to players
  - `building` - The building that runs it (Factory); a Factory can run every recipe that names it
  - `category` - Whose world rating sets how many runs a day: food, metal, chemicals, energy, or `general` for
    the world's average rating
  - `inputs` / `outputs` - Goods one run uses and makes; a recipe may make several goods

- **stellarObjects.json** - Planet, station, and asteroid class definitions:
  - Type definitions (Planet, Space Station, Asteroid)
  - Class-specific properties (population limits, features, market capabilities)
  - `imagePath` - Directory containing images for each class

- **planet_names.json** - Name pool for randomly generated planets
- **station_names.json** - Name pool for randomly generated stations and asteroids

### Images Directory

The `images/` subdirectory contains all game assets organized by type:

- **images/stellar_objects/** - System and object images:
  - Class-specific subdirectories (Earthlike, FarmWorld, MetalWorld, etc.)
  - Each with `Surface/` and `Port/` subdirectories for landed/docked views
  - `Starfields/` - Background images for empty systems
  - System-specific images (System1.jpg, System1Surface.jpg, System1Port.jpg)

- **images/ships/** - Ship images referenced in ships.json
- **images/buildings/** - Building images referenced in buildings.json

### Creating Custom Data Sets

To create a custom language or game variant:

1. Copy the `data/default/en-us/` directory to a new location (e.g., `data/custom/fr-fr/`)
2. Translate/modify the JSON files and replace images as needed
3. Update the `data_directory` setting in your game_settings.json to point to the new location

All file paths in JSON files should be relative to the data directory root.

## Defining Goods

Goods in the game are defined in `goods.json` and control what can be traded, manufactured, and transported. The market system uses goods definitions to populate stellar object markets based on their productivity capabilities.

### Good Definition Structure

Each good is defined with the following properties:

```json
{
  "wheat": {
    "label": "Wheat",
    "value": 8,
    "type": "raw",
    "category": "food",
    "finishedMass": {
      "units": "metric tons",
      "mass": 1
    }
  }
}
```

**Required Properties:**

- **label** (string) - Human-readable display name for the good. Defaults to title-cased version of the key (e.g., "metalOre" → "Metal Ore"). Used in trading interfaces and player status displays
- **value** (number) - Base market value in credits, modified by local market conditions. Give it only to raw
  goods and goods no recipe makes (smallFighters, for now): every made good's value is derived from its recipe,
  and a good with both is refused when the game loads
- **type** (string) - Manufacturing stage in the production chain:
  - `raw` - Raw materials extracted or harvested (wheat, metalOre, crudeOil)
  - `intermediate` - Processed materials used in further production (flour, refinedMetal, plastics)
  - `finished` - Final products ready for consumption (bread, electronics, consumerGoods)
- **category** (string) - Production category that determines which markets stock this good:
  - `food` - Agricultural and organic products
  - `metal` - Metals and metal-based products
  - `chemicals` - Chemical products and petrochemicals
  - `energy` - Energy-related products (future use)
  - `general` - General consumer goods (stocked on all markets)
  - `military` - Military equipment and weapons
- **finishedMass** (object) - Physical properties of the good:
  - `units` - Unit of measurement (metric tons, kilograms, etc.)
  - `mass` - Weight/volume per unit (affects cargo capacity)

### Market Stocking System

Markets on stellar objects are populated based on the object's **productivity modifiers** defined in `stellarObjects.json`:

```json
"productivityModifiers": {
  "metal": 5,
  "food": 7,
  "chemicals": 6,
  "energy": 8
}
```

**How Market Stocking Works:**

1. **Category Matching** - Markets stock goods whose `category` matches their productivity modifiers
2. **Quantity Calculation** - Higher productivity modifier = more goods in stock:
   - Raw materials: modifier × 50 units (0-500)
   - Intermediate goods: modifier × 20 units (0-200)
   - Finished goods: modifier × 10 units (0-100)
3. **Price Variation** - Prices are inversely related to productivity:
   - High productivity = lower prices (abundant local supply)
   - Low productivity = higher prices (scarce local supply)
4. **General Goods** - Items with `category: "general"` are stocked on all markets at moderate levels

**Example:**

A Farm World planet with `"food": 10` productivity modifier will stock:

- Large quantities of food-category goods (wheat, water, bread, etc.)
- Lower prices for food goods (abundant local production)
- Normal quantities of general goods (furniture, clothing, etc.)
- Small or no stock of metal/chemical goods (low productivity)

### Adding New Goods

To add a new good to the game:

1. **Choose a category** that matches stellar object productivity modifiers
2. **Define the good** in `goods.json` with all required properties
3. **Give it a source:** a raw good needs a building that lists it in `products` and a recipe that uses it; a
   made good needs a recipe in `recipes.json` (and no `value`)
4. **Test market behavior** by creating a game and visiting planets with matching productivity

**Example - Adding a new food product:**

In `goods.json`:

```json
"cheese": {
  "label": "Cheese",
  "type": "finished",
  "category": "food",
  "finishedMass": {
    "units": "kilograms",
    "mass": 400
  }
}
```

and in `recipes.json` (milk would need a source of its own):

```json
"cheese": {
  "label": "Make cheese",
  "building": "Factory",
  "category": "food",
  "inputs": { "milk": 4, "yeast": 1 },
  "outputs": { "cheese": 2 }
}
```

This cheese will automatically appear on markets of planets with high food productivity, with quantities and prices based on their food modifier value.

### Production Chains

Recipes in `recipes.json` link goods into chains:

```
Raw: wheat → Intermediate: flour → Finished: bread (with yeast and water)
Raw: metalOre → Intermediate: refinedMetal → Intermediate: metalComponents → Finished: electronics
Raw: livestock → Intermediate: leather + meat → Finished: jackets, prepared meals
```

When the game loads it checks the recipes (every good exists, every raw good has a source and a use, no recipe
loop) and derives every made good's value: the recipe's markup × (its inputs' values + the cost of one
Factory run), split across its outputs. So a factory that buys its inputs and sells its output at ideal prices
always earns a margin, and changing a recipe re-prices everything downstream. The markup and the reference
rating are in `data/game_internals.json` (see [Tuning the Game](docs/TUNING.md)).

A Factory runs one recipe, picked when you build it and switchable from the build menu (from the next day). The
picker shows what the recipe uses and makes, its runs a day on that world, and about what it would earn a day at
today's prices. Each day a Factory runs as often as its world's rating, its inputs and the buyers for its output
allow. Inputs come from the company's own stock at the world first, including what its own Farms, Ranches, Mines
and Wells made that day, which costs nothing; the rest are bought from the local market, never taking company
cash below the Factory Cash Reserve set in the company window (1,000 credits until you change it). Output goes to
the company's next factory on the same world, then into storage if you hold that good, then to the market. A
chain on one world (wheat → flour → bread) runs end to end in a single day. A Factory makes about what one large
world's people buy of its product: a bakery on a Farm World bakes about 60 bread a day.

Some goods have more than one recipe: chemicals come from crude oil or natural gas, plastics from natural gas or
crude oil (with chemicals). One is a little dearer at normal prices, so it pays when the usual input is dear or
scarce locally. When recipes share a product, its value comes from the cheapest one.

A Factory gains experience on days it runs: 5% more runs a day at 20, 50, 120, 300 and 730 days run. Switching to
another recipe for the same goods costs one stage; any other switch loses it all. Switching back before the Factory
next runs costs nothing. The build menu shows each Factory's stage and what a switch would cost. More output isn't
always more money: once a world has all it wants of a good, extra units lower the price.

### Building

You build on a world, or change what its buildings make, while docked or landed there. Before anything is bought you
see what each good costs locally and imported, the total, and who pays. The company window's Worlds tab lists your
worlds and how far away each one is.

A building that loses money can be mothballed from the Buildings menu, and reopened later, both free and from the next
day. While mothballed it makes nothing, uses nothing and costs nothing, but it stores nothing either, so goods over the
storage you have left are put up for sale. A mothballed Factory loses a day of experience for each day off. The menu
shows what either would change a day before you confirm.

### Retail

Every world's people buy a basket of finished goods each day: basic goods (bread, clothing, glassware) everywhere,
comfort goods (prepared meals, furniture, jackets) as their wallet nears healthy, and premium goods (electronics,
consumer goods, jewelry) only when it is richer still. The world's class matters too: Farm Worlds buy few comfort
and premium goods, Trading Posts buy every tier. The market sells them what it has. A Retail Center sells first:
up to 40% of each good, from your company's stock at the world (today's factory output included), then from
goods it buys at the market, at a retail price above the market's. It pays on large, rich worlds and loses money
on small ones. The Owner Stockpile's Retail tab shows the world's basket, what your Retail Centers sold the last
day, what the market covered and what went short.

## Starting a Game

- The New Universe screen starts at 30 systems, 75 jump routes and 60 planets, stations and asteroids. Half
  the objects are planets, 30% stations and 20% asteroids, in every galaxy. Asteroids have no market.
- You start in System 1 with 1,000 credits of your own. You've inherited control of a company with 10,000
  credits and a home Farm World elsewhere in the galaxy, with a Farm already built. The opening messages say
  where it is, and its system is already on your map.
- Rival companies start alongside you, 3 unless you choose another number from 0 to 6. Each has the same start as
  you: a Farm World with a Farm, the same money, and a ship that flies at your speed. They build, borrow,
  trade and buy worlds by your rules, know only the systems they have visited, and pick what to make by what pays. What they
  make lowers its price for everyone.
- Company names must be unique and can't be "Independent", the name unowned worlds go by.

These numbers live in `data/game_internals.json`; see [Tuning the Game](docs/TUNING.md).

## Trading and Pricing

The game features a dynamic pricing system that adjusts buy and sell prices based on supply and demand factors. Each trade happens at the current price, and the price moves afterwards, so splitting a big order into several trades costs more. A market trades at most 10% of its ideal stock per transaction. You can trade while landed on or docked at any world with a market. For detailed information about how market prices are calculated, see [Dynamic Pricing System](docs/DYNAMIC_PRICING.md).

Money is closed: every credit comes from somewhere and goes somewhere. You trade with each world's own wallet, so a world that has spent its money pays less for goods and eventually stops buying. Construction pays the world it's built on, and goods its market can't supply are imported from the wider galaxy at a premium. You can move your own credits into your company from its Finance tab.

Your company has a credit line with the bank, on the company window's Credit tab, and you can borrow or repay from anywhere. The bank lends up to half of what your worlds, their buildings and your stock are worth; cash doesn't count. Interest is taken at the end of each week, from 1% to 3.5% of what you owed, rising with how much you owe against what you own.
