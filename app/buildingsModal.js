(function () {
  // Context set by modalManager.init(): api, addMessage, resolveMessageText, updateLocationDisplay, plus the
  // manager's shared loadModal, closeModal and openBuildConfirmModal.
  let _ctx = {};

  /**
   * Building effect fields shown in the build menu, in display order, with their message keys.
   * `cannonBurstOutput` is a [min, max] pair; the menu shows the max.
   */
  const BUILDING_BENEFITS = [
    ['storage', 'storage'],
    ['energyStorage', 'energy_storage'],
    ['shieldsMaxCharge', 'shield_capacity'],
    ['shieldsChargeRate', 'shield_recharge'],
    ['cannonBurstOutput', 'cannon_output'],
    ['bankSavings', 'savings_rate'],
    ['bankLoans', 'loan_capacity'],
    ['manufactorUnits', 'factory_units'],
    ['retail', 'retail'],
    ['farming', 'farming'],
    ['mining', 'mining'],
    ['recycling', 'recycling'],
    ['waterPurification', 'water_purification'],
    ['airPurification', 'air_purification']
  ];

  /**
   * Receive the shared modal context. Called by modalManager.init().
   * @param {Object} context - Shared context.
   * @param {Object} context.api - window.api IPC bridge.
   * @param {Function} context.addMessage - Display a message in the console.
   * @param {Function} context.resolveMessageText - Resolve a localized message string.
   * @param {Function} context.updateLocationDisplay - Refresh the location display.
   * @param {Function} context.openBuildConfirmModal - Ask the player to confirm a build (#70).
   * @param {Function} context.loadModal - modalManager.loadModal.
   * @param {Function} context.closeModal - modalManager.closeModal.
   * @returns {void}
   * @example
   * window.buildingsModal.init({ api, addMessage, resolveMessageText, updateLocationDisplay, openBuildConfirmModal, loadModal, closeModal });
   */
  function init(context) {
    _ctx = context || {};
  }

  /**
   * Format the build cost text shown in the buildings modal: the build credits, then each good with its
   * label, and what those goods cost now, including any imported from the galaxy because this market is short.
   * @param {Object} building - Build option from the main process ({ buildCost, goodsCost, goodsTotal,
   *   goodsImportTotal }).
   * @param {Function} resolveMessageText - Async message resolver.
   * @returns {Promise<string>} Localized build cost string.
   * @example
   * await formatBuildingCost({ buildCost: { credits: 500 }, goodsCost: [{ label: 'Refined Metal', quantity: 10 }], goodsTotal: 920 }, resolveMessageText);
   * // '500 cr, 10 Refined Metal (about 920 cr here)'
   */
  async function formatBuildingCost(building, resolveMessageText) {
    const credits = Number(building?.buildCost?.credits || 0).toLocaleString();
    const goodParts = await Promise.all(
      (building?.goodsCost || []).map(({ label, quantity }) =>
        resolveMessageText('construction.menu.cost_good', { quantity, goodName: label }))
    );

    if (goodParts.length === 0) {
      return resolveMessageText('construction.menu.cost_credits', { credits });
    }
    const goods = goodParts.join(', ');
    if (building.goodsTotal === null || building.goodsTotal === undefined) {
      return resolveMessageText('construction.menu.cost_goods_unavailable', { credits, goods });
    }
    const goodsTotal = Number(building.goodsTotal).toLocaleString();
    if (Number(building.goodsImportTotal) > 0) {
      return resolveMessageText('construction.menu.cost_goods_imported', {
        credits,
        goods,
        goodsTotal,
        importTotal: Number(building.goodsImportTotal).toLocaleString()
      });
    }
    return resolveMessageText('construction.menu.cost_goods_total', { credits, goods, goodsTotal });
  }

  /**
   * Build a short description of what a building provides.
   * @param {Object} buildingData - Building definition data.
   * @param {Function} resolveMessageText - Async message resolver.
   * @returns {Promise<string>} Localized summary of non-zero effects.
   * @example
   * await formatBuildingBenefits({ storage: 1000, mining: 5 }, resolveMessageText); // 'Storage +1000 • Mining +5'
   */
  async function formatBuildingBenefits(buildingData, resolveMessageText) {
    const effects = BUILDING_BENEFITS
      .map(([field, messageKey]) => {
        const raw = buildingData?.[field];
        const amount = Array.isArray(raw) ? Number(raw[1] || 0) : Number(raw || 0);
        return { amount, messageKey };
      })
      .filter(({ amount }) => amount > 0);

    if (effects.length === 0) {
      return resolveMessageText('construction.menu.no_benefits');
    }

    const parts = await Promise.all(effects.map(({ amount, messageKey }) =>
      resolveMessageText(`construction.menu.benefits.${messageKey}`, { amount })));
    return parts.join(' • ');
  }

  /**
   * Resolve image path for building thumbnails.
   * @param {string} imagePath - Relative image path from building data.
   * @param {string} dataDirectory - Configured game data directory.
   * @returns {string} Path suitable for renderer image src.
   * @example
   * getBuildingImageSrc('images/buildings/mine.jpg', 'data/default/en-us'); // '../data/default/en-us/images/buildings/mine.jpg'
   */
  function getBuildingImageSrc(imagePath, dataDirectory) {
    if (!imagePath) {
      return '';
    }
    return `../${dataDirectory}/${imagePath}`;
  }

  /**
   * Fill a product picker with every product a building can make, set to one of them.
   * @param {HTMLSelectElement} select - The picker.
   * @param {{goodName: string, label: string}[]} products - What the building can make.
   * @param {string|null} selected - Good id to select; the first product when missing.
   * @returns {void}
   * @example
   * fillProductOptions(select, building.products, 'wheat');
   */
  function fillProductOptions(select, products, selected) {
    for (const { goodName, label } of products) {
      const option = document.createElement('option');
      option.value = goodName;
      option.textContent = label || goodName;
      select.appendChild(option);
    }
    select.value = selected || products[0].goodName;
  }

  /**
   * Whether a build option's choices are a Factory's recipes (M2.3): each carries a `recipe` description.
   * @param {Object} building - Build option from the main process.
   * @returns {boolean} True for a Factory.
   * @example
   * isRecipePicker(building); // true for a Factory
   */
  function isRecipePicker(building) {
    return Array.isArray(building?.products) && Boolean(building.products[0]?.recipe);
  }

  /**
   * Show what the recipe chosen in a picker uses and makes, its runs a day here and its projected margin
   * (M2.3), in a details element, and keep it in step when the choice changes.
   * @param {HTMLSelectElement} select - Recipe picker.
   * @param {Object[]} products - The option's `products`, each with `recipe`.
   * @param {HTMLElement} detailsEl - Where the text goes.
   * @param {Function} resolveMessageText - Message resolver.
   * @param {Object<string, Object>} [outlook] - One Factory's own runs and margin by recipe (M2.6), used instead of
   *   the recipe's, which are a new Factory's.
   * @returns {Promise<void>}
   * @example
   * await showRecipeDetails(select, building.products, item.querySelector('.building-recipe-details'), resolveMessageText);
   */
  async function showRecipeDetails(select, products, detailsEl, resolveMessageText, outlook) {
    if (!select || !detailsEl) return;
    const listGoods = async (goods) => {
      const parts = [];
      for (const { label, quantity } of goods || []) {
        parts.push(await resolveMessageText('construction.menu.cost_good', { quantity, goodName: label }));
      }
      return parts.join(', ');
    };
    const render = async () => {
      const recipe = products.find(({ goodName }) => goodName === select.value)?.recipe;
      if (!recipe) {
        detailsEl.classList.add('hidden');
        return;
      }
      const { runsPerDay, perDay } = outlook?.[select.value] || recipe;
      detailsEl.textContent = await resolveMessageText('construction.menu.recipe_details', {
        inputs: await listGoods(recipe.inputs),
        outputs: await listGoods(recipe.outputs),
        runs: runsPerDay,
        perDay: perDay.toLocaleString()
      });
      detailsEl.classList.remove('hidden');
    };
    select.addEventListener('change', () => render());
    await render();
  }

  /**
   * Show a finished Factory's experience (M2.6), and what a switch would cost while another recipe is picked.
   * @param {HTMLSelectElement} select - The Factory's recipe picker.
   * @param {Object} instance - Build menu instance with `product`, `experience` and `outlook`.
   * @param {HTMLElement} experienceEl - Where the text goes.
   * @param {Function} resolveMessageText - Message resolver.
   * @returns {Promise<void>}
   * @example
   * await showExperience(select, instance, row.querySelector('.building-instance-experience'), resolveMessageText);
   */
  async function showExperience(select, instance, experienceEl, resolveMessageText) {
    const { experience, outlook } = instance;
    if (!experience || !instance.product || !experienceEl) return;
    const render = async () => {
      const key = experience.nextStageAt === null ? 'experience_top' : 'experience';
      const parts = [await resolveMessageText(`construction.menu.${key}`, experience)];
      const after = outlook?.[select.value];
      if (after && after.stage < experience.stage) {
        parts.push(await resolveMessageText('construction.menu.experience_switch',
          { stage: experience.stage, newStage: after.stage, newBonusPercent: after.bonusPercent }));
      }
      experienceEl.textContent = parts.join(' ');
      experienceEl.classList.remove('hidden');
    };
    select.addEventListener('change', () => render());
    await render();
  }

  /**
   * Fill a build menu item's picker for what a new building would make (D-50). Shown only for a production
   * building that can still be built here; it can't be changed when there is only one product. A Factory's
   * picker is labelled Recipe and shows the chosen recipe's details (M2.3).
   * @param {HTMLElement} item - The building item from `templates/building-item.html`.
   * @param {Object} building - Build option from the main process (`products`, `canBuild`, ...).
   * @param {Function} [resolveMessageText] - Message resolver, for a Factory's recipe details.
   * @returns {Promise<HTMLSelectElement|null>} The picker, or null when it isn't shown.
   * @example
   * const productSelect = await fillProductPicker(item, building, resolveMessageText);
   */
  async function fillProductPicker(item, building, resolveMessageText) {
    const products = Array.isArray(building.products) ? building.products : [];
    const productRow = item.querySelector('.building-product');
    const productSelect = item.querySelector('.building-product-select');
    if (products.length === 0 || !building.canBuild || !productRow || !productSelect) {
      return null;
    }
    fillProductOptions(productSelect, products, null);
    productSelect.disabled = products.length < 2;
    productRow.classList.remove('hidden');
    if (isRecipePicker(building)) {
      const label = productRow.querySelector('[data-message]');
      if (label) label.dataset.message = 'construction.menu.new_recipe_label';
      if (resolveMessageText) {
        await showRecipeDetails(productSelect, products, item.querySelector('.building-recipe-details'),
          resolveMessageText);
      }
    }
    return productSelect;
  }

  /**
   * Build one row for a building of this type at the world (D-72): its name and number, then either the time
   * left to build it or what it makes, with a Switch button when it could make something else. A Factory's row
   * shows its recipe and that recipe's details, or says it has none yet (built before M2.3).
   * @param {string} template - `templates/building-instance.html`.
   * @param {Object} building - Build option from the main process.
   * @param {Object} instance - One of `building.instances` (`id`, `number`, `product`, `built`, `ticksRemaining`).
   * @param {Function} resolveMessageText - Message resolver.
   * @param {number} worldId - The world, for the Switch button.
   * @returns {Promise<HTMLElement>} The row.
   * @example
   * const row = await createInstanceRow(template, building, building.instances[0], resolveMessageText, world.id);
   */
  async function createInstanceRow(template, building, instance, resolveMessageText, worldId) {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = template;
    const row = wrapper.firstElementChild;
    const label = building.label || building.type;
    row.dataset.buildingId = String(instance.id);
    row.querySelector('.building-instance-name').textContent =
      await resolveMessageText('construction.menu.instance_name', { label, number: instance.number });

    if (!instance.built) {
      const status = row.querySelector('.building-instance-status');
      status.textContent = await resolveMessageText('construction.menu.instance_ticks',
        { ticksRemaining: instance.ticksRemaining });
      status.classList.remove('hidden');
    }

    const products = Array.isArray(building.products) ? building.products : [];
    if (products.length > 0) {
      const productRow = row.querySelector('.building-instance-product');
      const select = row.querySelector('.building-instance-select');
      fillProductOptions(select, products, instance.product);
      select.disabled = !instance.built || products.length < 2;
      productRow.classList.remove('hidden');
      if (isRecipePicker(building)) {
        const productLabel = productRow.querySelector('[data-message]');
        if (productLabel) productLabel.dataset.message = 'construction.menu.recipe_label';
        if (instance.built && !instance.product) {
          const status = row.querySelector('.building-instance-status');
          status.textContent = await resolveMessageText('construction.menu.no_recipe');
          status.classList.remove('hidden');
        }
        await showRecipeDetails(select, products, row.querySelector('.building-instance-recipe'), resolveMessageText,
          instance.outlook);
        await showExperience(select, instance, row.querySelector('.building-instance-experience'), resolveMessageText);
      }
      if (instance.built && products.length > 1) {
        const switchButton = row.querySelector('.building-instance-switch');
        switchButton.classList.remove('hidden');
        switchButton.addEventListener('click', () => switchBuildingProduct(worldId, instance.id, select.value));
      }
    }
    return row;
  }

  /**
   * Ask the main process to switch what one finished building makes, close the build menu, and show the result
   * in the console: switched, or an order sent to a world elsewhere (M1.8). Redraws the location, which may be
   * showing the building.
   * @param {number} worldId - The world.
   * @param {number} buildingId - The building's instance id at this world.
   * @param {string} product - Good id to make from tomorrow.
   * @returns {Promise<void>}
   * @example
   * await switchBuildingProduct(3, 2, 'cotton');
   */
  async function switchBuildingProduct(worldId, buildingId, product) {
    _ctx.closeModal();
    let result;
    try {
      result = await _ctx.api.invoke('set-building-product', { worldId, buildingId, product });
      _ctx.addMessage(result?.success ? result.message : result?.reason);
    } catch (error) {
      window.gameHelpers.logClientError('Error switching building product:', error);
      _ctx.addMessage(await _ctx.resolveMessageText('construction.product_error'));
    }
    if (!result?.success || !_ctx.updateLocationDisplay) return;
    try {
      await _ctx.updateLocationDisplay();
    } catch (error) {
      window.gameHelpers.logClientError('Error redrawing the location after a switch:', error);
    }
  }

  /**
   * Fetch the build menu for a world from the main process.
   * @param {number} worldId - Stellar object id.
   * @returns {Promise<Object>} `{ success: true, world, options }`, or `{ success: false, reason }`.
   * @example
   * const menu = await fetchBuildMenu(3);
   */
  async function fetchBuildMenu(worldId) {
    try {
      const menu = await _ctx.api.invoke('get-build-menu', { worldId });
      if (menu) return menu;
    } catch (error) {
      window.gameHelpers.logClientError('Error loading the build menu:', error);
    }
    return { success: false, reason: await _ctx.resolveMessageText('orders.load_error') };
  }

  /**
   * Open the build menu for one of the player's worlds, wherever the ship is (M1.8). It is fetched when it opens,
   * so it always shows the world as it is now.
   * @param {{id: number}} stellarObject - The world.
   * @returns {Promise<void>}
   * @example
   * await window.buildingsModal.openBuildingsModal(currentObject);
   */
  async function openBuildingsModal(stellarObject) {
    const resolveMessageText = _ctx.resolveMessageText;
    const title = await resolveMessageText('construction.menu.modal_title');
    const { world, options = [], reason } = await fetchBuildMenu(stellarObject?.id);

    await _ctx.loadModal(title, './modals/buildings.html', async () => {
      const buildingsList = document.getElementById('buildings-list');
      if (!world || options.length === 0) {
        const message = document.createElement('p');
        message.textContent = reason || await resolveMessageText('construction.menu.none_available');
        buildingsList.appendChild(message);
      }
      if (!world) {
        return;
      }

      document.getElementById('buildings-heading').textContent =
        await resolveMessageText('construction.menu.heading', { locationName: world.name });
      document.getElementById('buildings-slots').textContent =
        await resolveMessageText('construction.menu.slots', world.slots);
      await window.gameHelpers.showTravelAndOrders(document.querySelector('.buildings-modal'), world, resolveMessageText);
      if (options.length === 0) {
        return;
      }

      let dataDirectory = 'data/default/en-us';
      try {
        const settings = await _ctx.api.getGameSettings();
        if (settings?.data_directory) {
          dataDirectory = settings.data_directory;
        }
      } catch (error) {
        window.logger.error('Error loading game settings for building images:', error);
      }

      const buildingItemTemplate = await window.gameHelpers.loadTemplate('./templates/building-item.html');
      const instanceTemplate = await window.gameHelpers.loadTemplate('./templates/building-instance.html');

      for (const building of options) {
        const wrapper = document.createElement('div');
        wrapper.innerHTML = buildingItemTemplate;
        const item = wrapper.firstElementChild;

        item.querySelector('.building-name').textContent = building.label || building.type;
        item.querySelector('.building-cost').textContent = await formatBuildingCost(building, resolveMessageText);
        item.querySelector('.building-benefits').textContent = await formatBuildingBenefits(building.data || {}, resolveMessageText);

        const imageEl = item.querySelector('.building-image');
        const imageSrc = getBuildingImageSrc(building.image, dataDirectory);
        if (imageSrc) {
          imageEl.src = imageSrc;
          imageEl.alt = await resolveMessageText('construction.menu.image_alt', { buildingType: building.label || building.type });
        } else {
          imageEl.classList.add('hidden');
        }

        item.querySelector('.building-count').textContent = await resolveMessageText('construction.menu.type_count', {
          count: building.count || 0,
          max: building.maxPerWorld ?? 1
        });
        const instancesEl = item.querySelector('.building-instances');
        for (const instance of building.instances || []) {
          instancesEl.appendChild(await createInstanceRow(instanceTemplate, building, instance, resolveMessageText,
            world.id));
        }

        const productSelect = await fillProductPicker(item, building, resolveMessageText);
        const buildButton = item.querySelector('.building-build-btn');
        if (building.canBuild) {
          buildButton.classList.remove('hidden');
          buildButton.addEventListener('click', () => _ctx.openBuildConfirmModal({
            worldId: world.id,
            buildingType: building.type,
            product: productSelect?.value || undefined
          }));
        } else if (building.refusal) {
          // The main process says why one more can't be built here: the type or the world is full.
          const refusalEl = item.querySelector('.building-refusal');
          refusalEl.textContent = building.refusal;
          refusalEl.classList.remove('hidden');
        }

        buildingsList.appendChild(item);
      }
    });
  }

  const api = {
    init,
    openBuildingsModal,
    formatBuildingCost,
    formatBuildingBenefits,
    getBuildingImageSrc,
    fillProductPicker,
    showRecipeDetails,
    createInstanceRow,
    switchBuildingProduct
  };

  if (typeof window !== 'undefined') {
    window.buildingsModal = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
