/**
 * Notice types, apart from clock.js so the objects that report them don't load the daily cycle, which loads them.
 */

/**
 * Notice types a tick subscriber may report through `notify()`.
 * @type {Readonly<{CONSTRUCTION_COMPLETE: string}>}
 */
const NOTICE_TYPES = Object.freeze({
  CONSTRUCTION_COMPLETE: 'construction_complete'
});

module.exports = { NOTICE_TYPES };
