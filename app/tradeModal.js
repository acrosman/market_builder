(function () {
  // Context set by modalManager.init(): api, addMessage, resolveMessageText, updateLocationDisplay,
  // updateShipStatus, plus the manager's shared loadModal and closeModal.
  let _ctx = {};

  /**
   * Receive the shared modal context. Called by modalManager.init().
   * @param {Object} context - Shared context.
   * @param {Object} context.api - window.api IPC bridge.
   * @param {Function} context.addMessage - Display a message in the console.
   * @param {Function} context.resolveMessageText - Resolve a localized message string.
   * @param {Function} context.updateLocationDisplay - Refresh the location display.
   * @param {Function} context.updateShipStatus - Refresh the ship status panel.
   * @param {Function} context.loadModal - modalManager.loadModal.
   * @param {Function} context.closeModal - modalManager.closeModal.
   * @returns {void}
   * @example
   * window.tradeModal.init({ api, addMessage, resolveMessageText, updateLocationDisplay, updateShipStatus, loadModal, closeModal });
   */
  function init(context) {
    _ctx = context || {};
  }

  /**
   * Open the trade modal for buying/selling goods and loading passengers.
   * @param {Object} stellarObject - The stellar object to trade with.
   * @returns {Promise<void>}
   * @example
   * await window.tradeModal.openTradeModal(locationState.stellarObject);
   */
  async function openTradeModal(stellarObject) {
    const resolveMessageText = _ctx.resolveMessageText;
    const title = await resolveMessageText('trade.modal_title');

    await _ctx.loadModal(title, './modals/trade.html', async () => {
      const modalContent = document.querySelector('.modal-content');
      if (modalContent) {
        modalContent.classList.add('wide');
      }

      /**
       * Display an error message in the trade modal.
       * @param {string} message - Error message to display.
       */
      function showTradeError(message) {
        const errorDiv = document.getElementById('trade-error');
        if (errorDiv) {
          errorDiv.textContent = message;
          errorDiv.classList.remove('hidden');
        }
      }

      /**
       * Hide the error message in the trade modal.
       */
      function hideTradeError() {
        const errorDiv = document.getElementById('trade-error');
        if (errorDiv) {
          errorDiv.classList.add('hidden');
        }
      }

      /**
       * Show a main-process result. On success, log it, refresh the game screen, and reopen this modal with
       * the market's new stock and prices so the player can trade again; otherwise show the error.
       * @param {{success: boolean, message: string}} result - IPC result.
       * @returns {Promise<void>}
       */
      async function handleTradeResult(result) {
        if (!result.success) {
          showTradeError(result.message);
          return;
        }

        _ctx.addMessage(result.message);
        await _ctx.updateLocationDisplay();
        await _ctx.updateShipStatus();

        const refreshed = await _ctx.api.getLocationState();
        const updatedObject = refreshed?.objects?.find(obj => obj.id === stellarObject.id);
        if (updatedObject) {
          await openTradeModal(updatedObject);
        } else {
          _ctx.closeModal();
        }
      }

      /**
       * Ask the main process to price an order. Failures come back as `{ success: false, message }`.
       * @param {string} goodName - Good id.
       * @param {number} quantity - Units.
       * @param {'buy'|'sell'} action - Trade direction.
       * @returns {Promise<Object>} The quote, or a failure result.
       */
      async function requestQuote(goodName, quantity, action) {
        try {
          const result = await _ctx.api.invoke('get-trade-quote', {
            stellarObjectId: stellarObject.id,
            goodName,
            quantity,
            side: action
          });
          if (result) return result;
        } catch (error) {
          window.logger.error('Error requesting trade quote:', error);
        }
        return { success: false, message: await resolveMessageText('errors.quote_failed') };
      }

      /**
       * Build one buy or sell row from the trade item template. The row shows the market's current unit
       * price, the most one trade may move, and the quoted total for the quantity typed. Every unit in a
       * trade costs the same; the price changes after the trade.
       * @param {string} template - trade-item.html markup.
       * @param {Object} row - Row data.
       * @param {string} row.goodName - Good id.
       * @param {string} row.displayName - Good label.
       * @param {number} row.quantity - Units available or held.
       * @param {'buy'|'sell'} row.action - Trade direction, for the quote.
       * @param {boolean} [row.forCompany=false] - The company's goods in the hold (M2.2, D-96): sold with the
       *   `sell_company` action, the credits going to the company.
       * @returns {Promise<HTMLElement>} Populated row element.
       */
      async function buildTradeRow(template, { goodName, displayName, quantity, action, forCompany = false }) {
        const goodDiv = document.createElement('div');
        goodDiv.innerHTML = template;
        const container = goodDiv.firstElementChild;

        let quantityKey = action === 'buy' ? 'trade.available_quantity' : 'trade.cargo_quantity';
        if (forCompany) {
          quantityKey = 'trade.company_cargo_quantity';
        }
        container.querySelector('#good-name').textContent = displayName;
        container.querySelector('#good-quantity').textContent = await resolveMessageText(quantityKey, { quantity });

        // A one-unit quote carries the market's current unit price (whole credits) and its per-trade limit.
        const unitQuote = await requestQuote(goodName, 1, action);
        container.querySelector('#good-price').textContent = unitQuote.success
          ? await resolveMessageText('trade.unit_price', { price: unitQuote.unitPrice })
          : unitQuote.message;
        const limitEl = container.querySelector('.trade-limit');
        if (unitQuote.success) {
          limitEl.textContent = await resolveMessageText('trade.trade_limit', { limit: unitQuote.tradeLimit });
        }

        const input = container.querySelector('#trade-quantity-input');
        input.max = unitQuote.success ? Math.min(quantity, unitQuote.tradeLimit) : quantity;
        input.setAttribute('data-good', goodName);
        input.setAttribute('data-action', action);

        const totalEl = container.querySelector('.trade-total');
        const totalKey = action === 'buy' ? 'trade.quote_buy_total' : 'trade.quote_sell_total';
        let latestRequest = 0;
        input.addEventListener('input', async () => {
          const request = ++latestRequest;
          const units = parseInt(input.value, 10);
          if (!(units > 0)) {
            totalEl.textContent = '';
            return;
          }

          const quoted = await requestQuote(goodName, units, action);
          const text = quoted.success ? await resolveMessageText(totalKey, { total: quoted.total }) : quoted.message;
          // A slower reply to an earlier keystroke must not overwrite a newer total.
          if (request === latestRequest) {
            totalEl.textContent = text;
          }
        });

        const btn = container.querySelector('#trade-btn');
        let buttonKey = action === 'buy' ? 'trade.buy' : 'trade.sell';
        if (forCompany) {
          buttonKey = 'trade.sell_for_company';
        }
        btn.textContent = await resolveMessageText(buttonKey);
        btn.setAttribute('data-good', goodName);
        btn.setAttribute('data-action', forCompany ? 'sell_company' : action);

        return container;
      }

      /**
       * Append a paragraph with localized text to a container.
       * @param {HTMLElement} container - Parent element.
       * @param {string} messageKey - Message key.
       * @returns {Promise<void>}
       */
      async function appendMessageParagraph(container, messageKey) {
        const p = document.createElement('p');
        p.textContent = await resolveMessageText(messageKey);
        container.appendChild(p);
      }

      const locationState = await _ctx.api.getLocationState();
      if (!locationState) return;

      const playerState = locationState.playerState;
      // TODO(#43): get-ships-data duplicates get-ship-data; migrate this caller when one is removed.
      const shipsData = await _ctx.api.invoke('get-ships-data');
      const shipData = shipsData[playerState.ship];
      const goodsData = await _ctx.api.invoke('get-goods-data');

      document.getElementById('trade-heading').textContent = await resolveMessageText('trade.heading', {
        locationName: stellarObject.name
      });

      const cargo = playerState.cargo || {};
      const companyCargo = playerState.companyCargo || {};
      // The company's goods take hold space too (D-96).
      const cargoUsed = window.gameHelpers.calculateCargoMass(cargo, goodsData) +
        window.gameHelpers.calculateCargoMass(companyCargo, goodsData);
      const cargoCapacity = shipData.cargoCapacity;

      document.getElementById('trade-cargo-space').textContent = await resolveMessageText('trade.cargo_space_value', {
        used: cargoUsed.toFixed(2),
        capacity: cargoCapacity
      });

      const goodsToBuyDiv = document.getElementById('goods-to-buy');
      goodsToBuyDiv.innerHTML = '';

      if (stellarObject.marketState && stellarObject.marketState.inventory) {
        const inventory = stellarObject.marketState.inventory;
        if (Object.keys(inventory).length === 0) {
          await appendMessageParagraph(goodsToBuyDiv, 'trade.no_goods');
        } else {
          const tradeItemTemplate = await window.gameHelpers.loadTemplate('./templates/trade-item.html');
          for (const [goodName, quantity] of Object.entries(inventory)) {
            if (quantity > 0) {
              const good = goodsData[goodName];
              const row = await buildTradeRow(tradeItemTemplate, {
                goodName,
                displayName: good?.label || goodName,
                quantity,
                action: 'buy'
              });
              goodsToBuyDiv.appendChild(row);
            }
          }
        }
      } else {
        await appendMessageParagraph(goodsToBuyDiv, 'trade.no_market');
      }

      const goodsToSellDiv = document.getElementById('goods-to-sell');
      goodsToSellDiv.innerHTML = '';

      if (Object.keys(cargo).filter(k => k !== 'passengers').length === 0) {
        await appendMessageParagraph(goodsToSellDiv, 'trade.cargo_empty');
      } else {
        const tradeItemTemplate = await window.gameHelpers.loadTemplate('./templates/trade-item.html');
        for (const [goodName, quantity] of Object.entries(cargo)) {
          if (goodName === 'passengers') continue;
          if (quantity > 0) {
            const good = goodsData[goodName];
            const row = await buildTradeRow(tradeItemTemplate, {
              goodName,
              displayName: good?.label || goodName,
              quantity,
              action: 'sell'
            });
            goodsToSellDiv.appendChild(row);
          }
        }
      }

      // The company's goods in the hold sell for the company (M2.2, D-96).
      const companyCargoSection = document.getElementById('company-cargo-section');
      const companyCargoDiv = document.getElementById('company-cargo-to-sell');
      const companyGoods = Object.entries(companyCargo).filter(([, quantity]) => quantity > 0);
      if (companyGoods.length > 0 && companyCargoSection && companyCargoDiv) {
        companyCargoSection.classList.remove('hidden');
        companyCargoDiv.innerHTML = '';
        const tradeItemTemplate = await window.gameHelpers.loadTemplate('./templates/trade-item.html');
        for (const [goodName, quantity] of companyGoods) {
          const row = await buildTradeRow(tradeItemTemplate, {
            goodName,
            displayName: goodsData[goodName]?.label || goodName,
            quantity,
            action: 'sell',
            forCompany: true
          });
          companyCargoDiv.appendChild(row);
        }
      }

      const invalidQuantityText = await resolveMessageText('trade.invalid_quantity');
      document.querySelectorAll('.trade-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          hideTradeError();

          const goodName = btn.dataset.good;
          const action = btn.dataset.action;
          const input = btn.parentElement.querySelector('.trade-quantity');
          const quantity = parseInt(input.value, 10);

          if (!(quantity > 0)) {
            showTradeError(invalidQuantityText);
            return;
          }

          let result;
          try {
            result = await _ctx.api.invoke('trade-goods', {
              action,
              goodName,
              quantity,
              stellarObjectId: stellarObject.id
            });
          } catch (error) {
            window.logger.error('Error trading goods:', error);
            result = { success: false, message: await resolveMessageText('errors.trade_failed') };
          }

          await handleTradeResult(result);
        });
      });

      const population = stellarObject.population;
      const passengerInfo = document.getElementById('passenger-info');
      const passengerControls = document.getElementById('passenger-controls');
      const noPassengersInfo = document.getElementById('no-passengers-info');

      // TODO: this willingness formula duplicates the main process's passenger rules.
      // The renderer should ask the main process for the available count instead.
      const populationPercent = (population.current / population.limit) * 100;
      let availablePassengers = 0;

      if (populationPercent < 25) {
        availablePassengers = 0;
      } else {
        const willingPercent = ((populationPercent - 25) / 75) * 50;
        availablePassengers = Math.floor((population.current * willingPercent) / 100);
      }

      if (availablePassengers === 0) {
        passengerInfo.textContent = await resolveMessageText('trade.passengers.none_seeking');
        passengerControls.classList.add('hidden');
        noPassengersInfo.textContent = await resolveMessageText(population.current < (population.limit * 0.25)
          ? 'passengers.population_too_low'
          : 'trade.passengers.none_available');
      } else {
        passengerInfo.textContent = await resolveMessageText('trade.passengers.seeking_count', {
          count: availablePassengers.toLocaleString()
        });
        passengerControls.classList.remove('hidden');
        noPassengersInfo.textContent = '';

        const passengerInput = document.getElementById('passenger-count');
        const passengerCargoInfo = document.getElementById('passenger-cargo-info');

        const availableCargoSpace = cargoCapacity - cargoUsed;
        const maxPassengersFromCargo = Math.floor(availableCargoSpace * 10);
        const maxPassengers = Math.min(availablePassengers, maxPassengersFromCargo);

        passengerInput.max = maxPassengers;
        passengerInput.value = 0;

        passengerInput.addEventListener('input', async () => {
          const count = parseInt(passengerInput.value) || 0;
          const cargoNeeded = (count / 10).toFixed(2);
          passengerCargoInfo.textContent = await resolveMessageText('trade.passengers.load_mass', { cargoNeeded });
        });

        const invalidLoadText = await resolveMessageText('trade.passengers.invalid_load_count');
        document.getElementById('load-passengers-btn').addEventListener('click', async () => {
          hideTradeError();

          const count = parseInt(passengerInput.value);

          if (count <= 0) {
            showTradeError(invalidLoadText);
            return;
          }

          const result = await _ctx.api.invoke('load-passengers', {
            stellarObjectId: stellarObject.id,
            passengerCount: count
          });

          await handleTradeResult(result);
        });
      }

      const passengersInCargo = cargo.passengers || 0;
      const passengersInCargoSection = document.getElementById('passengers-in-cargo-section');

      if (passengersInCargo > 0) {
        passengersInCargoSection.classList.remove('hidden');

        const passengersInCargoInfo = document.getElementById('passengers-in-cargo-info');
        passengersInCargoInfo.textContent = await resolveMessageText('trade.passengers.on_board', {
          count: passengersInCargo.toLocaleString()
        });

        const unloadPassengerInput = document.getElementById('unload-passenger-count');
        const unloadPassengerCargoInfo = document.getElementById('unload-passenger-cargo-info');

        const availablePopulationSpace = population.limit - population.current;
        const maxUnloadPassengers = Math.min(passengersInCargo, availablePopulationSpace);

        unloadPassengerInput.max = maxUnloadPassengers;
        unloadPassengerInput.value = 0;

        unloadPassengerInput.addEventListener('input', async () => {
          const count = parseInt(unloadPassengerInput.value) || 0;
          const cargoFreed = (count / 10).toFixed(2);
          unloadPassengerCargoInfo.textContent = await resolveMessageText('trade.passengers.unload_mass', { cargoFreed });
        });

        const invalidUnloadText = await resolveMessageText('trade.passengers.invalid_unload_count');
        document.getElementById('unload-passengers-btn').addEventListener('click', async () => {
          hideTradeError();

          const count = Math.floor(unloadPassengerInput.valueAsNumber);

          if (isNaN(count) || count <= 0) {
            showTradeError(invalidUnloadText);
            return;
          }

          const result = await _ctx.api.invoke('unload-passengers', {
            stellarObjectId: stellarObject.id,
            passengerCount: count
          });

          await handleTradeResult(result);
        });

        document.getElementById('unload-all-passengers-btn').addEventListener('click', async () => {
          hideTradeError();

          const result = await _ctx.api.invoke('unload-passengers', {
            stellarObjectId: stellarObject.id,
            passengerCount: maxUnloadPassengers
          });

          await handleTradeResult(result);
        });
      } else {
        passengersInCargoSection.classList.add('hidden');
      }
    });
  }

  const api = {
    init,
    openTradeModal
  };

  if (typeof window !== 'undefined') {
    window.tradeModal = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
