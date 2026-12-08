const fs = require('fs');
const path = require('path');
const { loadInternals, INTERNALS_DIRECTORY, INTERNALS_FILE } = require('./internals');
const { clearContentCache } = require('./contentCache');

describe('internals', () => {
  beforeEach(() => {
    clearContentCache();
    jest.restoreAllMocks();
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => clearContentCache());

  test('loads the shipped file from outside the language pack', () => {
    expect(INTERNALS_DIRECTORY).toBe('data');
    expect(INTERNALS_FILE).toBe('game_internals');
    expect(loadInternals().schemaVersion).toBe(1);
  });

  test('matches the file on disk', () => {
    const onDisk = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', 'data', 'game_internals.json'), 'utf-8')
    );
    expect(loadInternals()).toEqual(onDisk);
  });

  test('returns a frozen, shared object', () => {
    const internals = loadInternals();
    expect(Object.isFrozen(internals)).toBe(true);
    expect(loadInternals()).toBe(internals);
  });

  test('reads the file once across repeated calls', () => {
    const readSpy = jest.spyOn(fs, 'readFileSync');
    loadInternals();
    loadInternals();
    expect(readSpy).toHaveBeenCalledTimes(1);
  });

  test('returns an empty object when the file cannot be read', () => {
    // Fail only the internals file. Logging the error formats its stack trace, which reads source maps
    // through readFileSync; failing every read made the suite flaky.
    const realReadFileSync = fs.readFileSync;
    jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      if (String(file).includes(INTERNALS_FILE)) {
        throw new Error('ENOENT');
      }
      return realReadFileSync(file, ...args);
    });
    expect(loadInternals()).toEqual({});
  });
});
