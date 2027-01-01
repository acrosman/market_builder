const { registerBuildingHandlers } = require('./buildingHandlers');
const { createTestGame } = require('../testFixtures');

describe('building IPC (M3.3)', () => {
  let game;
  let handlers;

  beforeEach(() => {
    game = createTestGame();
    handlers = {};
    registerBuildingHandlers({
      ipcMain: { handle: (channel, handler) => { handlers[channel] = handler; } },
      getCurrentGame: () => game,
      getMessageText: (key, vars, fallback) => fallback
    });
  });

  test('previews and mothballs a building where the ship is', () => {
    const world = game.findStellarObject(3);
    game.getPlayer().moveTo(world.location);
    game.landOnPlanet(world.id);
    const request = { buildingId: 1, mothballed: true };
    const preview = handlers['get-mothball-preview']({}, request);
    expect(preview).toMatchObject({ success: true, perDay: expect.any(Number) });
    expect(JSON.parse(JSON.stringify(preview))).toEqual(preview);
    expect(handlers['set-building-mothballed']({}, request).success).toBe(true);
    const farm = handlers['get-buildable-buildings']().find(({ type }) => type === 'Farm');
    expect(farm.instances[0].mothballed).toBe(true);
  });

  test('answers a bad request, a failure and a missing game with a refusal', () => {
    for (const channel of ['get-mothball-preview', 'set-building-mothballed', 'get-build-quote', 'construct-building', 'set-building-product']) {
      expect(handlers[channel]({}, undefined).success).toBe(false);
    }
    jest.spyOn(game, 'getCurrentLocalObject').mockImplementation(() => { throw new Error('broken'); });
    expect(handlers['set-building-mothballed']({}, {}))
      .toEqual({ success: false, reason: 'Unable to change that building right now' });
    game = null;
    expect(handlers['get-mothball-preview']({}, {})).toEqual({ success: false, reason: 'No active game' });
    expect(handlers['get-buildable-buildings']()).toEqual([]);
  });
});
