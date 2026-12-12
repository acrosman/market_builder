#!/usr/bin/env node
/**
 * Balance harness command line: `npm run simulate -- --days 180 --galaxy small --build Farm:cotton`.
 * Everything is in src/sim/ (see src/sim/cli.js for the options); this only connects it to the terminal.
 */
const { main } = require('../src/sim/cli');

process.exitCode = main(process.argv.slice(2), {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text)
});
