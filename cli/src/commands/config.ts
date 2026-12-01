import { Command } from 'commander';
import chalk from 'chalk';
import { GLOBAL_CONFIG_FILE, projectFile } from '../lib/constants.js';
import {
  ConfigFileError,
  ConfigValidationError,
  getKey,
  HOST_AXES,
  hostAxis,
  inertDependency,
  parseValue,
  readGlobalConfig,
  setKey,
  unsetKey,
  writeGlobalConfig,
  type GlobalConfig,
} from '../lib/global-config.js';
import {
  BROWSER_AXIS_KEYS,
  BROWSER_AXIS_LIST,
  BROWSER_MODE_PRIORITY,
  declaredBrowserModes,
  FALLBACK_FORBIDDEN,
  ORCHESTRATOR_AXIS_KEYS,
  ORCHESTRATOR_PROBES,
  ORCHESTRATORS,
  requiredHostAxisKeys,
  resolveBrowserMode,
  type BrowserModeProblem,
  type ProjectHostContext,
  type ProjectSettings,
  type ResolvedBrowserMode,
} from '../lib/host-status.js';
import { getProjectKey, listProjectKeys, setProjectKey, unsetProjectKey } from '../lib/project-config.js';
import {
  isUserPreferenceKey,
  parseProjectValue,
  PROJECT_KEY_LIST,
  projectKeyDefault,
  projectKeySpec,
} from '../lib/project-keys.js';
import { checkoutRoot, findProjectRoot, ProjectDataError } from '../lib/project.js';
import {
  browserModeWorks,
  CheckReport,
  checkDeclaredBrowserModes,
  checkImpeccable,
  checkOptionalAxes,
  checkOrchestrators,
  checkOutputStyle,
  checkPreferredBrowserMode,
  checkProjectFiles,
  checkRequiredAxes,
  loadProject,
} from './config-check.js';
import { firstBinaryOnPath } from '../lib/host-probe.js';

/**
 * What `acstack config show` reports: every host axis with where its value
 * came from, and what the project under the current directory states.
 *
 * `show` describes, it does not judge. Nothing here decides an exit code and
 * nothing here fails; the judging is `config check`, in `config-check.ts`.
 */

/**
 * What `show` and `list` both say where the command ran outside an ACStack
 * project. Two listings, one sentence: the answer is the same one either way,
 * and a reader who meets it in both should not have to wonder whether the
 * wording means something different in one of them.
 */
const NO_PROJECT_LINE = chalk.dim('No ACStack project here.');

/**
 * How an axis came to have the value being shown. `declared` means the user
 * wrote it in the config file; `detected` means only that the machine looks
 * that way right now. The two are deliberately never merged: detection is a
 * hint about what to declare, not a substitute for declaring it, and `check`
 * holds the user to what they declared rather than to what happens to be
 * installed today.
 */
type AxisStatus = 'declared' | 'detected' | 'unset';

interface HostAxisStatus {
  key: string;
  required: boolean;
  status: AxisStatus;
  value?: unknown;
}

/**
 * Guess the value of each axis in `wanted` from the live machine.
 *
 * Only the axes the user has not declared are looked at, because a declared
 * axis is the user's own answer and detection never overrides it. `show`
 * lists all nine axes whatever the project under the cwd is, so detection
 * answers for all nine too.
 */
async function detectHostAxes(
  wanted: ReadonlySet<string>,
  project: ProjectHostContext
): Promise<Map<string, unknown>> {
  const detected = new Map<string, unknown>();

  // Each orchestrator is looked for on its own. Finding one says nothing about
  // the other, and finding neither is not evidence of absence either: an axis
  // with nothing found is left unset rather than detected false, because the
  // binary could simply be somewhere this PATH does not reach.
  for (const name of ORCHESTRATORS) {
    const key = ORCHESTRATOR_AXIS_KEYS[name];
    if (!wanted.has(key)) continue;
    // Any of the orchestrator's binary names counts: Orca is installed as
    // `orca-ide` or as plain `orca` depending on how it was packaged, and
    // either one is the same tool. Detection only looks for the binary and
    // never runs it - `show` describes the machine, it does not test it.
    if (firstBinaryOnPath(ORCHESTRATOR_PROBES[name].binaries)) detected.set(key, true);
  }

  // Detection asks what `config check` asks of a declared mode, only without judging the answer.
  for (const mode of BROWSER_MODE_PRIORITY) {
    const key = BROWSER_AXIS_KEYS[mode];
    if (wanted.has(key) && (await browserModeWorks(mode, project)).ok) detected.set(key, true);
  }

  return detected;
}

/** Every host axis, with whether it is required here and where its value came from. */
async function hostAxisStatuses(
  config: GlobalConfig,
  project: ProjectHostContext
): Promise<HostAxisStatus[]> {
  const required = new Set(requiredHostAxisKeys({ hasFrontend: project.hasFrontend }));

  const declared = new Map<string, unknown>();
  for (const axis of HOST_AXES) {
    const result = getKey(config, axis.key);
    if (result.status === 'set') declared.set(axis.key, result.value);
  }

  const undeclared = new Set(HOST_AXES.map(axis => axis.key).filter(key => !declared.has(key)));
  const detected = await detectHostAxes(undeclared, project);

  return HOST_AXES.map(axis => {
    const base = { key: axis.key, required: required.has(axis.key) };
    if (declared.has(axis.key)) {
      return { ...base, status: 'declared' as const, value: declared.get(axis.key) };
    }
    if (detected.has(axis.key)) {
      return { ...base, status: 'detected' as const, value: detected.get(axis.key) };
    }
    return { ...base, status: 'unset' as const };
  });
}

function formatValue(status: HostAxisStatus): string {
  if (status.status === 'unset') return chalk.dim('-');
  return typeof status.value === 'string' ? status.value : JSON.stringify(status.value);
}

const AXIS_KEY_WIDTH = Math.max(...HOST_AXES.map(axis => axis.key.length));

function printHostAxes(axes: HostAxisStatus[]): void {
  console.log(chalk.bold('Host'));
  for (const axis of axes) {
    const status = axis.status === 'declared' ? chalk.green('declared') : chalk.dim(axis.status);
    console.log(
      `  ${axis.key.padEnd(AXIS_KEY_WIDTH)}  ${formatValue(axis).padEnd(10)}  ` +
        `${status.padEnd(8)}  ${chalk.dim(axis.required ? 'required' : 'optional')}`
    );
  }
}

/**
 * How wide the label column of the Project section is.
 *
 * Wide enough for the labels this file writes down. A `commands.<name>` label
 * carries a name out of the user's own file, which can be longer than any of
 * them - that row then runs past the column and its value sits one space
 * along, which is a row that reads a little worse rather than a row that is
 * wrong.
 */
const PROJECT_LABEL_WIDTH = 20;

function projectLine(label: string, value: string): string {
  return `  ${label.padEnd(PROJECT_LABEL_WIDTH)}  ${value}`;
}

/**
 * Print what the project says, above the host table.
 *
 * The project comes first because it is what makes the host table mean
 * anything: whether a browser axis is required at all depends on whether this
 * project has a frontend, so the reader wants that answer before the table
 * rather than after it.
 */
function printProject(settings: ProjectSettings | null): void {
  if (!settings) {
    // No heading here: with nothing to report under it, a `Project` heading
    // would only put a word between the reader and the answer.
    console.log(NO_PROJECT_LINE);
    return;
  }

  console.log(chalk.bold('Project'));
  console.log(projectLine('profile', settings.profile ?? chalk.dim('-')));
  for (const [name, command] of Object.entries(settings.commands)) {
    console.log(projectLine(`commands.${name}`, command));
  }

  const browser = settings.browser;
  if (!browser) {
    console.log(chalk.dim('  this project has no frontend configured'));
    return;
  }

  // Only what the project actually states is listed. A browser setting left
  // out is a setting with no answer, and inventing one here would report a
  // decision the project never made.
  if (browser.mode !== null) console.log(projectLine('browser mode', browser.mode));
  if (browser.cdpPort !== null) console.log(projectLine('browser CDP port', String(browser.cdpPort)));
  if (browser.fallback !== null) console.log(projectLine('browser fallback', browser.fallback));
}

/**
 * Report the errors the user can act on as a plain red line and exit 1.
 * Anything else is a bug and keeps its stack trace.
 *
 * Both wrappers below hand their `catch` here rather than each stating the
 * rule: a new error class the user is meant to read has one place to be added,
 * so it can never be added to the sync path and missed on the async one.
 */
function reportUserError(err: unknown): never {
  if (err instanceof ConfigValidationError || err instanceof ConfigFileError || err instanceof ProjectDataError) {
    console.error(chalk.red(err.message));
    process.exit(1);
  }
  throw err;
}

/** Run a config action, reporting the errors the user can act on. */
function reportingUserErrors(action: () => void): void {
  try {
    action();
  } catch (err) {
    reportUserError(err);
  }
}

/**
 * The async twin of `reportingUserErrors`, for the actions that have to wait
 * on the machine (probing ports and binaries) before they can report.
 */
async function reportingUserErrorsAsync(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (err) {
    reportUserError(err);
  }
}

/** `required`/`optional` is only meaningful for keys the host schema knows. */
function qualifier(key: string, required: boolean): string {
  if (key !== 'host' && !hostAxis(key)) return '';
  return ` (${required ? 'required' : 'optional'})`;
}

/**
 * Why this project has no browser mode to be driven with, said to the user.
 *
 * Each shade names the one thing that would fix it, because the fix differs:
 * a checkout with no frontend needs setting up, a machine nobody has
 * described needs describing, and a machine that describes itself as having
 * no browser needs a browser.
 */
function browserModeProblemMessage(problem: BrowserModeProblem): string {
  switch (problem.kind) {
    case 'no-project':
      return (
        'No ACStack project here, so there is no frontend to drive a browser for - ' +
        'run `/acstack:setup` in the project you want to set up.'
      );
    case 'no-frontend':
      return (
        'This project configures no frontend, so it drives no browser - ' +
        'run `/acstack:setup` if it should have one.'
      );
    case 'host-undescribed':
      return (
        `This host has not been described yet: none of ${BROWSER_AXIS_LIST} is set - ` +
        'run `/acstack:host` to describe this machine.'
      );
    case 'host-declares-none':
      return (
        'This host declares no browser mode available: every one of ' +
        `${BROWSER_AXIS_LIST} it sets is false - run \`/acstack:host\` to declare one ` +
        'this machine can actually provide.'
      );
    case 'fallback-forbidden':
      return (
        `This project prefers the ${problem.preferred} browser mode, which this host does ` +
        `not declare available, and it sets frontend.browser.fallback to ` +
        `"${FALLBACK_FORBIDDEN}" - so ${problem.available} may not stand in. Set ` +
        `${BROWSER_AXIS_KEYS[problem.preferred]} to true with \`/acstack:host\`, or change ` +
        `this project's frontend.browser.fallback.`
      );
  }
}

/** Why the resolved mode is the one to use, as a sentence the user reads. */
function browserModeReason(resolved: ResolvedBrowserMode): string {
  if (!resolved.preferred) {
    return (
      'the project states no browser mode preference, so ' +
      `${resolved.mode} wins as the first mode this host declares available`
    );
  }
  if (resolved.fallback) {
    return (
      `the project prefers ${resolved.preferred}, which this host does not declare ` +
      `available, so ${resolved.mode} stands in`
    );
  }
  return `the project prefers ${resolved.preferred} and this host declares it available`;
}

/**
 * Which file a key belongs in. A `host.*` key describes the machine, so it
 * goes to the global config, as does a personal preference
 * (`isUserPreferenceKey`); every other key ACStack knows describes the
 * project, so it goes to `.acstack/project.yaml`. Bare `host` counts as a host
 * key so the "that is a section" message keeps coming from the host schema.
 */
function isHostKey(key: string): boolean {
  return key === 'host' || key.startsWith('host.');
}

/** Refuse `key`, naming the keys `acstack config set` does know. */
function unknownConfigKey(key: string): ConfigValidationError {
  return new ConfigValidationError(
    `Unknown config key "${key}".\n` +
      `Project keys (${projectFile()}): ${PROJECT_KEY_LIST.join(', ')}\n` +
      'Host keys start with host. and are listed in docs/dev-setups.md.'
  );
}

/** Write one `host.*` axis to the global config. */
function setHostKey(key: string, value: string): void {
  const parsed = parseValue(key, value);
  const config = setKey(readGlobalConfig(GLOBAL_CONFIG_FILE), key, parsed);
  writeGlobalConfig(config, GLOBAL_CONFIG_FILE);
  console.log(chalk.green(`Set ${key} = ${JSON.stringify(parsed)}`));

  // The value is stored either way; the user just deserves to know when
  // nothing will read it yet.
  const dependency = inertDependency(config, key);
  if (dependency) {
    console.error(
      chalk.yellow(
        `Warning: ${key} has no effect unless ${dependency.key} is ${String(dependency.value)}`
      )
    );
  }
}

/** Which of the three project-key commands is asking where the file is. */
type ProjectKeyUse = 'set' | 'get' | 'unset';

/**
 * Where the project.yaml holding `key` is, refusing the two ways a project key
 * can have nowhere to live: a key neither schema knows, and a directory that
 * is not an ACStack project. `use` says which command is asking, so the refusal
 * reads as the sentence that command was in the middle of.
 *
 * Each of the three sentences is written out whole, so the line a user reads
 * can be found by grepping for the words they read.
 *
 * Every project-key command asks this first, so all three refuse the same two
 * things in the same words, and none of them opens a file before it has.
 */
function projectFileFor(key: string, use: ProjectKeyUse): string {
  if (!projectKeySpec(key)) throw unknownConfigKey(key);

  const root = findProjectRoot();
  if (!root) {
    switch (use) {
      case 'set':
        throw new ConfigValidationError(
          `There is no ACStack project here, so ${key} has nowhere to go. Run /acstack:setup first.`
        );
      case 'get':
        throw new ConfigValidationError(
          `There is no ACStack project here, so ${key} has no value to read. Run /acstack:setup first.`
        );
      case 'unset':
        throw new ConfigValidationError(
          `There is no ACStack project here, so ${key} has nothing to remove. Run /acstack:setup first.`
        );
    }
  }
  return projectFile(root);
}

/**
 * Write one key to the project's `.acstack/project.yaml`.
 *
 * The value is validated before the file is opened, so a value the schema
 * refuses leaves the file exactly as it was.
 */
function setProjectFileKey(key: string, value: string): void {
  const file = projectFileFor(key, 'set');
  const parsed = parseProjectValue(key, value);
  setProjectKey(file, key, parsed);
  console.log(chalk.green(`Set ${key} = ${JSON.stringify(parsed)}`));
}

/**
 * One config value on stdout: a string as written, anything else as JSON.
 *
 * A string is printed raw because the caller is usually a shell wanting the
 * path or the command itself, and quotes it would have to strip are worse than
 * no quotes at all. Everything else needs a spelling, and JSON is the one
 * every reader of this output already parses.
 */
function printConfigValue(value: unknown): void {
  console.log(typeof value === 'string' ? value : JSON.stringify(value));
}

/**
 * Report that `key` has no stated value and exit 2, naming the documented
 * default where the reference gives one.
 */
function exitUnsetProjectKey(key: string): never {
  const fallback = projectKeyDefault(key);
  const note = fallback === undefined ? '' : ` - the documented default is ${fallback}`;
  console.error(chalk.yellow(`${key} is unset${note}`));
  process.exit(2);
}

/** Print one `host.*` axis, exiting 2 when the config states no value for it. */
function getHostKey(key: string): void {
  const result = getKey(readGlobalConfig(GLOBAL_CONFIG_FILE), key);
  if (result.status === 'unset') {
    console.error(chalk.yellow(`${key} is unset${qualifier(key, result.required)}`));
    process.exit(2);
  }
  printConfigValue(result.value);
}

/** Remove one key from the global config: a `host.*` axis or a personal preference. */
function unsetGlobalKey(key: string): void {
  const { config, removed } = unsetKey(readGlobalConfig(GLOBAL_CONFIG_FILE), key);
  if (!removed) {
    console.log(chalk.dim(`${key} was not set`));
    return;
  }
  writeGlobalConfig(config, GLOBAL_CONFIG_FILE);
  console.log(chalk.green(`Removed ${key}`));
}

/**
 * Print one key of the project's `.acstack/project.yaml`, exiting 2 when the
 * file states no value for it.
 *
 * Exit 2 is the code the host axes use for the same answer, so a caller
 * branches on "no value here" without knowing which file the key lives in.
 *
 * Where the reference gives the key a literal default, the message names it.
 * The default is what the project actually gets, so a reader told only that
 * the key is unset would still have to go and look the answer up.
 */
function getProjectFileKey(key: string): void {
  const result = getProjectKey(projectFileFor(key, 'get'), key);
  if (result.status === 'unset') exitUnsetProjectKey(key);
  printConfigValue(result.value);
}

/** What the project.yaml here states for `key`, or unset when there is no project. */
function projectOverride(key: string): ReturnType<typeof getProjectKey> {
  const root = findProjectRoot();
  return root ? getProjectKey(projectFile(root), key) : { status: 'unset' };
}

/** Warn when this project's project.yaml overrides the user-level `key`. */
function warnIfOverridden(key: string): void {
  if (projectOverride(key).status === 'set') {
    console.error(chalk.yellow(`Note: this project's project.yaml sets ${key}, which overrides the user-level value here.`));
  }
}

/** Write one personal preference to the user-level config, validated by the project schema. */
function setPreferenceKey(key: string, value: string): void {
  const parsed = parseProjectValue(key, value);
  writeGlobalConfig(setKey(readGlobalConfig(GLOBAL_CONFIG_FILE), key, parsed), GLOBAL_CONFIG_FILE);
  console.log(chalk.green(`Set ${key} = ${JSON.stringify(parsed)}`));
  warnIfOverridden(key);
}

/**
 * Print the value a personal preference resolves to: project.yaml, then the
 * user-level config, exiting 2 with the documented default when neither states it.
 */
function getPreferenceKey(key: string): void {
  const project = projectOverride(key);
  const result = project.status === 'set' ? project : getKey(readGlobalConfig(GLOBAL_CONFIG_FILE), key);
  if (result.status === 'unset') exitUnsetProjectKey(key);
  printConfigValue(result.value);
}

/** Remove one personal preference from the user-level config. */
function unsetPreferenceKey(key: string): void {
  unsetGlobalKey(key);
  warnIfOverridden(key);
}

/** Remove one key from the project's `.acstack/project.yaml`. */
function unsetProjectFileKey(key: string): void {
  const file = projectFileFor(key, 'unset');
  if (!unsetProjectKey(file, key)) {
    // Not an error: the state the user asked for is the state the file is
    // already in, which is what an unset host axis reports too.
    console.log(chalk.dim(`${key} was not set`));
    return;
  }
  console.log(chalk.green(`Removed ${key}`));
}

/** The note a human row carries when no schema knows its key. */
const UNKNOWN_KEY_MARK = '(unknown key)';

/**
 * Print what the project's `.acstack/project.yaml` states, above the host lines.
 *
 * Each side is headed by the file it came out of. The two sets of keys are
 * edited in completely different places, so a listing that ran them together
 * without saying which is which would leave the reader guessing which file to
 * open to change one.
 *
 * A key no schema knows keeps its place in file order and gains a mark. The
 * row is there because the file states it, and the mark is there because
 * `config get` refuses that same key and `config set` will not write it.
 */
function printProjectKeys(root: string | null): void {
  if (!root) {
    console.log(NO_PROJECT_LINE);
    return;
  }

  const file = projectFile(root);
  console.log(chalk.bold(file));
  const rows = listProjectKeys(file);
  if (rows.length === 0) {
    console.log(chalk.dim('This project states no configuration.'));
    return;
  }
  for (const { key, value, known } of rows) {
    const mark = known ? '' : chalk.yellow(` ${UNKNOWN_KEY_MARK}`);
    console.log(`${key} = ${JSON.stringify(value)}${mark}`);
  }
}

/** Every setting the two config files state, project side first. */
function listConfig(asJson: boolean): void {
  const config = readGlobalConfig(GLOBAL_CONFIG_FILE);
  // No key argument, so there is no project key to refuse: outside a
  // project the host axes are still the machine's, and still readable.
  const root = findProjectRoot();

  if (asJson) {
    // The host side keeps the shape it has always had - the config's own
    // `host` object, at the top level, byte for byte. The project keys
    // arrive beside it rather than around it.
    //
    // Rows in a list, in the file's own order, and not an object keyed by
    // the dotted path. A file is free to state `workflow.read_guard` as one
    // literal key holding a dot AND state the same path nested, and both are
    // lines the human listing prints - keyed by the path they collide, and
    // the first of them goes without a word. Every row says whether a schema
    // knows its key, the known ones included: a caller that had to tell an
    // absent field from a false one would be reading the shape rather than
    // the answer.
    const project = root ? listProjectKeys(projectFile(root)) : null;
    console.log(JSON.stringify({ ...config, project }, null, 2));
    return;
  }

  printProjectKeys(root);
  console.log('');
  console.log(chalk.bold(GLOBAL_CONFIG_FILE));
  if (Object.keys(config).length === 0) {
    console.log(chalk.dim('No configuration set.'));
    return;
  }
  for (const [key, value] of Object.entries(config)) {
    console.log(`${key} = ${JSON.stringify(value)}`);
  }
}

/** The host setup as it stands: every axis, and what the project states. */
async function showConfig(asJson: boolean): Promise<void> {
  const config = readGlobalConfig(GLOBAL_CONFIG_FILE);
  const { host: project, settings } = loadProject();
  const axes = await hostAxisStatuses(config, project);

  if (asJson) {
    console.log(
      JSON.stringify(
        {
          hasProject: project.hasProject,
          hasFrontend: project.hasFrontend,
          axes,
          project: settings,
        },
        null,
        2
      )
    );
    return;
  }
  printProject(settings);
  console.log('');
  printHostAxes(axes);
}

/** Every numbered check, against the machine and against the project's files. */
async function checkConfig(asJson: boolean): Promise<void> {
  const config = readGlobalConfig(GLOBAL_CONFIG_FILE);
  const loaded = loadProject();
  const report = new CheckReport();

  checkRequiredAxes(report, config, loaded.host);
  checkOrchestrators(report, config);
  await checkDeclaredBrowserModes(report, config, loaded.host);
  checkPreferredBrowserMode(report, config, loaded.host);
  checkOptionalAxes(report, config);
  checkProjectFiles(report, loaded);
  // Adds to the section `checkProjectFiles` just opened rather than opening
  // one, because impeccable is optional and a section that came and went with
  // an install would renumber the report. `checkImpeccable` says more.
  checkImpeccable(report);
  // The output style lives in Claude Code's settings rather than in the
  // project, so it gets its own section rather than sitting among files the
  // project owns. Claude Code reads them from the checkout, not the project
  // folder; outside Git they are looked for from where the user ran the command.
  checkOutputStyle(report, checkoutRoot() ?? process.cwd());

  report.finish(asJson);
}

/** Which browser mode the frontend verifier should use here, and why. */
function reportBrowserMode(asJson: boolean): void {
  const config = readGlobalConfig(GLOBAL_CONFIG_FILE);
  const project = loadProject().host;
  const resolution = resolveBrowserMode(declaredBrowserModes(config), project);

  // Nothing to report is still an answer, so it goes to stderr and exits
  // 1 whatever the output format: a caller parsing `--json` gets empty
  // stdout rather than an object it would have to check a field on.
  if (resolution.status === 'unresolved') {
    console.error(chalk.red(browserModeProblemMessage(resolution.problem)));
    process.exit(1);
  }

  const reason = browserModeReason(resolution);
  if (asJson) {
    console.log(
      JSON.stringify(
        {
          mode: resolution.mode,
          preferred: resolution.preferred ?? null,
          reason,
          fallback: resolution.fallback,
        },
        null,
        2
      )
    );
    return;
  }
  console.log(`${chalk.bold(resolution.mode)} - ${chalk.dim(reason)}`);
}

export function register(program: Command): void {
  const configCmd = program
    .command('config')
    .description('Read and change the host and project configuration');

  configCmd
    .command('path')
    .description('Print config file path')
    .action(() => {
      console.log(GLOBAL_CONFIG_FILE);
    });

  configCmd
    .command('list')
    .description('Show every setting the two config files state')
    .option('--json', 'output as JSON')
    .action((opts: { json?: boolean }) => {
      reportingUserErrors(() => {
        listConfig(opts.json === true);
      });
    });

  configCmd
    .command('show')
    .description('Show the host setup: every axis, declared or merely detected')
    .option('--json', 'output as JSON')
    .action(async (opts: { json?: boolean }) => {
      await reportingUserErrorsAsync(() => showConfig(opts.json === true));
    });

  configCmd
    .command('check')
    .description('Check the host setup against what this machine can actually do')
    .option('--json', 'output as JSON')
    .action(async (opts: { json?: boolean }) => {
      await reportingUserErrorsAsync(() => checkConfig(opts.json === true));
    });

  configCmd
    .command('browser-mode')
    .description('Report which browser mode the frontend verifier should use here, and why')
    .option('--json', 'output as JSON')
    .action((opts: { json?: boolean }) => {
      reportingUserErrors(() => {
        reportBrowserMode(opts.json === true);
      });
    });

  configCmd
    .command('get')
    .description('Get a config value')
    .argument('<key>', 'config key')
    .action((key: string) => {
      reportingUserErrors(() => {
        if (isHostKey(key)) getHostKey(key);
        else if (isUserPreferenceKey(key)) getPreferenceKey(key);
        else getProjectFileKey(key);
      });
    });

  configCmd
    .command('set')
    .description('Set a config value')
    .argument('<key>', 'config key')
    .argument('<value>', 'config value')
    // The keys outlive any help string, so the help names where they are
    // written down rather than trying to list them.
    .addHelpText(
      'after',
      '\nReference: docs/dev-setups.md for the host.* axes, ' +
        'docs/config-reference.md for the project.yaml keys and the personal preferences ' +
        '(workflow.handoff.*, workflow.grilling.questions) kept in the user-level config.\n'
    )
    .action((key: string, value: string) => {
      reportingUserErrors(() => {
        if (isHostKey(key)) setHostKey(key, value);
        else if (isUserPreferenceKey(key)) setPreferenceKey(key, value);
        else setProjectFileKey(key, value);
      });
    });

  configCmd
    .command('unset')
    .description('Remove a config value')
    .argument('<key>', 'config key')
    .action((key: string) => {
      reportingUserErrors(() => {
        if (isHostKey(key)) unsetGlobalKey(key);
        else if (isUserPreferenceKey(key)) unsetPreferenceKey(key);
        else unsetProjectFileKey(key);
      });
    });
}
