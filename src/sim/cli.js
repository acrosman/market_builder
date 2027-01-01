/**
 * Command line for the balance harness, kept here (tested and counted) so `scripts/simulate.js` stays a thin
 * wrapper. Developer tool output: not game text, not localized.
 */

const { parseArgs } = require('node:util');
// Called through the module object so tests can stand in for a run with jest.spyOn.
const harness = require('./harness');
const chains = require('./chains');
const creditCases = require('./credit');
const { formatReport, formatChains, formatCredit } = require('./report');

const USAGE = `Usage: npm run simulate -- [options]

  --days N             days to run (default ${harness.DEFAULT_RUN.days})
  --seed N             random seed (default ${harness.DEFAULT_RUN.seed})
  --galaxy G           default | small | systems,connections,objects (default: default)
  --world Class        hand the company an unowned world of this class before day 1 (harness only);
                       repeat for more
  --build Type[:good][@Class]
                       queue a building before day 1, on the home world or on the --world of that
                       class; repeat for more
  --hold good[@Class]  the company holds this good's output (stores it, up to storage) on the home world or
                       the --world of that class (M2.2); repeat for more
  --mothball Type[:day][@Class]
                       mothball every finished building of this type at the start of this day (default 1), on the home
                       world or the company's world of that class (M3.3); repeat for more
  --borrow N           credits the company borrows from the bank before day 1, before its builds are paid (M1.9);
                       "limit" for all the bank will lend
  --debt-share F       start the company owing this fraction of everything it owns, already spent (0.7; M3.4)
  --others-owe F       start with this fraction of the bank's money lent to another company (0.4; M3.4)
  --rivals N           play alongside this many rival companies (M4.1)
  --buy Class          the company buys an unowned world of this class, at its price, on the first day its cash and
                       credit cover that and every --build @Class, which wait for it (M3.1)
  --repay              the company pays its loan down every day from cash beyond twice its Factories' reserve (M3.4)
  --weekly             add the company's standing with the bank at each week's end, and what the player was told (M3.4)
  --set block.key=V    override a game_internals.json value (V read as JSON, else text); repeat for more
  --chains             run the chain matrix instead of one scenario (M2.7): each chain's cost, gain and payback
                       against building nothing; can't be combined with --world, --build, --hold, --mothball,
                       --borrow, --buy, --repay, --weekly, --debt-share, --others-owe or --rivals
  --chain name         run only this chain of the matrix; repeat for more (implies --chains)
  --credit             run the credit cases instead (M3.4): one short game for each thing the bank can do, and whether it did
                       what it should; takes only --seed, --galaxy and --set
  --credit-case name   run only this credit case, shown week by week; repeat for more (implies --credit)
  --json               print the result as JSON instead of the report
  --help               show this
`;

/**
 * Read an option that is a share, such as 0.7.
 * @param {string|undefined} text - Option text.
 * @param {string} name - Option name, for the error.
 * @returns {number|undefined} The number, or undefined when not given.
 * @throws {Error} When the text isn't a number above 0.
 * @example
 * parseFraction('0.7', 'debt-share'); // 0.7
 */
function parseFraction(text, name) {
  if (text === undefined) return undefined;
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`--${name} needs a number above 0, such as 0.7, got ${text}`);
  }
  return value;
}

/**
 * Read a whole number option.
 * @param {string|undefined} text - Option text.
 * @param {string} name - Option name, for the error.
 * @returns {number|undefined} The number, or undefined when not given.
 * @throws {Error} When the text isn't a whole number.
 * @example
 * parseWhole('90', 'days'); // 90
 */
function parseWhole(text, name) {
  if (text === undefined) return undefined;
  const value = Number(text);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`--${name} needs a whole number, got ${text}`);
  }
  return value;
}

/**
 * Read the galaxy option.
 * @param {string|undefined} text - `default`, `small`, or `systems,connections,objects`.
 * @returns {string|Object|undefined} A galaxy for `createScenario()`.
 * @throws {Error} For anything else.
 * @example
 * parseGalaxy('10,20,25'); // { systemCount: 10, connectionCount: 20, stellarObjectCount: 25 }
 */
function parseGalaxy(text) {
  if (text === undefined || text === 'default' || text === 'small') return text;
  const counts = text.split(',').map(Number);
  if (counts.length !== 3 || !counts.every(Number.isSafeInteger)) {
    throw new Error(`--galaxy needs default, small or systems,connections,objects, got ${text}`);
  }
  const [systemCount, connectionCount, stellarObjectCount] = counts;
  return { systemCount, connectionCount, stellarObjectCount };
}

/**
 * Read one `--set block.key=value`.
 * @param {string} text - The option.
 * @returns {[string, *]} Path and value; the value is parsed as JSON when it can be, else kept as text.
 * @throws {Error} Without an `=`.
 * @example
 * parseOverride('moneyGrowth.salesShare=0.1'); // ['moneyGrowth.salesShare', 0.1]
 */
function parseOverride(text) {
  const split = text.indexOf('=');
  if (split <= 0) {
    throw new Error(`--set needs block.key=value, got ${text}`);
  }
  const raw = text.slice(split + 1);
  let value;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    value = raw;
  }
  return [text.slice(0, split), value];
}

/**
 * Read one `--build Type[:product][@World Class]`.
 * @param {string} text - The option.
 * @returns {{type: string, product?: string, world?: string}} A build.
 * @example
 * parseBuild('Farm:cotton'); // { type: 'Farm', product: 'cotton' }
 * parseBuild('Mine@Metal World'); // { type: 'Mine', world: 'Metal World' }
 */
function parseBuild(text) {
  const at = text.indexOf('@');
  const [type, product] = (at === -1 ? text : text.slice(0, at)).split(':');
  const build = product ? { type, product } : { type };
  if (at !== -1) {
    build.world = text.slice(at + 1);
  }
  return build;
}

/**
 * Read one `--hold good[@World Class]`.
 * @param {string} text - The option.
 * @returns {{good: string, world?: string}} A hold.
 * @example
 * parseHold('wheat'); // { good: 'wheat' }
 * parseHold('metalOre@Metal World'); // { good: 'metalOre', world: 'Metal World' }
 */
function parseHold(text) {
  const at = text.indexOf('@');
  return at === -1 ? { good: text } : { good: text.slice(0, at), world: text.slice(at + 1) };
}

/**
 * Read one `--mothball Type[:day][@World Class]`.
 * @param {string} text - The option.
 * @returns {{type: string, day: number, world?: string}} What to mothball, and when.
 * @throws {Error} When the day isn't a whole number.
 * @example
 * parseMothball('Farm:30'); // { type: 'Farm', day: 30 }
 */
function parseMothball(text) {
  const { type, product: day = '1', world } = parseBuild(text);
  return { type, day: parseWhole(day, 'mothball'), ...(world ? { world } : {}) };
}

/**
 * Turn command-line arguments into harness options.
 * @param {string[]} argv - Arguments after the script name.
 * @returns {{help: boolean, json: boolean, chains: string[]|null, options: Object}} What to do; `chains` is null
 *   for a single scenario, else the chains to run (empty for the whole matrix).
 * @throws {Error} For unknown or malformed options, or --chains with options only a single scenario takes.
 * @example
 * parseCommandLine(['--days', '90', '--build', 'Farm:cotton']);
 */
function parseCommandLine(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      days: { type: 'string' },
      seed: { type: 'string' },
      galaxy: { type: 'string' },
      world: { type: 'string', multiple: true },
      build: { type: 'string', multiple: true },
      hold: { type: 'string', multiple: true },
      mothball: { type: 'string', multiple: true },
      borrow: { type: 'string' },
      buy: { type: 'string' },
      repay: { type: 'boolean' },
      weekly: { type: 'boolean' },
      'debt-share': { type: 'string' },
      'others-owe': { type: 'string' },
      rivals: { type: 'string' },
      credit: { type: 'boolean' },
      'credit-case': { type: 'string', multiple: true },
      set: { type: 'string', multiple: true },
      chains: { type: 'boolean' },
      chain: { type: 'string', multiple: true },
      json: { type: 'boolean' },
      help: { type: 'boolean' }
    },
    strict: true
  });
  const options = {};
  const days = parseWhole(values.days, 'days');
  const seed = parseWhole(values.seed, 'seed');
  const galaxy = parseGalaxy(values.galaxy);
  const borrow = values.borrow === 'limit' ? 'limit' : parseWhole(values.borrow, 'borrow');
  const debtShare = parseFraction(values['debt-share'], 'debt-share');
  const rivals = parseWhole(values.rivals, 'rivals');
  const othersOwe = parseFraction(values['others-owe'], 'others-owe');
  if (days !== undefined) options.days = days;
  if (seed !== undefined) options.seed = seed;
  if (galaxy !== undefined) options.galaxy = galaxy;
  if (borrow !== undefined) options.borrow = borrow;
  if (values.buy !== undefined) options.buy = values.buy;
  if (values.repay) options.repay = true;
  if (values.weekly) options.weekly = true;
  if (debtShare !== undefined) options.debtShare = debtShare;
  if (othersOwe !== undefined) options.othersOwe = othersOwe;
  if (rivals !== undefined) options.rivals = rivals;
  options.worlds = values.world || [];
  options.builds = (values.build || []).map(parseBuild);
  options.holds = (values.hold || []).map(parseHold);
  options.mothballs = (values.mothball || []).map(parseMothball);
  options.overrides = Object.fromEntries((values.set || []).map(parseOverride));
  const matrix = values.chains || values.chain ? (values.chain || []) : null;
  if (matrix && (values.world || values.build || values.hold || values.mothball || values.borrow || values.buy || values.repay ||
    values.weekly || values['debt-share'] || values['others-owe'] || values.rivals)) {
    throw new Error('--chains sets its own worlds and buildings; leave out --world, --build, --hold, --mothball, --borrow, --buy, --repay, --weekly, --debt-share, --others-owe and --rivals');
  }
  const credit = values.credit || values['credit-case'] ? (values['credit-case'] || []) : null;
  const allowed = ['credit', 'credit-case', 'seed', 'galaxy', 'set', 'json', 'help'];
  const extra = Object.keys(values).filter(name => !allowed.includes(name));
  if (credit && extra.length > 0) {
    throw new Error(`--credit sets up its own games; leave out ${extra.map(name => `--${name}`).join(', ')}`);
  }
  return { help: Boolean(values.help), json: Boolean(values.json), chains: matrix, credit, options };
}

/**
 * Run the command line: parse, simulate, print, and return the exit code.
 * @param {string[]} argv - Arguments after the script name.
 * @param {{out: Function, err: Function}} io - Where to write output and errors.
 * @returns {number} 0 when every check passed, 1 when one failed, 2 for bad arguments or a scenario that
 *   can't be built.
 * @example
 * process.exitCode = main(process.argv.slice(2), { out: (t) => process.stdout.write(t), err: (t) => process.stderr.write(t) });
 */
function main(argv, io) {
  let command;
  try {
    command = parseCommandLine(argv);
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE}`);
    return 2;
  }
  if (command.help) {
    io.out(USAGE);
    return 0;
  }
  let result;
  let format = formatReport;
  try {
    if (command.credit) {
      result = creditCases.runCredit(command.options, command.credit);
      format = formatCredit;
    } else if (command.chains) {
      result = chains.runChains(command.options, command.chains);
      format = formatChains;
    } else {
      result = harness.runSimulation(command.options);
    }
  } catch (error) {
    io.err(`${error.message}\n`);
    return 2;
  }
  io.out(command.json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
  return result.ok ? 0 : 1;
}

module.exports = {
  USAGE,
  parseFraction,
  parseWhole,
  parseGalaxy,
  parseOverride,
  parseBuild,
  parseHold,
  parseMothball,
  parseCommandLine,
  main
};
