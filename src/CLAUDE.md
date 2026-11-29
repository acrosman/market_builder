Overview of src files. These are backend modules that only run on the main process.

- **src/game.js** - Central state manager
  - `Game` class: Tracks universe, player, NPCs, corporations, turn/tick counters
  - Methods: `initializeGame()`, `jumpToSystem()`, `dockAtStation()`, `landOnPlanet()`, `takeOff()`, `advanceTicks()`
  - Uses `EventBus` for tick events
  - **Accessors**: All `Game` state is reached through accessor methods. Never read or
    write `game.player`, `game.universe`, `game.turn`, etc. directly from outside the class.
    - Read: `getUniverse()`, `getSettings()`, `getInternals()`, `getDataDirectory()`, `getEventBus()`,
      `getMarket()`, `getPlayer()`, `getNPCs()`, `getCorporations()`, `getTurn()`, `getTicks()`,
      `getExploredSystems()`
    - Write: `setPlayer()`, `setNPCs()`, `addNPC()`, `setCorporations()`,
      `addCorporation()`, `setTurn()`, `setTicks()`, `setExploredSystems()`, `addExploredSystem()`
    - `universe`, `settings`, `eventBus`, and `market` are session-scoped collaborators set
      in the constructor and have no setters. `Market` caches its own universe reference and
      stellar objects subscribe to tick events at setup, so swapping either on a live `Game`
      would desync them — build a new `Game` instead (that is what `loadGame()` does).
    - Lookups: `findCorporation(name)`, `findStellarObject(id)`, `hasExploredSystem(id)`
    - Setters validate types and throw `TypeError` on bad input; the array getters
      (`getNPCs()`, `getCorporations()`, `getExploredSystems()`) return shallow copies, so
      use `addNPC()`/`addCorporation()`/`addExploredSystem()` to append
  - **Messages**: `getMessage(key, vars, fallback)` resolves localized result text from
    `game_messages.json`. All `reason`/`message` values returned to the renderer go through it.
  - **Serialization**: `getSaveData()`, `saveGame()` and `static loadGame()` delegate to
    `src/persistence.js`. Passengers delegate to `src/passengers.js`, and take off / jump / dock / land
    delegate to `src/navigation.js`; each module takes the game as its first argument

- **src/trader.js** - Base class for entities that trade and move
  - `Trader` class: Common functionality for Player and NPC
  - Properties: `id`, `location`, `ship`, `credits`, `cargo`
  - Methods: `moveTo()`, `addCargo()`, `removeCargo()`, `canAfford()`, `addCredits()`, `removeCredits()`, `getCargoQuantity()`
  - Both Player and NPC extend this class
  - **Usage**: Always use Trader methods instead of direct property manipulation for credits and cargo

- **src/player.js** - Player character (extends Trader)
  - Additional properties: `dockedAt`, `landedOn`, `shipEnergy`, `shipMaxEnergy`, `energyPerJump`, `energyRecharge`, `stats`
  - Filesystem access for loading ship data
  - Inherits all Trader methods for movement and cargo management

- **src/npc.js** - AI traders (extends Trader)
  - Additional properties: `type`, `homeSystem`, `currentSystem` (alias for `location`)
  - Overrides `moveTo()` to keep `currentSystem` synchronized
  - Inherits all Trader methods for movement and cargo management

- **src/universe.js** - World generation
  - `Universe`: Container for systems and stellar objects
  - `System`: Star systems with connections (jump routes graph)
  - `createUniverse()`: Procedural generation function
  - Graph algorithms: `findShortestPath()` for jump route planning

- **src/stellarObject.js** - Stellar object class (planets, stations, asteroids)
  - `StellarObject`: Full state tracking for each location
  - **Capabilities**: Boolean flags in `capabilities` object indicating what CAN exist: `{ market: true, buildings: true, shipyard: false, shields: true, ... }`
  - **Important distinction**: `capabilities.shields` (boolean, CAN have shields) vs `getShieldStrength()` (calculated number from built Shield Generator buildings)
  - **Population**: Object with `{ current, limit, growthRate }` - starts at percentage of limit based on `initialPopulationPercent` range, grows automatically each tick
  - **Buildings**: Object tracking built buildings by type: `{ "Warehouse": { count: 2 }, "Mine": { count: 1 } }`
  - **Construction Queue**: Array of buildings under construction: `[{ type: "Mine", ticksRemaining: 5 }]` - advances automatically each tick
  - **Shields/Cannons**: NOT direct properties - calculated via `getShieldStrength()` and `getCannonStrength()` from Shield Generator/Cannon building counts
  - **Fighters**: Integer count stored directly, starts at 0, modified via `addFighters()`
  - **Market/Shipyard State**: Objects tracking inventory, prices, construction queues when capability enabled
  - **Productivity Modifiers**: 0-10 ratings for `metal`, `food`, `chemicals`, `energy` - modify production building effectiveness
  - Methods: `addBuilding(type, buildingsData)` (queues construction), `removeBuilding()`, `getMarketStock()`, `adjustMarketStock()`, `getShieldStrength()`, `getCannonStrength()`, `addFighters()`, `updatePopulation()`, `calculateValue()`, `onTick(data)` (automatic time-based updates)
  - **Construction** (`constructBuilding(type, buildingsData, creditSupport, { goodsData, internals })`):
    - Pays the build credits plus the build-cost goods, bought from this world's own market through
      `quotePurchase()` at the current price. If the market lacks the goods, construction is refused;
      there are no imports yet
    - Each building type is built at most once per world (`hasBuildingOrConstruction()`), built or queued
    - Buildings with `"buildable": false` in buildings.json are never supported or offered
  - **EventBus Integration**: Subscribes to tick events during game initialization for automatic updates (population growth, construction advancement)

- **src/corporation.js** - Economic entities
  - Tracks owned assets (stellar objects, ships, goods inventory)
  - Asset valuation methods
  - Player and NPC corporations

- **src/market.js** - Market stocking and trades
  - `Market` class (built by `Game` with its internals): `initializeMarkets()`, `quoteTrade()`,
    `buyGood()`, `sellGood()`, `calculateCargoUsed()`
  - Trades require the trader to be docked at or landed on the market, then go through at the quoted total.
    Results carry a localized `message` from `market.*` in `game_messages.json`
  - Market stock changes go through `StellarObject.adjustMarketStock()`, never direct inventory writes

- **src/pricing.js** - All pricing. Pure functions, no I/O
  - `pricingContext(world, good, goodsData, internals)`, `unitPrice(stock, ctx, side)` (unrounded),
    `tradeLimit(ctx, internals)`, `quote(world, good, quantity, side, goodsData, internals)`,
    `quotePurchase(world, goods, goodsData, internals)` (several goods, each in limit-sized transactions)
  - **One flat unit price per transaction**, from the stock before the trade; the price moves after it (see
    `docs/DYNAMIC_PRICING.md`). A transaction may trade at most `tradeLimit()` units
  - **Every trade path prices through `quote()`**: player trades and construction materials now, and
    factory inputs and sales of output as they arrive. Don't compute a price any other way
  - Invariants the round-trip tests rely on: the buy price never rises with stock, the sell ratio is at most
    `MAX_SELL_RATIO` (0.8), `walletFactor` is at most 1, the per-trade limit holds, and unit prices round to
    whole credits in the market's favour (buys up, sells down, never below 1). Totals are exactly quantity ×
    unit price; prices are never shown or charged in fractions of a credit
  - Tuning is the `pricing` block of `data/game_internals.json`; see `docs/TUNING.md`

- **src/persistence.js** - Save and load
  - `getSaveData(game)`, `saveGame(game, filename)`, `loadGame(saveDataOrFilename)`
  - Saves carry `saveVersion` (`SAVE_VERSION`). A save without the current version is refused with
    `UnsupportedSaveError` (`code: 'UNSUPPORTED_SAVE_VERSION'`), which the interface shows as
    `save_load.unsupported_version`. This is not the same as `schemaVersion` in `data/game_internals.json`,
    which versions the shipped tuning file and is never saved
  - The player's company is saved by name (`corporationName`) and re-linked on load

- **src/serialization.js** - `toPlainData()` / `restoreFields()`, behind every persisted class
  - **Every persisted class implements `toJSON()` and `static fromJSON()` with these helpers.**
    `toJSON` saves all of the instance's own fields; `fromJSON` builds the object with its constructor and
    restores every saved field. Name only the exceptions: values derived from content (recomputed on load,
    e.g. `StellarObject.populationGrowthDivisor`) and references to other objects (saved by name)
  - This replaces hand-written field lists, which silently dropped any field nobody added to them (#39).
    **Don't write a field list for a persisted class.** The round-trip tests in `src/persistence.test.js`
    fail if a field is lost
  - Persisted classes: `Player`, `NPC`, `Corporation`, `System`, `StellarObject`

- **src/testFixtures.js** - Shared test fixtures from real classes: `createTestPlayerData()`,
  `createTestSettings()`, `createTestUniverse()` (three real systems and stellar objects). Prefer these to
  plain-object mocks in tests that save, load or tick

- **src/contentCache.js** - Cached loader for content files under `data/`
  - `loadContent(fileName, dataDirectory)` returns parsed, deep-frozen JSON, cached by path
  - **Use this instead of `fs.readFileSync` for content files.** They never change while the
    game runs. Treat what it returns as read-only and copy before modifying
  - Deliberately not used for save files (always read fresh), `universe.js` name lookups
    (re-read on purpose so tests can vary the name pools), or `windowManager.js` (its tests mock `fs`)

- **src/internals.js** - `loadInternals()` reads `data/game_internals.json`, the
  language-independent tuning (issue #24). `Game` takes it as an optional third constructor
  argument (defaulting to the shipped file) and exposes it through `getInternals()`. Internals are
  never written to save files. New tuning values go here, not in `game_settings.json`

- **src/eventBus.js** - Pub/sub event system
  - **Direct listener methods**: `on(eventName, callback)`, `once()`, `emit()`, `clear()`, `listenerCount()`
  - **Subscriber interface**: `subscribe(eventName, subscriber)` - object-based subscription where subscriber implements `onEventName()` methods (e.g., `onTick()`, `onGameEnd()`)
  - Used for tick events: `eventBus.emit('tick', { ticks, delta, action })`, where `ticks` is
    the cumulative game clock and `delta` is the ticks elapsed in this event (always 1 today).
    Time-based subscribers must use `delta`; see the Time System section in the root `CLAUDE.md`
  - Direct listeners unsubscribe with returned function: `const unsubscribe = eventBus.on('tick', cb); unsubscribe();`
  - Subscribers unsubscribe with `eventBus.unsubscribe('tick', subscriber)`
  - **Pattern choice**: Use subscriber interface for objects with lifecycle (StellarObject), direct `on()` for simple callbacks
