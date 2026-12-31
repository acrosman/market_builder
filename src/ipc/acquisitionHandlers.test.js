const { registerAcquisitionHandlers } = require('./acquisitionHandlers');
const { createTestGame } = require('../testFixtures');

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
    const world = game.getUniverse().stellarObjects.find(({ owner }) => owner === 'Independent');
    game.getPlayer().landedOn = world.id;
    const offer = handlers['get-world-offer']({});
    expect(offer).toMatchObject({ success: true, worldId: world.id, affordable: true });
    expect(JSON.parse(JSON.stringify(offer))).toEqual(offer);
    expect(handlers['buy-world']({}, { worldId: world.id, agreedPrice: offer.price, agreedLoan: offer.borrows }))
      .toMatchObject({ success: true, price: offer.price });
    expect(world.owner).toBe(game.getPlayer().corporation.name);
  });

  test('answers a bad request, a missing game and a failure with a refusal', () => {
    expect(handlers['buy-world']({}, undefined).success).toBe(false);
    jest.spyOn(game, 'getCurrentLocalObject').mockImplementation(() => { throw new Error('broken'); });
    expect(handlers['get-world-offer']({})).toEqual({ success: false, reason: 'Unable to buy this world right now' });
    game = null;
    expect(handlers['get-world-offer']({})).toEqual({ success: false, reason: 'No active game' });
  });
});
