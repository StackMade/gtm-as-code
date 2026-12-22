import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as S from './schema.js';
import { ENVIRONMENT_OVERRIDABLE_PATHS } from './loader.js';
import { BUILT_IN_VARIABLE_NAMES } from '../providers/google/gtm/builtin-variables.js';
import { SUPPORTED_GTM_TYPES } from '../providers/google/gtm/mapping.js';
import { CONFIG_SCHEMA_URL } from '../cli/commands/init.js';

// Tests run from dist/config/, so the repo root is two levels up.
const schema = JSON.parse(
  readFileSync(new URL('../../schema/analytics-v1.schema.json', import.meta.url), 'utf8'),
);

type Node = Record<string, unknown>;

/** Walks property names from the root, following `$ref`s, a single-entry `allOf`, `additionalProperties` (as `*`) and array `items` (as `[]`). */
function at(path: string): Node {
  let node: Node = schema;
  const deref = () => {
    for (;;) {
      if (typeof node.$ref === 'string') node = schema.$defs[(node.$ref as string).replace('#/$defs/', '')];
      else if (Array.isArray(node.allOf) && node.allOf.length === 1 && node.properties === undefined) node = node.allOf[0] as Node;
      else return;
    }
  };
  for (const segment of path.split('.').filter(Boolean)) {
    deref();
    if (segment === '*') node = node.additionalProperties as Node;
    else if (segment === '[]') node = node.items as Node;
    else node = (node.properties as Record<string, Node>)[segment];
    assert.ok(node, `no schema node at ${path} (${segment})`);
  }
  deref();
  return node;
}

const sorted = (keys: readonly string[]) => [...keys].sort();

const CLOSED_OBJECTS: [string, readonly string[]][] = [
  ['', [...S.TOP_LEVEL_KEYS, 'extends', 'environments']],
  ['project', S.PROJECT_KEYS],
  ['google', S.GOOGLE_KEYS],
  ['google.gtm', S.GOOGLE_GTM_KEYS],
  ['google.ga4', S.GOOGLE_GA4_KEYS],
  ['events.*', S.EVENT_KEYS],
  ['events.*.consent', S.CONSENT_KEYS],
  ['events.*.parameters.*', S.PARAMETER_KEYS],
  ['gtm', S.GTM_TOP_LEVEL_KEYS],
  ['gtm.triggers.*.filter.[]', S.TRIGGER_FILTER_KEYS],
  ['gtm.environments.*', S.GTM_ENVIRONMENT_KEYS],
  ['gtm.templates.*', S.GTM_TEMPLATE_KEYS],
  ['gtm.templates.*.gallery', S.GTM_TEMPLATE_GALLERY_KEYS],
  ['gtm.tags.*.parameter.[]', S.GTM_PARAMETER_KEYS],
  ['ga4', S.GA4_TOP_LEVEL_KEYS],
  ['moved.[]', S.MOVE_KEYS],
  ['access', S.ACCESS_KEYS],
  ['ga4.dimensions.*', S.DIMENSION_KEYS],
  ['ga4.metrics.*', S.METRIC_KEYS],
  ['ga4.attributionSettings', S.ATTRIBUTION_SETTINGS_KEYS],
  ['ga4.enhancedMeasurement', S.ENHANCED_MEASUREMENT_KEYS],
  ['ga4.audiences.*', S.AUDIENCE_KEYS],
  ['ga4.audiences.*.eventTrigger', S.AUDIENCE_EVENT_TRIGGER_KEYS],
  ['ga4.audiences.*.filterClauses.[]', S.AUDIENCE_FILTER_CLAUSE_KEYS],
  ['ga4.audiences.*.filterClauses.[].filter', S.AUDIENCE_FILTER_EXPRESSION_KEYS],
  [
    'ga4.audiences.*.filterClauses.[].filter.dimensionOrMetric',
    S.AUDIENCE_DIMENSION_OR_METRIC_FILTER_KEYS,
  ],
  [
    'ga4.audiences.*.filterClauses.[].filter.dimensionOrMetric.string',
    S.AUDIENCE_STRING_FILTER_KEYS,
  ],
  [
    'ga4.audiences.*.filterClauses.[].filter.dimensionOrMetric.inList',
    S.AUDIENCE_IN_LIST_FILTER_KEYS,
  ],
  [
    'ga4.audiences.*.filterClauses.[].filter.dimensionOrMetric.numeric',
    S.AUDIENCE_NUMERIC_FILTER_KEYS,
  ],
  [
    'ga4.audiences.*.filterClauses.[].filter.dimensionOrMetric.between',
    S.AUDIENCE_BETWEEN_FILTER_KEYS,
  ],
  ['ga4.audiences.*.filterClauses.[].filter.event', S.AUDIENCE_EVENT_FILTER_KEYS],
  ['ga4.eventCreateRules.*', S.EVENT_CREATE_RULE_KEYS],
  ['ga4.eventCreateRules.*.eventConditions.[]', S.MATCHING_CONDITION_KEYS],
  ['ga4.eventCreateRules.*.parameterMutations.[]', S.PARAMETER_MUTATION_KEYS],
  ['ga4.eventEditRules.*', S.EVENT_EDIT_RULE_KEYS],
  ['ga4.calculatedMetrics.*', S.CALCULATED_METRIC_KEYS],
  ['ga4.channelGroups.*', S.CHANNEL_GROUP_KEYS],
  ['ga4.channelGroups.*.groupingRule.[]', S.GROUPING_RULE_KEYS],
  ['ga4.channelGroups.*.groupingRule.[].expression', S.CHANNEL_GROUP_FILTER_EXPRESSION_KEYS],
  ['ga4.channelGroups.*.groupingRule.[].expression.filter', S.CHANNEL_GROUP_FILTER_KEYS],
  [
    'ga4.channelGroups.*.groupingRule.[].expression.filter.string',
    S.CHANNEL_GROUP_STRING_FILTER_KEYS,
  ],
  ['ga4.channelGroups.*.groupingRule.[].expression.filter.inList', S.CHANNEL_GROUP_IN_LIST_KEYS],
];

for (const [path, keys] of CLOSED_OBJECTS) {
  test(`JSON Schema at "${path || '(root)'}" allows exactly the keys schema.ts allows`, () => {
    const node = at(path);
    assert.deepEqual(sorted(Object.keys(node.properties as Node)), sorted(keys));
    assert.equal(node.additionalProperties, false);
  });
}

const ENUMS: [string, readonly string[]][] = [
  ['events.*.consent.status', S.CONSENT_STATUSES],
  ['events.*.parameters.*.type', S.PARAMETER_TYPES],
  ['gtm.variables.*.type', SUPPORTED_GTM_TYPES.variable],
  ['gtm.triggers.*.type', SUPPORTED_GTM_TYPES.trigger],
  ['gtm.tags.*.type', SUPPORTED_GTM_TYPES.tag],
  ['gtm.triggers.*.filter.[].operator', S.TRIGGER_FILTER_OPERATOR_NAMES],
  ['gtm.builtInVariables.[]', BUILT_IN_VARIABLE_NAMES],
  ['ga4.dimensions.*.scope', S.SCOPES],
  ['ga4.metrics.*.scope', S.SCOPES],
  ['ga4.dataRetention', S.RETENTION_DURATIONS],
  ['moved.[].kind', S.MOVABLE_KINDS],
  ['access.gtm.*', S.GTM_ACCESS_PERMISSIONS],
  ['ga4.googleSignals', S.GOOGLE_SIGNALS_STATES],
  ['ga4.audiences.*.eventTrigger.logCondition', S.AUDIENCE_LOG_CONDITIONS],
  ['ga4.audiences.*.exclusionDurationMode', S.AUDIENCE_EXCLUSION_DURATION_MODES],
  ['ga4.audiences.*.filterClauses.[].clauseType', S.AUDIENCE_CLAUSE_TYPES],
  ['ga4.audiences.*.filterClauses.[].scope', S.AUDIENCE_FILTER_SCOPES],
  [
    'ga4.audiences.*.filterClauses.[].filter.dimensionOrMetric.string.matchType',
    S.AUDIENCE_STRING_MATCH_TYPES,
  ],
  [
    'ga4.audiences.*.filterClauses.[].filter.dimensionOrMetric.numeric.operation',
    S.AUDIENCE_NUMERIC_OPERATIONS,
  ],
  ['ga4.eventCreateRules.*.eventConditions.[].comparisonType', S.COMPARISON_TYPES],
  ['ga4.calculatedMetrics.*.metricUnit', S.METRIC_UNITS],
  [
    'ga4.channelGroups.*.groupingRule.[].expression.filter.string.matchType',
    S.CHANNEL_GROUP_STRING_MATCH_TYPES,
  ],
];

for (const [path, values] of ENUMS) {
  test(`JSON Schema enum at "${path}" matches schema.ts`, () => {
    assert.deepEqual(sorted(at(path).enum as string[]), sorted(values));
  });
}

test('JSON Schema "exactly one of" rules match schema.ts', () => {
  const oneOfKeys = (path: string) =>
    (at(path).oneOf as { required: string[] }[]).map((branch) => branch.required[0]);
  assert.deepEqual(
    sorted(oneOfKeys('ga4.audiences.*.filterClauses.[].filter.dimensionOrMetric')),
    sorted(S.AUDIENCE_ONE_FILTER_KEYS),
  );
  assert.deepEqual(
    sorted(oneOfKeys('ga4.channelGroups.*.groupingRule.[].expression.filter')),
    sorted(S.CHANNEL_GROUP_ONE_FILTER_KEYS),
  );
});

test('JSON Schema GA4 naming limits and consent-required tag types match schema.ts', () => {
  assert.deepEqual(at('events').propertyNames, {
    pattern: S.GA4_NAME_PATTERN.source,
    maxLength: S.GA4_NAME_MAX_LENGTH,
  });
  assert.equal(at('events.*.parameters').maxProperties, S.GA4_MAX_PARAMETERS_PER_EVENT);
  const tagIf = (at('gtm.tags.*').if as { properties: { type: { enum: string[] } } }).properties
    .type.enum;
  assert.deepEqual(sorted(tagIf), sorted(S.TAG_TYPES_THAT_NEED_CONSENT));
});

test('the numeric id pattern accepts digits and ${VAR} references, nothing else', () => {
  const pattern = new RegExp(at('google.gtm.accountId').pattern as string);
  for (const ok of ['123456789', '${GTM_ACCOUNT_ID}', '${GA4_PROPERTY_ID:-123}'])
    assert.ok(pattern.test(ok), ok);
  for (const bad of ['', 'GTM-ABC123', '../1', '12?x']) assert.ok(!pattern.test(bad), bad);
});

test('gtm-code init writes the schema $id into the scaffold', () => {
  assert.equal(CONFIG_SCHEMA_URL, schema.$id);
});

test('JSON Schema environment overrides allow exactly the paths loader.ts lets an environment set', () => {
  const leaves: string[] = [];
  const walk = (path: string) => {
    const node = at(path);
    if (!node.properties) return leaves.push(path.replace(/^environments\.\*\./, ''));
    assert.equal(node.additionalProperties, false, path);
    for (const key of Object.keys(node.properties as Node)) walk(`${path}.${key}`);
  };
  walk('environments.*');
  assert.deepEqual(
    sorted(leaves),
    sorted(ENVIRONMENT_OVERRIDABLE_PATHS.map((path) => path.join('.'))),
  );
});

test('JSON Schema access block uses the GA4 roles and email pattern schema.ts uses', () => {
  assert.deepEqual(sorted(schema.$defs.ga4AccessRole.enum), sorted(S.GA4_ACCESS_ROLES));
  assert.equal(schema.$defs.email.pattern, S.EMAIL_PATTERN.source);
  const ga4Value = at('access.ga4.*').anyOf as Node[];
  assert.deepEqual(ga4Value[0], { $ref: '#/$defs/ga4AccessRole' });
  assert.deepEqual((ga4Value[1].items as Node).$ref, '#/$defs/ga4AccessRole');
  for (const section of ['access.gtm', 'access.ga4']) {
    assert.deepEqual(at(section).propertyNames, { $ref: '#/$defs/email' });
  }
});

test('template tag parameters need a key at the top level and in a map, not in a list', () => {
  const keyed = schema.$defs.gtmKeyedParameter as Node;
  assert.deepEqual(keyed.required, ['type', 'key']);
  assert.equal(((at('gtm.tags.*.parameter') as Node).items as Node).$ref, '#/$defs/gtmKeyedParameter');
  const param = schema.$defs.gtmParameter as Node & { properties: Record<string, Node> };
  assert.equal((param.properties.map.items as Node).$ref, '#/$defs/gtmKeyedParameter');
  assert.equal((param.properties.list.items as Node).$ref, '#/$defs/gtmParameter');
});
