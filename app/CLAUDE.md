All interface code lives in this directory tree.

- **index.html** - Main menu
- **new_game.html/js** - Universe creation (parameters) → player_creation flow
- **player_creation.html/js** - Character creation form → initializes game
- **game.html/js** - Main gameplay interface
  - Location display with dynamic images
  - Ship status panel
  - Action buttons (context-sensitive: jump/dock/land/takeoff), and the Time controls (wait a day, a week, or
    until something happens) sending `advance-time`
  - Static labels in `game.html` use `data-message`, filled at startup; the clock shows the day of the
    week, the week and the tick of the day, counted from 1
  - Console for messages (uses template system)
  - Modals: player status, corporation status, jump planner, universe map (in `modalManager.js`); company management (`companyModal.js`); build menu (`buildingsModal.js`) and its confirmation (`buildConfirmModal.js`, M1.8); trade (`tradeModal.js`); company stock (`stockModal.js`, M2.2)
- **images** - This is for universal game images, like the logo. These images cannot be overridden by the data directory content.

## Shared patterns

- **Action buttons** (`.action-btn`): `navigationHandlers` disables them all while an action is in flight
  (jump, jump sequence, dock, land, take off, build, wait) and re-enables them after. A button that must
  stay disabled whatever happens (a jump while docked or landed, a feature not built yet) carries
  `data-unavailable="true"`. Buttons rendered mid-action start disabled
- **One listener per result channel**: `window.api.receive()` adds a listener on every call and there is no
  way to remove one, so register each channel once in `init()`. A flow that needs a result (the jump
  sequence) waits through state the single listener checks, never a new `receive()`
- **Time reports**: an action result's `notices` are shown with `message:time.notices.<type>`, then one
  `time.day_summary` line for each day in `days` on which the player has buildings running (D-52); see
  `_showTimeReport()` in `navigationHandlers.js`
- **Build menu** (D-50, D-60, D-72), `buildingsModal.js`: `openBuildingsModal(world)` works for any world of the player's and
  fetches `get-build-menu` with its id (M1.8). It shows the world's `slots`, how long an order takes and the orders on
  their way; each type its count against
  `maxPerWorld`, one row per building of the type (`createInstanceRow()`, `templates/building-instance.html`)
  with its own crop picker, and `fillProductPicker()` for what a new one makes. Build opens the
  confirmation; a building's Switch invokes `set-building-product` with `{ worldId, buildingId, product }`, then calls
  `updateLocationDisplay()`, since the location display lists the buildings of the world the player is at. A type that can't be built shows the main process's `refusal` instead of Build.
  World properties list `buildingSummary` (grouped by type and product, with a count), `constructionSummary`
  and `buildingSlots`
  - **Confirming a build (M1.8, D-132, #70):** `buildConfirmModal.js` shows `get-build-quote` (each good's local and
    imported cost, total, who pays, arrival). Confirm invokes `place-build-order` with that total as `agreedTotal`;
    when the price has risen the window shows the new quote and waits for another Confirm. Nothing else may build
  - **Worlds tab (M1.8, D-134):** the company window's list of its worlds (`get-company-worlds`,
    `templates/company-world.html`), each with travel time, orders on their way and Manage Buildings, which opens the
    build menu for it. It took the place of the Trade Routes placeholder; P1 marks routes on these worlds
  - **Recipes (M2.3):** a Factory's `products` are its recipes, each with a `recipe` description (`inputs`,
    `outputs`, `runsPerDay`, `perDay`). `isRecipePicker()` spots them; the pickers are relabelled Recipe and
    `showRecipeDetails()` writes `construction.menu.recipe_details` into `.building-recipe-details` (new) or
    `.building-instance-recipe` (each Factory), following the selected option. A Factory with no recipe (built
    before M2.3) says `construction.menu.no_recipe`; Switch sets one through `set-building-product`
  - **Factory experience (M2.6):** a finished Factory's instance carries `experience` and `outlook` (its own runs,
    margin and stage by recipe, used for its recipe details). `showExperience()` writes
    `construction.menu.experience` (or `experience_top`) into `.building-instance-experience`, adding
    `experience_switch` while the picked recipe would drop a stage
  - **Company cash reserve (M2.3, D-110):** the company window's Finance tab has a Factory Cash Reserve field
    filled from `factoryCashReserve` in the company state; Set Reserve invokes `set-company-cash-reserve`
    through `runMoneyAction()`
  - Layout: Switch sits on its building's row beside the picker, and Build on the new building's picker line
    (`.building-new`); both are narrower than `.action-btn`'s full width
  - **Retail Center (M2.4):** a building's `retail` share shows in its benefits line
    (`construction.menu.benefits.retail`)
  - The day's console line is `time.day_summary_factories` (naming `inputs`) on days the company's factories
    bought inputs, `time.day_summary` otherwise
- **Company stock** (M2.2, D-95 to D-98): an Owner Stockpile button sits next to Buildings at a world the company
  controls and opens `stockModal.js` (`modals/company-stock.html`, one `templates/stock-item.html` row per good).
  It shows what `get-company-stock` returns (storage, each good's stock, hold setting, company and own cargo, and
  each building that makes something, Factories by recipe, with `marketFull`), and invokes `set-stock-hold`, `load-company-stock` and
  `unload-to-company-stock` (`source: 'company'` or `'player'`); results go to `#stock-action-message` and the
  console, and the panel re-renders from the main process. The trade window lists the company's cargo in
  `#company-cargo-section` and sells it with `trade-goods` `action: 'sell_company'`; hold space counts company
  cargo (`playerState.companyCargo`); every hold-space display (ship status, trade window) weighs both through
  `gameHelpers.calculateHoldMass(playerState, goodsData)`
  - **Retail tab (M2.4, D-119):** the modal has Stock and Retail tabs (`gameHelpers.selectTab()`). Retail renders
    `state.retail`: one `templates/retail-item.html` row per basket good (tier, wanted today, and the last day's
    Retail Center sales, market and shortfall), and one `company_stock.retail.center_line` per Retail Center

- Load HTML templates from `app/templates/` or `app/modals/` via shared helpers (`window.gameHelpers.loadTemplate()` in renderer modules)
- Use available shared helpers in `app/gameHelpers.js`: `selectTab(root, tabName)` (tabs marked `role="tab"
  data-tab`, panels `role="tabpanel" data-tab-panel`; `companyModal.js` still has its own, see debt), `showTravelAndOrders(root, world, resolveMessageText)` (order time and incoming orders of a world, M1.8), `resolveMessageText(messageKey, vars, fallback)`, `loadTemplate(templatePath)`, `calculateCargoMass(cargo, goodsData)`, `calculateHoldMass(playerState, goodsData)` (own plus company cargo), `replaceMessageVariables(message, vars)`, `applyMessageLabels(root, resolveMessageText)`, `logClientError(message, error)`. A page outside the game window loads `../shared/messageUtils.js` and `gameHelpers.js` before its own script (see `new_game.html`)
- For new cross-module utility logic, add it to `app/gameHelpers.js` and export it via `window.gameHelpers` instead of duplicating per file
- See Code Style: No HTML in JS rule
- CSS files in `app/css/` (one per page + shared)
- `.hidden` (base.css) is `display: none !important`, so it beats any component's `display` rule. Don't add per-component `.x.hidden` overrides
- **Modal pattern**: Fetch from `app/modals/`, create overlay div, append modal content, add close handlers
- **Renderer tests**: shared jsdom fixtures live in `app/testFixtures.js` (modal shell, mocked context, a message resolver backed by the real `game_messages.json`, a fetch mock that serves the real files under `app/`, and `createIpcMock()`, a `window.api` whose `receive()` piles up listeners like the real one)

### Modal modules

Every modal is its own module. `modalManager.js` holds only the shared machinery (`loadModal`, `closeModal`, `displayErrorMessage`, the overlay's close handlers) and delegates.

- A new modal goes in its own file, `app/<name>Modal.js`, with its markup in `app/modals/`. Follow `companyModal.js` / `tradeModal.js`: an IIFE exporting `init(context)` plus its `open…` functions on `window.<name>Modal` and `module.exports`.
- `modalManager.init()` passes each module the game context plus `loadModal` and `closeModal`. Register the new module there, add a delegating entry to the manager's API, and add its `<script>` to `game.html` **before** `modalManager.js`.
- Callers always go through `window.modalManager.*`, never a modal module directly.
- A modal that runs actions shows each result where the player is looking **and** in the console: the company
  window uses its `#company-action-message` status line (`.is-error` for refusals) plus `addMessage()`;
  the trade window uses `#trade-error`.
- Player status, corporation status, universe map and jump planner still live in `modalManager.js`. They move out in a PR of their own with no other changes.

### Localized labels in markup

Static text in modal and template markup comes from `data-message` attributes holding a `game_messages.json` key:

```html
<h4 data-message="trade.buy_heading"></h4>
```

- `loadModal` fills every `[data-message]` element after the modal's `onLoad` runs, including rows `onLoad` appended. Anything added later must call `window.gameHelpers.applyMessageLabels(root, resolveMessageText)` itself.
- Put the attribute on a leaf element: filling it replaces its children. Text with values in it (`Trading at {locationName}`) is set from JS with `resolveMessageText(key, vars)`.
- A test in `modalManager.test.js` fails if any `data-message` key in the pages in `app/`, `app/modals` or `app/templates` is missing from `game_messages.json`.
- Pages outside the game window (such as `new_game.html`) fill their own labels: `applyMessageLabels(document, window.gameHelpers.resolveMessageText)`.
- **Data directory pattern**: Thread `dataDir` parameter through constructors (defaults to `data/default/en-us`), use `path.join(__dirname, '..', dataDir, 'file.json')` for file access

### Template Loading Pattern

When building dynamic UI content, **always** use HTML templates:

1. **Create template file**: Place in `app/templates/` or `app/modals/`
2. **Load template**: `const template = await window.gameHelpers.loadTemplate('./templates/file.html')`
3. **Insert into DOM**: `container.innerHTML = template` or create wrapper div
4. **Populate data**: Use `querySelector()` and `textContent` to fill in dynamic values

**Example**:

```javascript
// Load template
const itemTemplate = await window.gameHelpers.loadTemplate('./templates/item.html');
const itemDiv = document.createElement('div');
itemDiv.innerHTML = itemTemplate;
const item = itemDiv.firstElementChild;

// Populate with data
item.querySelector('#item-name').textContent = name;
item.querySelector('#item-price').textContent = price;

// Add to DOM
container.appendChild(item);
```

**Why**: Separates presentation (HTML) from logic (JS), maintains security (prevents XSS), supports localization, and keeps code maintainable.
