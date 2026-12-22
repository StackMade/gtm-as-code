import { readFileSync, existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseYaml, MERGEABLE_MAP_PATHS, type ParsedConfig } from './parser.js';
import { ConfigError } from './errors.js';

const DEFAULT_CANDIDATES = ['analytics.yaml', 'analytics/analytics.yaml'];

export function resolveConfigPath(configFlag?: string, cwd: string = process.cwd()): string {
  if (configFlag) {
    const explicit = resolve(cwd, configFlag);
    if (!existsSync(explicit)) {
      throw new Error(`Config file not found: ${configFlag}`);
    }
    return explicit;
  }
  for (const candidate of DEFAULT_CANDIDATES) {
    const full = resolve(cwd, candidate);
    if (existsSync(full)) return full;
  }
  throw new Error(
    `No analytics config found. Expected one of: ${DEFAULT_CANDIDATES.join(', ')} (or pass --config <path>).`,
  );
}

/**
 * `environment` is the `--env <name>` argument. It is resolved after `extends:` so a shared pack can
 * be extended by every environment, and before validation so the rest of the pipeline never learns
 * that environments exist: it sees one ordinary config with one container and one property.
 */
export function loadConfig(configFlag?: string, environment?: string, cwd: string = process.cwd()): ParsedConfig {
  const path = resolveConfigPath(configFlag, cwd);
  const source = readFileSync(path, 'utf8');
  return applyEnvironment(resolveExtends(parseYaml(path, source), new Set([path]), projectRoot(path, cwd)), environment);
}

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** The directory `extends:` may not leave: the enclosing git checkout, else cwd, else the config's own directory. */
function projectRoot(configPath: string, cwd: string): string {
  const configDir = dirname(realpathSync(configPath));
  for (let dir = configDir; dir !== dirname(dir); dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir;
  }
  const realCwd = realpathSync(cwd);
  return isInside(realCwd, configDir) ? realCwd : configDir;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getIn(root: unknown, path: string[]): unknown {
  let node = root;
  for (const segment of path) {
    if (!isPlainObject(node)) return undefined;
    node = node[segment];
  }
  return node;
}

function setIn(root: Record<string, unknown>, path: string[], key: string, value: unknown): void {
  let node = root;
  for (const segment of path) {
    if (!isPlainObject(node[segment])) node[segment] = {};
    node = node[segment] as Record<string, unknown>;
  }
  node[key] = value;
}

const NOT_ALLOWED_BODY = [
  { label: 'Not allowed in an extends target', value: 'only events, gtm.{variables,triggers,tags,folders}, and ga4.{dimensions,metrics,keyEvents}' },
];

/** Sections an `extends:` target may not touch: identity, credentials, and anything else root-only. */
function checkOnlyMergeableSections(include: ParsedConfig): void {
  const data = include.data;
  if (!isPlainObject(data)) return;

  const allowedTop = new Set(MERGEABLE_MAP_PATHS.map((p) => p[0]));
  for (const key of Object.keys(data)) {
    if (!allowedTop.has(key)) throw new ConfigError(include.file, undefined, key, NOT_ALLOWED_BODY);
  }

  for (const top of allowedTop) {
    const allowedSub = new Set(MERGEABLE_MAP_PATHS.filter((p) => p[0] === top && p.length > 1).map((p) => p[1]));
    if (allowedSub.size === 0) continue; // `events` has no sub-keys to restrict; every event name is allowed
    const section = getIn(data, [top]);
    if (!isPlainObject(section)) continue;
    for (const subKey of Object.keys(section)) {
      if (!allowedSub.has(subKey)) {
        throw new ConfigError(include.file, undefined, `${top}.${subKey}`, NOT_ALLOWED_BODY);
      }
    }
  }
}

function mergeInclude(target: Record<string, unknown>, origins: Map<string, ParsedConfig>, include: ParsedConfig): void {
  checkOnlyMergeableSections(include);

  for (const prefix of MERGEABLE_MAP_PATHS) {
    const sourceMap = getIn(include.data, prefix);
    if (!isPlainObject(sourceMap)) continue;

    for (const [key, value] of Object.entries(sourceMap)) {
      const originKey = [...prefix, key].join('.');
      const existingMap = getIn(target, prefix);
      if (isPlainObject(existingMap) && key in existingMap) {
        const priorFile = origins.get(originKey)?.file ?? 'the root config';
        throw new ConfigError(include.file, undefined, originKey, [
          { label: 'Defined more than once via extends', value: `already defined in ${priorFile}` },
        ]);
      }
      setIn(target, prefix, key, value);
      origins.set(originKey, include.origins?.get(originKey) ?? include);
    }
  }
}

function resolveExtends(parsed: ParsedConfig, visited: Set<string>, root: string): ParsedConfig {
  const data = parsed.data;
  if (!isPlainObject(data) || data.extends === undefined) return parsed;

  const raw = data.extends;
  const paths = Array.isArray(raw) ? raw : [raw];
  const dir = dirname(parsed.file);

  const merged: Record<string, unknown> = { ...data };
  delete merged.extends;
  const origins = new Map<string, ParsedConfig>();

  for (const rel of paths) {
    if (typeof rel !== 'string') {
      throw new ConfigError(parsed.file, undefined, 'extends', [
        { label: 'Expected', value: 'a string, or an array of strings' },
      ]);
    }
    const includePath = resolve(dir, rel);
    if (visited.has(includePath)) {
      throw new ConfigError(parsed.file, undefined, 'extends', [{ label: 'Circular extends', value: includePath }]);
    }
    if (!existsSync(includePath)) {
      throw new ConfigError(parsed.file, undefined, 'extends', [{ label: 'Include not found', value: includePath }]);
    }

    // A pull request controls this path, and can commit a symlink, so compare where it really lands.
    const realIncludePath = realpathSync(includePath);
    if (!isInside(root, realIncludePath)) {
      throw new ConfigError(parsed.file, undefined, 'extends', [
        { label: 'Include outside the project', value: rel },
        ...(realIncludePath !== includePath ? [{ label: 'Resolves to', value: realIncludePath }] : []),
        { label: 'Allowed', value: `files under ${root}` },
        { label: 'Why', value: 'since 0.11.1 extends: cannot leave the git checkout, because a pull request can change this path' },
        { label: 'Fix', value: 'copy the file into the project and extend it by a relative path, for example ./packs/shared.yaml' },
      ]);
    }

    const includeSource = readFileSync(realIncludePath, 'utf8');
    const includeParsed = resolveExtends(parseYaml(includePath, includeSource), new Set([...visited, includePath]), root);
    mergeInclude(merged, origins, includeParsed);
  }

  // Root entries were already in `merged` before any include ran, so `mergeInclude`'s collision
  // check rejects an include that redefines them: root wins by construction, not by a merge order
  // trick. Anything not recorded in `origins` above is root's own, and `locateLine`/`locateFile`
  // already fall back to `parsed` (the root) for a path with no origins entry.

  return { ...parsed, data: merged, origins };
}

/** The only paths an `environments:` entry may set. Everything else is shared across environments,
 *  which is the point of the block: one tracking plan, several places to apply it. */
export const ENVIRONMENT_OVERRIDABLE_PATHS: string[][] = [
  ['google', 'gtm', 'accountId'],
  ['google', 'gtm', 'containerId'],
  ['google', 'gtm', 'workspace'],
  ['google', 'ga4', 'propertyId'],
  ['google', 'ga4', 'measurementId'],
  ['ga4', 'streamWebsiteUrl'],
];

function environmentNames(environments: Record<string, unknown>): string {
  const names = Object.keys(environments);
  return names.length > 0 ? names.join(', ') : '(none declared)';
}

/**
 * Every leaf path present in `body`, so an unsupported one can be named rather than ignored. An
 * empty object counts as a leaf: `events: {generate_lead: {parameters: {}}}` otherwise yields no
 * paths at all and slips past the overridable-path check with nothing to report.
 */
function leafPaths(body: Record<string, unknown>, prefix: string[] = []): string[][] {
  const paths: string[][] = [];
  for (const [key, value] of Object.entries(body)) {
    if (isPlainObject(value) && Object.keys(value).length > 0) paths.push(...leafPaths(value, [...prefix, key]));
    else paths.push([...prefix, key]);
  }
  return paths;
}

export function applyEnvironment(parsed: ParsedConfig, environment?: string): ParsedConfig {
  const data = parsed.data;
  if (!isPlainObject(data) || data.environments === undefined) {
    if (environment !== undefined) {
      throw new ConfigError(parsed.file, undefined, 'environments', [
        { label: 'Expected', value: `an \`environments:\` block declaring "${environment}"` },
        { label: 'Received', value: 'a config with no `environments:` block' },
      ]);
    }
    return parsed;
  }

  const environments = data.environments;
  if (!isPlainObject(environments)) {
    throw new ConfigError(parsed.file, undefined, 'environments', [
      { label: 'Expected', value: 'a map of environment name to its overrides' },
    ]);
  }

  // Selection is never implicit. A config that declares environments is a config where "which
  // container am I about to write to" has more than one answer, and guessing at it is how a staging
  // apply reaches production.
  if (environment === undefined) {
    throw new ConfigError(parsed.file, undefined, 'environments', [
      { label: 'Expected', value: '--env <name>, because this config declares environments' },
      { label: 'Declared environments', value: environmentNames(environments) },
    ]);
  }

  const body = environments[environment];
  if (body === undefined) {
    throw new ConfigError(parsed.file, undefined, `environments.${environment}`, [
      { label: 'Expected', value: 'one of the declared environments' },
      { label: 'Declared environments', value: environmentNames(environments) },
    ]);
  }
  if (!isPlainObject(body)) {
    throw new ConfigError(parsed.file, undefined, `environments.${environment}`, [
      { label: 'Expected', value: 'an object of overrides' },
    ]);
  }

  const merged: Record<string, unknown> = structuredClone(data);
  delete merged.environments;

  const allowed = new Set(ENVIRONMENT_OVERRIDABLE_PATHS.map((path) => path.join('.')));
  for (const path of leafPaths(body)) {
    if (!allowed.has(path.join('.'))) {
      throw new ConfigError(parsed.file, undefined, `environments.${environment}.${path.join('.')}`, [
        { label: 'Not overridable per environment', value: [...allowed].join(', ') },
      ]);
    }
    setIn(merged, path.slice(0, -1), path[path.length - 1], getIn(body, path));
  }

  return { ...parsed, data: merged };
}
