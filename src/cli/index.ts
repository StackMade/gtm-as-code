#!/usr/bin/env node
import { createRequire } from 'node:module';
import { Command } from 'commander';
import { checkEnvIsNotAPath, loadEnvFile } from '../config/env-file.js';
import { printFailure } from './failure.js';
import { init } from './commands/init.js';
import { validate } from './commands/validate.js';
import { plan } from './commands/plan.js';
import { diff } from './commands/diff.js';
import { drift } from './commands/drift.js';
import { apply } from './commands/apply.js';
import { publish } from './commands/publish.js';
import { rollback } from './commands/rollback.js';
import { pull } from './commands/pull.js';
import { adopt } from './commands/adopt.js';
import { docs } from './commands/docs.js';
import { generate } from './commands/generate.js';
import { verify } from './commands/verify.js';
import { doctor } from './commands/doctor.js';
import type { GlobalOptions } from './options.js';

// package.json is the only place the version is written down; `npm version` bumps it there.
const { version } = createRequire(import.meta.url)('../../package.json') as { version: string };

const program = new Command();

program
  .name('gtm-code')
  .description('GTM & GA4 as code — plan and apply Google Tag Manager / Analytics 4 config from YAML')
  .version(version)
  .option('-v, --verbose', 'verbose output', false)
  .option('-q, --quiet', 'suppress non-error output', false)
  .option('-f, --format <type>', 'output format: text, json, markdown', 'text')
  .option('-c, --config <path>', 'path to the analytics config file')
  .option('--dotenv <path>', 'load environment variables from this file (default: .env.analytics or analytics/.env.analytics)')
  .option('-e, --env <name>', 'which entry of the config\'s `environments:` block to use');

// Config interpolation reads `${GTM_ACCOUNT_ID}` and friends straight from `process.env`, so the env
// file has to be in place before any command runs. `loadEnvFile` never overwrites a variable that is
// already set, so a CI `env:` block still wins. The flag is `--dotenv` rather than `--env-file`: Node
// claims the latter for itself and rejects a missing path at startup, before this process runs. It
// was `--env` up to 0.8.4, which now selects an entry of the config's `environments:` block instead.
program.hook('preAction', (_program, actionCommand) => {
  const { dotenv, env, verbose, quiet } = actionCommand.optsWithGlobals<GlobalOptions>();
  try {
    checkEnvIsNotAPath(env);
    const loaded = loadEnvFile(dotenv);
    if (loaded && verbose && !quiet) console.log(`Loaded environment from ${loaded}`);
  } catch (error) {
    printFailure(error);
    process.exit(1);
  }
});

function globalOptions(cmd: Command): GlobalOptions {
  return cmd.optsWithGlobals<GlobalOptions>();
}

program
  .command('init')
  .description('create the initial project structure')
  .action(async function (this: Command) {
    await init(globalOptions(this));
  });

program
  .command('validate')
  .description('validate the analytics config against the schema')
  .action(function (this: Command) {
    validate(globalOptions(this));
  });

program
  .command('plan')
  .description('show what would change without applying it')
  .action(async function (this: Command) {
    await plan(globalOptions(this));
  });

program
  .command('diff')
  .description('compare two config files without touching the network')
  .argument('<fileA>', 'baseline config file')
  .argument('<fileB>', 'desired config file')
  .action(async function (this: Command, fileA: string, fileB: string) {
    await diff(fileA, fileB, globalOptions(this));
  });

program
  .command('drift')
  .description('check whether live state has diverged from config (exit 1 if it has)')
  .action(async function (this: Command) {
    await drift(globalOptions(this));
  });

program
  .command('apply')
  .description('apply the config to GTM/GA4')
  .option('--auto-approve', 'skip the confirmation prompt', false)
  .option('--allow-destroy', 'allow apply to include deletes', false)
  .option('--allow-destroy-protected', 'allow apply to delete resources marked `protected: true`', false)
  .option('--allow-revoke-access', 'allow apply to revoke access from a user `access:` no longer lists (needs --allow-destroy too)', false)
  .action(async function (this: Command) {
    await apply(globalOptions(this));
  });

program
  .command('publish')
  .description('create a GTM container version from the current workspace and publish it')
  .action(async function (this: Command) {
    await publish(globalOptions(this));
  });

program
  .command('rollback')
  .description('republish the container version that was live before the current one')
  .option('--auto-approve', 'skip the confirmation prompt', false)
  .action(async function (this: Command) {
    await rollback(globalOptions(this));
  });

program
  .command('pull')
  .description('reverse-generate YAML from a live GTM container and GA4 property')
  .option('--resource <kindAndId>', 'pull one resource into the existing config, e.g. tag:generate_lead_tag')
  .option('--out <path>', 'where to write the generated config (default: the resolved config path)')
  .option('--from-export <path>', 'read a GTM UI container export (Admin > Export Container) instead of calling the API')
  .action(async function (this: Command) {
    const opts = this.opts<{ resource?: string; out?: string; fromExport?: string }>();
    await pull({ ...globalOptions(this), resource: opts.resource, out: opts.out, fromExport: opts.fromExport });
  });

program
  .command('adopt')
  .description('stamp ownership on a resource pull already brought into the config, so plan/apply treat it as managed')
  .argument('<kindAndId>', 'e.g. tag:generate_lead_tag')
  .action(async function (this: Command, resourceArg: string) {
    await adopt(resourceArg, globalOptions(this));
  });

program
  .command('docs')
  .description('generate a data dictionary (markdown) from the events in the config')
  .option('--out <path>', 'write to this file instead of stdout')
  .action(function (this: Command) {
    const opts = this.opts<{ out?: string }>();
    docs({ ...globalOptions(this), out: opts.out });
  });

program
  .command('generate')
  .description('generate typed event helpers (TypeScript types plus a track() function) from the config')
  .option('--out <path>', 'write to this file instead of stdout')
  .action(function (this: Command) {
    const opts = this.opts<{ out?: string }>();
    generate({ ...globalOptions(this), out: opts.out });
  });

program
  .command('verify')
  .description('query the GA4 Data API for declared events actually received, and flag ones GTM never sent (exit 1 if it finds a problem)')
  .option('--days <n>', 'how many trailing days to check', '28')
  .action(async function (this: Command) {
    const opts = this.opts<{ days: string }>();
    await verify({ ...globalOptions(this), days: opts.days });
  });

program
  .command('doctor')
  .description('check credentials, API enablement, and GA4 Data API quota headroom, explaining what is missing')
  .action(async function (this: Command) {
    await doctor(globalOptions(this));
  });

await program.parseAsync();
