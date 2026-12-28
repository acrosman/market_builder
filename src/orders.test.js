const { quoteBuild, placeBuild, placeSwitch, getBuildMenu, getCompanyWorlds } = require('./orders');
const { getSaveData, loadGame } = require('./persistence');
const { createTestGame, giveCredits, landPlayerAt } = require('./testFixtures');

/** The company's Farm World in System 3: 8 ticks from System 1, where the player starts. */
const HOME = 3;
const DELAY = 8;
const FARM = { worldId: HOME, buildingType: 'Farm', product: 'cotton' };

/**
 * A started game with the player still in System 1 and a company that can afford several buildings.
 * @param {number} [cash=20000] - Extra company cash.
 * @returns {{game: Object, world: Object, company: Object}} The game, the home world and the company.
 */
function farFromHome(cash = 20000) {
  const game = createTestGame();
  const company = game.getPlayer().corporation;
  if (cash > 0) giveCredits(company, cash, game.getMoney());
  return { game, world: game.findStellarObject(HOME), company };
}

/**
 * Order a build at whatever it costs now.
 * @param {Object} game - The game.
 * @param {Object} [request=FARM] - The build.
 * @returns {Object} Result of `placeBuild()`.
 */
function order(game, request = FARM) {
  return placeBuild(game, { ...request, agreedTotal: quoteBuild(game, request).total });
}

describe('remote orders (M1.8)', () => {
  describe('quoting a build (#70)', () => {
    test('shows every cost, who pays and when it arrives, and changes nothing', () => {
      const { game } = farFromHome();
      const before = JSON.stringify(getSaveData(game));

      const quote = quoteBuild(game, FARM);

      expect(quote).toEqual(expect.objectContaining({
        success: true, worldName: 'Harvest', buildingLabel: 'Farm', productLabel: 'Cotton', buildTicks: 2,
        delayTicks: DELAY, arrival: { dayOfWeek: 1, week: 1 }, companyName: 'Test Corp', playerPays: 0,
        affordable: true, reason: null
      }));
      expect(quote.goods.map(({ label }) => label)).toEqual(['Refined Metal', 'Lumber']);
      expect(quote.buildCredits + quote.goods.reduce((sum, good) => sum + good.total, 0)).toBe(quote.total);
      expect(quote.companyPays).toBe(quote.total);
      expect(JSON.stringify(getSaveData(game))).toBe(before);
    });

    test('splits local and imported goods, and says what the player adds', () => {
      const { game, world, company } = farFromHome(0);
      world.adjustMarketStock('lumber', -world.getMarketStock('lumber'));
      game.getMoney().transfer(company, game.getBank(), company.getBalance() - 100, 'loan_repayment');
      giveCredits(game.getPlayer(), 5000, game.getMoney());

      const quote = quoteBuild(game, FARM);

      const lumber = quote.goods.find(({ goodName }) => goodName === 'lumber');
      expect(lumber).toEqual(expect.objectContaining({ localQuantity: 0, localTotal: 0, importedQuantity: lumber.quantity }));
      expect(lumber.importTotal).toBeGreaterThan(0);
      expect(quote).toEqual(expect.objectContaining({ companyPays: 100, playerPays: quote.total - 100, affordable: true }));
    });

    test('a build nobody can afford is still priced, with the reason', () => {
      const { game } = farFromHome(0);
      game.getMoney().transfer(game.getPlayer().corporation, game.getBank(), 9900, 'loan_repayment');

      const short = quoteBuild(game, { worldId: HOME, buildingType: 'Factory', product: 'flour' });
      expect(short).toEqual(expect.objectContaining({ success: true, affordable: false }));
      expect(short.reason).toContain('Not enough credits');
      expect(placeBuild(game, { worldId: HOME, buildingType: 'Factory', product: 'flour', agreedTotal: short.total }))
        .toEqual({ success: false, reason: short.reason });
      expect(game.getOrders().list()).toEqual([]);
    });

    test('refuses worlds the player doesn\'t control, unknown worlds and unknown buildings', () => {
      const { game } = farFromHome();
      for (const worldId of [1, 99, undefined, 'x']) {
        expect(quoteBuild(game, { ...FARM, worldId })).toEqual({ success: false, reason: 'You do not control this stellar object' });
      }
      expect(quoteBuild(game, { ...FARM, buildingType: 'Palace' }).success).toBe(false);
      expect(quoteBuild(game).success).toBe(false);
    });

    test('refuses a world no route reaches', () => {
      const { game } = farFromHome();
      jest.spyOn(game.getUniverse(), 'findShortestPath').mockReturnValue(null);
      expect(quoteBuild(game, FARM)).toEqual({ success: false, reason: 'No route reaches that world.' });
      expect(getCompanyWorlds(game, game.getPlayer().corporation)[0].delayTicks).toBeNull();
    });
  });

  describe('confirming (D-132)', () => {
    test('a price rise since the quote is refused with the new price, and nothing moves', () => {
      const { game, world, company } = farFromHome();
      const { total } = quoteBuild(game, FARM);
      world.adjustMarketStock('refinedMetal', -Math.floor(world.getMarketStock('refinedMetal') * 0.6));
      const cash = company.getBalance();

      const result = placeBuild(game, { ...FARM, agreedTotal: total });

      expect(result).toEqual(expect.objectContaining({ success: false, priceRisen: true }));
      expect(result.quote.total).toBeGreaterThan(total);
      expect(result.reason).toContain(String(result.quote.total));
      expect(company.getBalance()).toBe(cash);
      expect(game.getOrders().list()).toEqual([]);
      expect(placeBuild(game, { ...FARM, agreedTotal: result.quote.total }).success).toBe(true);
    });

    test('a price fall since the quote charges the lower price', () => {
      const { game } = farFromHome();
      const { total } = quoteBuild(game, FARM);
      expect(placeBuild(game, { ...FARM, agreedTotal: total + 500 }).totalCost).toBe(total);
    });

    test('without an agreed price nothing is built', () => {
      const { game } = farFromHome();
      for (const agreedTotal of [undefined, null, '5000', NaN]) {
        expect(placeBuild(game, { ...FARM, agreedTotal })).toEqual({ success: false, reason: 'Confirm the cost before building.' });
      }
    });
  });

  describe('a build order', () => {
    test('pays into escrow and takes the goods at once, then builds when it lands', () => {
      const { game, world, company } = farFromHome();
      const cash = company.getBalance();
      const wallet = world.getBalance();
      const metal = world.getMarketStock('refinedMetal');

      const result = order(game);

      expect(result).toEqual(expect.objectContaining({ success: true, remote: true, delayTicks: DELAY }));
      expect(result.message).toContain('It arrives Day 1, Week 1 (8 ticks)');
      expect(company.getBalance()).toBe(cash - result.totalCost);
      expect(game.getEscrow().getBalance()).toBe(result.totalCost);
      expect(world.getBalance()).toBe(wallet);
      expect(world.getMarketStock('refinedMetal')).toBeLessThan(metal);
      expect(game.auditMoney().balanced).toBe(true);

      expect(game.advanceTicks(DELAY - 1, 'test').notices).toEqual([]);
      expect(world.buildings.queued()).toEqual([]);

      const { notices } = game.advanceTicks(1, 'test');
      expect(notices).toEqual([expect.objectContaining({ type: 'order_build_landed', objectName: 'Harvest', buildingLabel: 'Farm' })]);
      expect(world.buildings.queued()).toEqual([expect.objectContaining({ type: 'Farm', product: 'cotton', ticksRemaining: 2 })]);
      expect(game.getEscrow().getBalance()).toBe(0);
      expect(world.getBalance() + game.getGalaxy().getBalance()).toBeGreaterThan(wallet);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('takes its travel time and then its whole construction time', () => {
      const { game, world } = farFromHome();
      order(game);
      game.advanceTicks(DELAY + 1, 'test');
      expect(world.buildings.countBuilt('Farm')).toBe(1);
      game.advanceTicks(1, 'test');
      expect(world.buildings.countBuilt('Farm')).toBe(2);
    });

    test('a second order is priced on what the first left (D-131)', () => {
      const { game, world } = farFromHome();
      const stock = world.getMarketStock('refinedMetal');
      const first = order(game);
      const second = order(game);
      const units = quoteBuild(game, FARM).goods.find(({ goodName }) => goodName === 'refinedMetal').quantity;
      expect(second.totalCost).toBeGreaterThanOrEqual(first.totalCost);
      expect(world.getMarketStock('refinedMetal')).toBe(Math.max(0, stock - 2 * units));
    });

    test('counts toward the building limits while it travels', () => {
      const { game, world } = farFromHome();
      for (let i = 0; i < 3; i++) expect(order(game).success).toBe(true);

      const farm = getBuildMenu(game, HOME).options.find(({ type }) => type === 'Farm');
      expect(farm).toEqual(expect.objectContaining({ count: 4, canBuild: false }));
      expect(quoteBuild(game, FARM).reason).toContain('already has as many Farm buildings');
      expect(getBuildMenu(game, HOME).world.slots.used).toBe(world.getBuildingSlots().used + 3);

      world.buildingLimit = 4;
      expect(quoteBuild(game, { worldId: HOME, buildingType: 'Mine' }).reason).toContain('No room for more buildings');
    });

    test('still counts as the company\'s in its value', () => {
      const { game } = farFromHome();
      const before = game.getPlayerState().corporation.value;
      order(game);
      expect(game.getPlayerState().corporation.value).toBe(before);
    });

    test('that can\'t be carried out gives back its credits and its goods', () => {
      const { game, world, company } = farFromHome();
      const cash = company.getBalance();
      const lumber = world.getMarketStock('lumber');
      order(game);
      world.buildingLimit = 1;

      // One tick short of the day's end, so no daily trade moves cash or stock.
      const { notices } = game.advanceTicks(DELAY, 'test');

      expect(notices).toEqual([expect.objectContaining({ type: 'order_refunded', reason: expect.stringContaining('No room') })]);
      expect(company.getBalance()).toBe(cash);
      expect(world.getMarketStock('lumber')).toBe(lumber);
      expect(world.buildings.queued()).toEqual([]);
      expect(game.getEscrow().getBalance()).toBe(0);
      expect(game.auditMoney().balanced).toBe(true);
    });

    test('is refunded when the world has changed hands', () => {
      const { game, world, company } = farFromHome();
      const cash = company.getBalance();
      order(game);
      world.setOwner('Rival Co');
      company.stellarObjects = [];

      const { notices } = game.advanceTicks(DELAY, 'test');

      expect(notices[0]).toEqual(expect.objectContaining({ type: 'order_refunded', reason: 'The world no longer belongs to you.' }));
      expect(company.getBalance()).toBe(cash);
    });

    test('from a ship in the world\'s own system builds at once, even in space', () => {
      const { game, world } = farFromHome();
      game.getPlayer().location = 3;
      const result = order(game);
      expect(result).toEqual(expect.objectContaining({ success: true, remote: false, objectId: HOME }));
      expect(result.message).toContain('Farm queued for construction (2 ticks)');
      expect(world.buildings.queued()).toHaveLength(1);
      expect(game.getEscrow().getBalance()).toBe(0);
    });
  });

  describe('a switch order', () => {
    test('travels, then switches the building before that day\'s production', () => {
      const { game, world } = farFromHome();
      const result = placeSwitch(game, { worldId: HOME, buildingId: 1, product: 'cotton' });

      expect(result).toEqual(expect.objectContaining({ success: true, remote: true, delayTicks: DELAY }));
      expect(result.message).toContain('switch Farm to Cotton');
      expect(world.buildings.get(1).product).toBe('wheat');

      const { notices } = game.advanceTicks(DELAY, 'test');
      expect(notices).toEqual([expect.objectContaining({ type: 'order_switch_landed', message: 'Farm at Harvest will make Cotton from tomorrow.' })]);
      expect(world.buildings.get(1).product).toBe('cotton');
    });

    test('is refused when placed for a building or product that isn\'t there, and on landing if the building is gone', () => {
      const { game, world } = farFromHome();
      expect(placeSwitch(game, { worldId: HOME, buildingId: 9, product: 'cotton' }).success).toBe(false);
      expect(placeSwitch(game, { worldId: HOME, buildingId: 1, product: 'bread' }).reason).toBe('Farm can\'t make that.');
      expect(placeSwitch(game, { worldId: 1, buildingId: 1, product: 'cotton' }).success).toBe(false);

      placeSwitch(game, { worldId: HOME, buildingId: 1, product: 'cotton' });
      world.buildings.remove(1);
      expect(game.advanceTicks(DELAY, 'test').notices).toEqual([expect.objectContaining({ type: 'order_refused' })]);
    });

    test('at a world the player is at takes effect at once', () => {
      const { game, world } = farFromHome();
      landPlayerAt(game, HOME);
      expect(placeSwitch(game, { worldId: HOME, buildingId: 1, product: 'yeast' })).toEqual(expect.objectContaining({ success: true, remote: false }));
      expect(world.buildings.get(1).product).toBe('yeast');
    });
  });

  test('waiting "until something happens" stops the day an order lands', () => {
    const { game } = farFromHome();
    placeSwitch(game, { worldId: HOME, buildingId: 1, product: 'cotton' });
    expect(game.advanceTime({ mode: 'until' })).toEqual(expect.objectContaining({ stopReason: 'order_landed', daysAdvanced: 1 }));
  });

  test('orders placed, saved and loaded land the same as without the save', () => {
    const { game } = farFromHome();
    order(game);
    placeSwitch(game, { worldId: HOME, buildingId: 1, product: 'cotton' });
    game.advanceTicks(3, 'test');
    const loaded = loadGame(JSON.parse(JSON.stringify(getSaveData(game))));

    expect(loaded.getOrders().list()).toEqual(game.getOrders().list());
    const notices = game.advanceTicks(7, 'test').notices;
    expect(loaded.advanceTicks(7, 'test').notices).toEqual(notices);
    expect(notices.map(({ type }) => type)).toEqual(['order_build_landed', 'order_switch_landed', 'construction_complete']);
    expect(loaded.getEscrow().getBalance()).toBe(0);
    expect(loaded.auditMoney().balanced).toBe(true);
  });

  test('a save from before M1.8 loads with no orders and an empty escrow', () => {
    const data = getSaveData(createTestGame());
    delete data.orders;
    delete data.escrow;
    const loaded = loadGame(JSON.parse(JSON.stringify(data)));
    expect(loaded.getOrders().list()).toEqual([]);
    expect(loaded.auditMoney().balanced).toBe(true);
    expect(() => loaded.restoreOrders({})).toThrow(TypeError);
  });

  test('an order follows its company through a rename', () => {
    const { game, world, company } = farFromHome();
    order(game);
    company.name = 'Prime Corp';
    world.setOwner('Prime Corp');
    game.getOrders().renameIssuer('Test Corp', 'Prime Corp');
    expect(game.getOrders().escrowTotal('Prime Corp')).toBeGreaterThan(0);
    expect(game.advanceTicks(DELAY, 'test').notices[0].type).toBe('order_build_landed');
  });

  test('the Worlds tab lists each world with its distance and incoming orders, soonest first', () => {
    const { game, company } = farFromHome();
    const { totalCost } = order(game);
    placeSwitch(game, { worldId: HOME, buildingId: 1, product: 'cotton' });

    const worlds = getCompanyWorlds(game, company);

    expect(worlds).toEqual([expect.objectContaining({
      id: HOME, name: 'Harvest', className: 'Farm World', systemName: 'Gamma', delayTicks: DELAY,
      slots: { used: 2, limit: 36 }
    })]);
    expect(worlds[0].orders.map(({ text }) => text)).toEqual([
      `Build Farm (Cotton), ${totalCost.toLocaleString()} cr held. Arrives Day 1, Week 1 (8 ticks).`,
      'Switch Farm 1 to Cotton. Arrives Day 1, Week 1 (8 ticks).'
    ]);
    expect(getBuildMenu(game, 1).success).toBe(false);
  });
});
