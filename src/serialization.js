/**
 * Shared helpers for class serialization.
 *
 * Save files used to be built from hand-written field lists, so a field added to
 * a class was written to disk but silently dropped on load (issue #39). These
 * helpers invert that: a class saves every own field and restores every saved
 * field, and names only the exceptions (derived values and references to other
 * objects). A new field round-trips without anyone remembering to list it.
 */

/**
 * Deep-copy a JSON-safe value.
 * @param {*} value - Value to copy.
 * @returns {*} An independent copy, or undefined for undefined.
 * @example
 * const copy = cloneData({ a: [1, 2] });
 */
function cloneData(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/**
 * Build a plain, JSON-safe snapshot of an instance's own enumerable fields.
 * @param {Object} instance - Object to snapshot.
 * @param {Object} [options] - Snapshot options.
 * @param {string[]} [options.exclude] - Field names to leave out (derived values, references).
 * @param {Object} [options.extra] - Extra fields to add, e.g. a reference saved by name.
 * @returns {Object} Plain data safe to pass to JSON.stringify.
 * @example
 * toPlainData(player, { exclude: ['corporation'], extra: { corporationName: 'Acme' } });
 */
function toPlainData(instance, { exclude = [], extra = {} } = {}) {
  const data = {};
  Object.keys(instance).forEach((key) => {
    if (!exclude.includes(key)) {
      data[key] = cloneData(instance[key]);
    }
  });
  return { ...data, ...cloneData(extra) };
}

/**
 * Copy every saved field onto a freshly constructed instance.
 * Fields the constructor derived from content files are overwritten only when
 * the save carries them, so excluded (derived) fields keep their fresh values.
 * @param {Object} target - Instance built by the class constructor.
 * @param {Object} data - Saved plain data.
 * @param {Object} [options] - Restore options.
 * @param {string[]} [options.exclude] - Saved field names not to copy (handled by the caller).
 * @returns {Object} The target, for chaining.
 * @example
 * restoreFields(new Corporation(data.name), data);
 */
function restoreFields(target, data, { exclude = [] } = {}) {
  Object.keys(data || {}).forEach((key) => {
    if (!exclude.includes(key)) {
      target[key] = cloneData(data[key]);
    }
  });
  return target;
}

module.exports = {
  cloneData,
  toPlainData,
  restoreFields
};
