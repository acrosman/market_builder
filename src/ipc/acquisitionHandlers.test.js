const { registerAcquisitionHandlers } = require('./acquisitionHandlers');
const { transferWorld } = require('../ownership');
const { createTestGame, landAtWorldForSale } = require('../testFixtures');

describe('acquisition IPC (M3.1)', () => {
  let game;
  let handlers;

  beforeEach(() => {
    game = createTestGame();
    handlers = {};
    registerAcquisitionHandlers({
      ipcMain: { handle: (channel, handler) => { handlers[channel] = handler; } },
      getCurrentGame: () => game,
      getMessageText: (key, vars, fallback) => fallback
    });
  });

  test('offers the world the ship is at, then sells it on those terms', () => {
    const world = landAtWorldForSale(game);
    const offer = handlers['get-world-offer']({});
    expect(offer).toMatchObject({ success: true, worldId: world.id, affordable: true });
    expect(JSON.parse(JSON.stringify(offer))).toEqual(offer);
    expect(handlers['buy-world']({}, { worldId: world.id, agreedPrice: offer.price, agreedLoan: offer.borrows }))
      .toMatchObject({ success: true, price: offer.price });
    expect(world.owner).toBe(game.getPlayer().corporation.name);
  });

  test('offers to sell a world back to its people, then does (M4.1c)', () => {
    const world = landAtWorldForSale(game);
    transferWorld(game, world, game.getPlayer().corporation);
    const offer = handlers['get-world-sale-offer']({});
    expect(offer).toMatchObject({ success: true, worldId: world.id });
    expect(JSON.parse(JSON.stringify(offer))).toEqual(offer);
    expect(handlers['sell-world']({}, undefined).success).toBe(false);
    expect(handlers['sell-world']({}, { worldId: world.id, agreedPrice: offer.price })).toMatchObject({ success: true, price: offer.price });
    expect(world.owner).toBe('Independent');
    jest.spyOn(game, 'getCurrentLocalObject').mockImplementation(() => { throw new Error('broken'); });
    expect(handlers['get-world-sale-offer']({})).toEqual({ success: false, reason: 'Unable to sell this world right now' });
  });

  test('answers a bad request, a missing game and a failure with a refusal', () => {
    expect(handlers['buy-world']({}, undefined).success).toBe(false);
    jest.spyOn(game, 'getCurrentLocalObject').mockImplementation(() => { throw new Error('broken'); });
    expect(handlers['get-world-offer']({})).toEqual({ success: false, reason: 'Unable to buy this world right now' });
    game = null;
    expect(handlers['get-world-offer']({})).toEqual({ success: false, reason: 'No active game' });
  });
});
