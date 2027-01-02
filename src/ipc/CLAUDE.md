IPC handlers by feature. Each module exports `register<Feature>Handlers(deps)`, which `registerIpcHandlers()` in
`src/windowManager.js` calls once at startup.

## Rules

- **New channels go here, never in `src/windowManager.js`** (D-150, #50). Channels still there (saves, universe, navigation,
  trade, new game setup) move here a group at a time, when a change touches that group. In the end
  `windowManager.js` keeps only windows and the setup session.
- **Take the game through a getter**: `register*Handlers({ ipcMain, getCurrentGame, getMessageText })`. The game is
  replaced on every new game and load, so call `getCurrentGame()` inside each handler and never keep what it returns.
- **Create the logger inside the register function**, not when the module loads: tests mock `src/logger.js`, and a logger
  made at load time reaches the mock before the test has set it up.
- A handler checks its input, calls a module in `src/` and answers. Game rules don't belong here.
- Answers are plain data: `{ success: true, ... }`, or `{ success: false, reason }` with a localized text or, where the
  window needs both, `reason` as a code and `message` as the text. Handlers don't throw at the renderer.
- A new channel also needs the whitelist in `app/preload.js`. Test each module with a real game (`createTestGame()` in
  `src/testFixtures.js`); `src/windowManager.test.js` only checks that every channel is registered.

## Modules

- **companyHandlers.js**: everything the company window does. `get-player-companies`, `get-company-management-state`
  (with `credit` and `factoryCashReserve`), `get-company-dashboard`, `update-company-profile` (rename and description;
  the company's worlds take the new name), `get-company-worlds`, `transfer-to-company`, `borrow-from-bank`
  (`{ companyName, amount }`), `repay-bank` (`amount`, or `payOff: true` for all that is owed, read in the main process),
  `set-company-cash-reserve`, and `update-company-dividend-rate` / `issue-company-shares`, whose controls stay hidden until
  the stock market (D-149, #11). Results use `company_management.results.*`. `describeNameRefusal()` is shared with
  player creation.
- **economyHandlers.js** (M1.10): `get-economy-overview`, `get-world-economy` (`{ worldId }`), `get-good-economy`
  (`{ goodName }`), `get-building-estimate` (`{ worldId, buildingType, product }`, or `{ worldId, buildingId, product }` for a
  switch). Only worlds in explored systems (`src/economyPanel.js`); goods carry their galaxy price (`galaxy`, M2.5).
- **leaderboardHandlers.js** (M4.2): `get-leaderboard`, the companies by net worth and the news the player may see (`src/leaderboard.js`).
- **acquisitionHandlers.js** (M3.1): `get-world-offer` (the world the ship is at) and `buy-world` (`{ worldId, agreedPrice,
  agreedLoan }`), which answers `changed: true` with a new `offer` when it would now cost or borrow more; and for selling it (M4.1c),
  `get-world-sale-offer` and `sell-world` (`{ worldId, agreedPrice }`), which answers the same way when it would bring less.
- **buildingHandlers.js** (moved here in M3.3): `get-buildable-buildings`, `get-build-quote`, `construct-building`,
  `set-building-product`, and for mothballing `get-mothball-preview` and `set-building-mothballed` (both `{ buildingId,
  mothballed }`).
- **stockHandlers.js** (M2.2): `get-company-stock`, `set-stock-hold`, `load-company-stock`, `unload-to-company-stock`. Selling
  company cargo is `trade-goods` with `action: 'sell_company'`.
- **timeHandlers.js**: `advance-time`, returning `{ success, stopReason, daysAdvanced, notices, days, clock }` or
  `{ success: false, reason }`.
