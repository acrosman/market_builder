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
  - Modals: player status, corporation status, jump planner, universe map (in `modalManager.js`); company management and build menu (`companyModal.js`); trade (`tradeModal.js`); company stock (`stockModal.js`, M2.2)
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
- **Build menu** (D-50, D-60, D-72): the modal shows the world's `buildingSlots`; each type its count against
  `maxPerWorld`, one row per building of the type (`createInstanceRow()`, `templates/building-instance.html`)
  with its own crop picker, and `fillProductPicker()` for what a new one makes. Build sends
  `construct-building` with `{ buildingType, product }`; a building's Switch invokes `set-building-product` with
  `{ buildingId, product }`. A type that can't be built shows the main process's `refusal` instead of Build.
  World properties list `buildingSummary` (grouped by type and product, with a count), `constructionSummary`
  and `buildingSlots`
- **Company stock** (M2.2, D-95 to D-98): a Company Stock button sits next to Buildings at a world the company
  controls and opens `stockModal.js` (`modals/company-stock.html`, one `templates/stock-item.html` row per good).
  It shows what `get-company-stock` returns (storage, each good's stock, hold setting, company and own cargo, and
  each producing building with `marketFull`), and invokes `set-stock-hold`, `load-company-stock` and
  `unload-to-company-stock` (`source: 'company'` or `'player'`); results go to `#stock-action-message` and the
  console, and the panel re-renders from the main process. The trade window lists the company's cargo in
  `#company-cargo-section` and sells it with `trade-goods` `action: 'sell_company'`; hold space counts company
  cargo (`playerState.companyCargo`)

- Load HTML templates from `app/templates/` or `app/modals/` via shared helpers (`window.gameHelpers.loadTemplate()` in renderer modules)
- Use available shared helpers in `app/gameHelpers.js`: `resolveMessageText(messageKey, vars, fallback)`, `loadTemplate(templatePath)`, `calculateCargoMass(cargo, goodsData)`, `replaceMessageVariables(message, vars)`, `applyMessageLabels(root, resolveMessageText)`, `logClientError(message, error)`. A page outside the game window loads `../shared/messageUtils.js` and `gameHelpers.js` before its own script (see `new_game.html`)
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
