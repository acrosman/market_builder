const fs = require('fs');
const path = require('path');
const { loadContent } = require('./contentCache');

const DATA_DIRECTORY = 'data/default/en-us';
const goodsData = loadContent('goods', DATA_DIRECTORY);
const buildingsData = loadContent('buildings', DATA_DIRECTORY);
const shipsData = loadContent('ships', DATA_DIRECTORY);

/** Every manufactured good must be worth at least this multiple of its inputs, so each chain step adds value. */
const MIN_VALUE_ADDED = 1.25;

/** Most units of one good a building may name in its build cost. */
const MAX_BUILD_GOOD_UNITS = 20;

/** The buildings that do something today. Everything else is hidden until it has an effect. */
const VISIBLE_BUILDINGS = ['Farm', 'Mine', 'Factory'];

/**
 * Whether an image path from content data exists in the language pack.
 * @param {string} imagePath - Path relative to the data directory.
 * @returns {boolean} True when the file exists.
 * @example
 * imageExists('images/ships/titan.jpg'); // true
 */
function imageExists(imagePath) {
  return fs.existsSync(path.join(__dirname, '..', DATA_DIRECTORY, imagePath));
}

describe('shipped content', () => {
  describe('goods', () => {
    test.each(Object.entries(goodsData).filter(([, good]) => Object.keys(good.inputs || {}).length > 0))(
      '%s is worth at least 1.25x its inputs',
      (_goodName, good) => {
        const inputValue = Object.entries(good.inputs).reduce((sum, [inputName, quantity]) => {
          expect(goodsData[inputName]).toBeDefined();
          return sum + goodsData[inputName].value * quantity;
        }, 0);
        expect(good.value).toBeGreaterThanOrEqual(inputValue * MIN_VALUE_ADDED);
      }
    );
  });

  describe('buildings', () => {
    test.each(Object.entries(buildingsData))('%s names only real goods, in small amounts', (_name, building) => {
      for (const [goodName, quantity] of Object.entries(building.buildCost.goods || {})) {
        expect(goodsData[goodName]).toBeDefined();
        expect(Number.isInteger(quantity)).toBe(true);
        expect(quantity).toBeGreaterThan(0);
        expect(quantity).toBeLessThanOrEqual(MAX_BUILD_GOOD_UNITS);
      }
      for (const goodName of Object.keys(building.operationCosts?.goods || {})) {
        expect(goodsData[goodName]).toBeDefined();
      }
    });

    test('only buildings with an effect are buildable', () => {
      const buildable = Object.keys(buildingsData).filter(name => buildingsData[name].buildable !== false);
      expect(buildable.sort()).toEqual([...VISIBLE_BUILDINGS].sort());
    });

    test.each(Object.entries(buildingsData))('%s lists only real raw goods as products', (_name, building) => {
      for (const product of building.products || []) {
        expect(goodsData[product]).toBeDefined();
        expect(goodsData[product].type).toBe('raw');
      }
    });

    test('every buildable building with a farming or mining rate has a product to make (D-50)', () => {
      const producers = Object.entries(buildingsData).filter(([, building]) =>
        building.buildable && ((building.farming || 0) + (building.mining || 0)) > 0);
      expect(producers.map(([name]) => name).sort()).toEqual(['Farm', 'Mine']);
      for (const [, building] of producers) {
        expect(Array.isArray(building.products)).toBe(true);
        expect(building.products.length).toBeGreaterThan(0);
      }
    });

    test.each(Object.entries(buildingsData))('%s has a whole-number maxPerWorld when it has one (D-71)', (_name, building) => {
      if (building.maxPerWorld !== undefined) {
        expect(Number.isInteger(building.maxPerWorld)).toBe(true);
        expect(building.maxPerWorld).toBeGreaterThanOrEqual(0);
      }
    });

    test('stellar object classes carry no buildingLimit: it comes from population (D-65)', () => {
      const stellarObjectsData = loadContent('stellarObjects', DATA_DIRECTORY);
      for (const typeDetails of Object.values(stellarObjectsData)) {
        for (const classDetails of Object.values(typeDetails.classes)) {
          expect(classDetails.buildingLimit).toBeUndefined();
        }
      }
    });

    test.each(Object.entries(buildingsData))('%s has a label and an image that exists', (_name, building) => {
      expect(typeof building.label).toBe('string');
      expect(building.label.length).toBeGreaterThan(0);
      expect(imageExists(building.image)).toBe(true);
    });
  });

  describe('ships', () => {
    test.each(Object.entries(shipsData))('%s image exists', (_name, ship) => {
      expect(imageExists(ship.image)).toBe(true);
    });
  });
});
