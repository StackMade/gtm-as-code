import { ConfigError } from './errors.js';
import { locateLine, locateFile, type ParsedConfig } from './parser.js';
import { closestMatch } from './suggest.js';
import { BUILT_IN_VARIABLE_NAMES } from '../providers/google/gtm/builtin-variables.js';
import { BUILT_IN_TRIGGERS, BUILT_IN_TRIGGER_NAMES } from '../providers/google/gtm/builtin-triggers.js';
import {
  canonicalParameters,
  SUPPORTED_GTM_TYPES,
  TRIGGER_FILTER_OPERATORS,
  type GtmParam,
  type TriggerFilterCondition,
} from '../providers/google/gtm/mapping.js';

export interface EventParameterDef {
  /** `items` is GA4's ecommerce item array (view_item, add_to_cart, purchase, ...). */
  type: 'string' | 'number' | 'boolean' | 'items';
  dimension?: boolean;
  optional?: boolean;
}

export interface EventDef {
  description?: string;
  keyEvent?: boolean;
  parameters: Record<string, EventParameterDef>;
  /** Consent the event's compiled `ga4Event` tag requires before firing. */
  consent?: ConsentDef;
}

export interface ResourceDef {
  type: string;
  /** Folder name (from `gtm.folders`) this resource is organized under. */
  folder?: string;
  /** Require `--allow-destroy-protected` (beyond `--allow-destroy`) before `apply` may delete this resource. */
  protected?: boolean;
  [key: string]: unknown;
}

export interface ConsentDef {
  status: 'needed' | 'notNeeded';
  /** Consent types this tag needs granted (GA4's `ad_storage`, `analytics_storage`, etc). Required when `status` is `needed`. */
  types?: string[];
}

export interface TagDef extends ResourceDef {
  trigger?: string[];
  /** Trigger names that block this tag from firing (GTM's `blockingTriggerId`). */
  exceptTrigger?: string[];
  /** Tag names that must fire (and succeed) before this tag (GTM's `setupTag`). */
  setupTags?: string[];
  /** Tag names that fire after this tag (GTM's `teardownTag`). */
  teardownTags?: string[];
  /** Consent this tag requires before firing (GTM's `consentSettings`). */
  consent?: ConsentDef;
  /** `type: template` only: the `gtm.templates` key the tag is built from. */
  template?: string;
  /** `type: template` only: GTM's own parameter list, passed through in canonical order. */
  parameter?: GtmParam[];
}

export interface DimensionDef {
  scope: 'event' | 'user';
  parameter: string;
  protected?: boolean;
}

export interface MetricDef {
  scope: 'event' | 'user';
  parameter: string;
  measurementUnit?: string;
  protected?: boolean;
}

export interface EnhancedMeasurementDef {
  scrollsEnabled?: boolean;
  outboundClicksEnabled?: boolean;
  siteSearchEnabled?: boolean;
  videoEngagementEnabled?: boolean;
  fileDownloadsEnabled?: boolean;
  formInteractionsEnabled?: boolean;
}

/**
 * `adsWebConversionDataExportScope` is deliberately excluded: it's an Ads-linking concept, not
 * shown on GA4's Attribution settings UI page, and confirmed live (2026-08-31) to reject being
 * set back to its own current value (`400 INVALID_ARGUMENT`), unlike the three fields here.
 */
export interface AttributionSettingsDef {
  reportingAttributionModel?: string;
  acquisitionConversionEventLookbackWindow?: string;
  otherConversionEventLookbackWindow?: string;
}

export interface AudienceEventTriggerDef {
  eventName: string;
  logCondition: string;
}

export interface AudienceStringFilterDef {
  matchType: string;
  value: string;
  caseSensitive?: boolean;
}

export interface AudienceInListFilterDef {
  values: string[];
  caseSensitive?: boolean;
}

export interface AudienceNumericFilterDef {
  operation: string;
  value: number;
}

export interface AudienceBetweenFilterDef {
  from: number;
  to: number;
}

export interface AudienceDimensionOrMetricFilterDef {
  fieldName: string;
  atAnyPointInTime?: boolean;
  inAnyNDayPeriod?: number;
  string?: AudienceStringFilterDef;
  inList?: AudienceInListFilterDef;
  numeric?: AudienceNumericFilterDef;
  between?: AudienceBetweenFilterDef;
}

export interface AudienceEventFilterDef {
  eventName: string;
  /** Itself a full filter expression, scoped to this event's parameters. */
  parameterFilter?: AudienceFilterExpressionDef;
}

/** Recursive: exactly one of `and`/`or`/`not`/`dimensionOrMetric`/`event` is set. `sequenceFilter` isn't supported yet. */
export interface AudienceFilterExpressionDef {
  and?: AudienceFilterExpressionDef[];
  or?: AudienceFilterExpressionDef[];
  not?: AudienceFilterExpressionDef;
  dimensionOrMetric?: AudienceDimensionOrMetricFilterDef;
  event?: AudienceEventFilterDef;
}

export interface AudienceFilterClauseDef {
  clauseType: 'INCLUDE' | 'EXCLUDE';
  scope: string;
  filter: AudienceFilterExpressionDef;
}

export interface AudienceDef {
  description: string;
  /** Immutable once created (GA4 API constraint) — editing it means a new audience, not an update. */
  membershipDurationDays: number;
  eventTrigger?: AudienceEventTriggerDef;
  /** Immutable once created. */
  exclusionDurationMode?: string;
  /** Immutable once created. */
  filterClauses: AudienceFilterClauseDef[];
  protected?: boolean;
}

export interface MatchingConditionDef {
  field: string;
  comparisonType: string;
  value: string;
  negated?: boolean;
}

export interface ParameterMutationDef {
  parameter: string;
  parameterValue: string;
}

/** Config key is the rule's `destinationEvent` — GA4's `EventCreateRule` has no separate label field. */
export interface EventCreateRuleDef {
  eventConditions: MatchingConditionDef[];
  sourceCopyParameters?: boolean;
  parameterMutations?: ParameterMutationDef[];
}

/** Config key is the rule's `displayName`, like `AudienceDef`. */
export interface EventEditRuleDef {
  eventConditions: MatchingConditionDef[];
  parameterMutations: ParameterMutationDef[];
}

/** Config key is `calculatedMetricId`, GA4's immutable identifier, passed at create time as a
 *  query param, not a body field. `displayName` is a separate, mutable human label. */
export interface CalculatedMetricDef {
  displayName: string;
  metricUnit: string;
  formula: string;
  description?: string;
}

export interface ChannelGroupFilterDef {
  fieldName: string;
  string?: { matchType: string; value: string };
  inList?: { values: string[] };
}

/** Recursive, like `AudienceFilterExpressionDef`, but flatter: GA4's `ChannelGroupFilter` has no
 *  dimensionOrMetric/event wrapper, just a plain `filter` leaf. */
export interface ChannelGroupFilterExpressionDef {
  and?: ChannelGroupFilterExpressionDef[];
  or?: ChannelGroupFilterExpressionDef[];
  not?: ChannelGroupFilterExpressionDef;
  filter?: ChannelGroupFilterDef;
}

export interface GroupingRuleDef {
  displayName: string;
  expression: ChannelGroupFilterExpressionDef;
}

/** Config key is the group's `displayName`, like `AudienceDef`. */
export interface ChannelGroupDef {
  description?: string;
  groupingRule: GroupingRuleDef[];
  primary?: boolean;
  protected?: boolean;
}

/** A GTM environment. The config key is its GTM name; `description` holds ownership, not user text. */
export interface GtmEnvironmentDef {
  /** The site this environment previews, GTM's `url`. */
  url?: string;
  /** GTM's `enableDebug`: whether the environment's snippet opens in preview mode. Always set. */
  enableDebug: boolean;
  protected?: boolean;
}

/** A community-gallery template, imported by sha and tracked in `.analytics/state.json`. */
export interface GtmTemplateDef {
  gallery: { owner: string; repository: string; version: string };
  /** Importing grants the template the permissions it declares, so config has to say so. Always `true`. */
  acknowledgePermissions: true;
}

/** One rename: the live `kind` resource called `from` is the one config now calls `to`. */
export interface MoveDef {
  kind: MovableKind;
  from: string;
  to: string;
}

/** Kinds whose id is a mutable name in GTM or GA4, so a rename can be an update. */
export const MOVABLE_KINDS = [
  'gtm.folder',
  'gtm.variable',
  'gtm.trigger',
  'gtm.tag',
  'gtm.environment',
  // Only the state entry changes: GTM never sees the key.
  'gtm.template',
  'ga4.dimension',
  'ga4.metric',
  'ga4.audience',
  'ga4.eventEditRule',
  'ga4.channelGroup',
  'ga4.measurementProtocolSecret',
] as const;
export type MovableKind = (typeof MOVABLE_KINDS)[number];
/** Kinds whose id is immutable in GA4: a new id is a new object, whatever config says. */
const IMMOVABLE_KINDS: Record<string, string> = {
  'ga4.keyEvent': 'a key event is identified by its eventName, which GA4 does not let you change',
  'ga4.calculatedMetric': 'a calculated metric is identified by its calculatedMetricId, which GA4 does not let you change',
  'ga4.eventCreateRule': 'an event create rule is identified by its destinationEvent, which apply does not update',
};
export const MOVE_KEYS = ['kind', 'from', 'to'];

export interface AnalyticsConfig {
  version: 1;
  project: { name: string };
  google: {
    gtm: { accountId: string; containerId: string; workspace?: string };
    ga4: { propertyId: string; measurementId?: string };
  };
  events: Record<string, EventDef>;
  gtm: {
    variables: Record<string, ResourceDef>;
    triggers: Record<string, ResourceDef>;
    tags: Record<string, TagDef>;
    folders: Record<string, unknown>;
    builtInVariables: string[];
    environments: Record<string, GtmEnvironmentDef>;
    templates: Record<string, GtmTemplateDef>;
  };
  ga4: {
    dimensions: Record<string, DimensionDef>;
    metrics: Record<string, MetricDef>;
    keyEvents: Record<string, unknown>;
    /** The web data stream these stream-scoped settings apply to, looked up by URL, never created. */
    streamWebsiteUrl?: string;
    dataRetention?: string;
    googleSignals?: string;
    attributionSettings?: AttributionSettingsDef;
    enhancedMeasurement?: EnhancedMeasurementDef;
    audiences: Record<string, AudienceDef>;
    /** Stream-scoped, like `enhancedMeasurement` — both require `streamWebsiteUrl`. */
    eventCreateRules: Record<string, EventCreateRuleDef>;
    eventEditRules: Record<string, EventEditRuleDef>;
    calculatedMetrics: Record<string, CalculatedMetricDef>;
    channelGroups: Record<string, ChannelGroupDef>;
    /** Stream-scoped, like `eventCreateRules`/`eventEditRules` — requires `streamWebsiteUrl`. */
    measurementProtocolSecrets: Record<string, unknown>;
  };
  /** Pending renames, see `MoveDef`. Absent when the config has no `moved:` block. */
  moved?: MoveDef[];
  /** Who has access to this config's container and property. Absent when the config has no `access:` block. */
  access?: AccessDef;
}

/** Emails are lower-cased. GA4 roles are short names, sorted, without the `predefinedRoles/` prefix. */
export interface AccessDef {
  gtm: Record<string, GtmAccessPermission>;
  ga4: Record<string, Ga4AccessRole[]>;
}

type Json = Record<string, unknown>;

export const TOP_LEVEL_KEYS = ['version', 'project', 'google', 'events', 'gtm', 'ga4', 'moved', 'access'];
export const ACCESS_KEYS = ['gtm', 'ga4'];
/** Container permissions `access.gtm` may grant. `noAccess` is expressed by leaving the user out. */
export const GTM_ACCESS_PERMISSIONS = ['read', 'edit', 'approve', 'publish'] as const;
export type GtmAccessPermission = (typeof GTM_ACCESS_PERMISSIONS)[number];
/** GA4 predefined roles, as `predefinedRoles/<name>` minus the prefix. */
export const GA4_ACCESS_ROLES = ['viewer', 'analyst', 'editor', 'admin', 'no-cost-data', 'no-revenue-data'] as const;
export type Ga4AccessRole = (typeof GA4_ACCESS_ROLES)[number];
/** Deliberately loose: Google checks the address itself, this only catches a typo or a non-email key. */
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PROJECT_KEYS = ['name'];
export const GOOGLE_KEYS = ['gtm', 'ga4'];
export const GOOGLE_GTM_KEYS = ['accountId', 'containerId', 'workspace'];
export const GOOGLE_GA4_KEYS = ['propertyId', 'measurementId'];
export const GTM_TOP_LEVEL_KEYS = ['variables', 'triggers', 'tags', 'folders', 'builtInVariables', 'environments', 'templates'];
export const GTM_TEMPLATE_KEYS = ['gallery', 'acknowledgePermissions'];
export const GTM_TEMPLATE_GALLERY_KEYS = ['owner', 'repository', 'version'];
export const CONSENT_KEYS = ['status', 'types'];
export const CONSENT_STATUSES = ['needed', 'notNeeded'] as const;
export const EVENT_KEYS = ['description', 'keyEvent', 'parameters', 'consent'];
export const PARAMETER_KEYS = ['type', 'dimension', 'optional'];
export const PARAMETER_TYPES = ['string', 'number', 'boolean', 'items'] as const;
export const DIMENSION_KEYS = ['scope', 'parameter', 'protected'];
export const METRIC_KEYS = ['scope', 'parameter', 'measurementUnit', 'protected'];
export const SCOPES = ['event', 'user'] as const;
export const GA4_TOP_LEVEL_KEYS = [
  'dimensions',
  'metrics',
  'keyEvents',
  'streamWebsiteUrl',
  'dataRetention',
  'googleSignals',
  'attributionSettings',
  'enhancedMeasurement',
  'audiences',
  'eventCreateRules',
  'eventEditRules',
  'calculatedMetrics',
  'channelGroups',
  'measurementProtocolSecrets',
];
/** `RETENTION_DURATION_UNSPECIFIED` is not a settable value, so it's excluded here. */
export const RETENTION_DURATIONS = ['TWO_MONTHS', 'FOURTEEN_MONTHS', 'TWENTY_SIX_MONTHS', 'THIRTY_EIGHT_MONTHS', 'FIFTY_MONTHS'] as const;
/** `GOOGLE_SIGNALS_STATE_UNSPECIFIED` is not a settable value; `*_CONSENT_*` values are output-only. */
export const GOOGLE_SIGNALS_STATES = ['GOOGLE_SIGNALS_ENABLED', 'GOOGLE_SIGNALS_DISABLED'] as const;
/**
 * Only the current values were confirmed live (2026-08-31); the full enum sets weren't, so these
 * are validated as plain strings and passed through, like `measurementProtocolSecrets.displayName`,
 * rather than `requireEnum`'d against a guessed list.
 */
export const ATTRIBUTION_SETTINGS_KEYS = ['reportingAttributionModel', 'acquisitionConversionEventLookbackWindow', 'otherConversionEventLookbackWindow'];
export const ENHANCED_MEASUREMENT_KEYS = [
  'scrollsEnabled',
  'outboundClicksEnabled',
  'siteSearchEnabled',
  'videoEngagementEnabled',
  'fileDownloadsEnabled',
  'formInteractionsEnabled',
];
export const AUDIENCE_KEYS = ['description', 'membershipDurationDays', 'eventTrigger', 'exclusionDurationMode', 'filterClauses', 'protected'];
export const AUDIENCE_EVENT_TRIGGER_KEYS = ['eventName', 'logCondition'];
export const AUDIENCE_LOG_CONDITIONS = ['AUDIENCE_JOINED', 'AUDIENCE_MEMBERSHIP_RENEWED'] as const;
export const AUDIENCE_EXCLUSION_DURATION_MODES = ['EXCLUDE_TEMPORARILY', 'EXCLUDE_PERMANENTLY'] as const;
export const AUDIENCE_CLAUSE_TYPES = ['INCLUDE', 'EXCLUDE'] as const;
export const AUDIENCE_FILTER_SCOPES = [
  'AUDIENCE_FILTER_SCOPE_WITHIN_SAME_EVENT',
  'AUDIENCE_FILTER_SCOPE_WITHIN_SAME_SESSION',
  'AUDIENCE_FILTER_SCOPE_ACROSS_ALL_SESSIONS',
] as const;
export const AUDIENCE_FILTER_CLAUSE_KEYS = ['clauseType', 'scope', 'filter'];
export const AUDIENCE_FILTER_EXPRESSION_KEYS = ['and', 'or', 'not', 'dimensionOrMetric', 'event'] as const;
export const AUDIENCE_DIMENSION_OR_METRIC_FILTER_KEYS = ['fieldName', 'atAnyPointInTime', 'inAnyNDayPeriod', 'string', 'inList', 'numeric', 'between'];
export const AUDIENCE_ONE_FILTER_KEYS = ['string', 'inList', 'numeric', 'between'] as const;
export const AUDIENCE_STRING_MATCH_TYPES = ['EXACT', 'BEGINS_WITH', 'ENDS_WITH', 'CONTAINS', 'FULL_REGEXP'] as const;
export const AUDIENCE_NUMERIC_OPERATIONS = ['EQUAL', 'LESS_THAN', 'GREATER_THAN'] as const;
export const AUDIENCE_STRING_FILTER_KEYS = ['matchType', 'value', 'caseSensitive'];
export const AUDIENCE_IN_LIST_FILTER_KEYS = ['values', 'caseSensitive'];
export const AUDIENCE_NUMERIC_FILTER_KEYS = ['operation', 'value'];
export const AUDIENCE_BETWEEN_FILTER_KEYS = ['from', 'to'];
export const AUDIENCE_EVENT_FILTER_KEYS = ['eventName', 'parameterFilter'];
export const MATCHING_CONDITION_KEYS = ['field', 'comparisonType', 'value', 'negated'];
/** `COMPARISON_TYPE_UNSPECIFIED` is not a settable value; `REGULAR_EXPRESSION*` are web-stream only,
 *  not enforced here since a mismatch surfaces as GA4's own error on apply. */
export const COMPARISON_TYPES = [
  'EQUALS',
  'EQUALS_CASE_INSENSITIVE',
  'CONTAINS',
  'CONTAINS_CASE_INSENSITIVE',
  'STARTS_WITH',
  'STARTS_WITH_CASE_INSENSITIVE',
  'ENDS_WITH',
  'ENDS_WITH_CASE_INSENSITIVE',
  'GREATER_THAN',
  'GREATER_THAN_OR_EQUAL',
  'LESS_THAN',
  'LESS_THAN_OR_EQUAL',
  'REGULAR_EXPRESSION',
  'REGULAR_EXPRESSION_CASE_INSENSITIVE',
] as const;
export const PARAMETER_MUTATION_KEYS = ['parameter', 'parameterValue'];
export const EVENT_CREATE_RULE_KEYS = ['eventConditions', 'sourceCopyParameters', 'parameterMutations'];
export const EVENT_EDIT_RULE_KEYS = ['eventConditions', 'parameterMutations'];
/** Confirmed live 2026-08-29: `metricUnit` is mutable via PATCH, not immutable as the docs' silence
 *  on the point might suggest. Excludes `METRIC_UNIT_UNSPECIFIED`. */
export const METRIC_UNITS = ['STANDARD', 'CURRENCY', 'FEET', 'MILES', 'METERS', 'KILOMETERS', 'MILLISECONDS', 'SECONDS', 'MINUTES', 'HOURS'] as const;
export const CALCULATED_METRIC_KEYS = ['displayName', 'metricUnit', 'formula', 'description'];
export const CHANNEL_GROUP_KEYS = ['description', 'groupingRule', 'primary', 'protected'];
export const GROUPING_RULE_KEYS = ['displayName', 'expression'];
export const CHANNEL_GROUP_FILTER_EXPRESSION_KEYS = ['and', 'or', 'not', 'filter'] as const;
export const CHANNEL_GROUP_FILTER_KEYS = ['fieldName', 'string', 'inList'];
export const CHANNEL_GROUP_ONE_FILTER_KEYS = ['string', 'inList'] as const;
export const CHANNEL_GROUP_STRING_FILTER_KEYS = ['matchType', 'value'];
export const CHANNEL_GROUP_IN_LIST_KEYS = ['values'];
/** Confirmed live 2026-08-29: unlike `AudienceDimensionOrMetricFilter`'s `stringFilter`, a channel
 *  group's `stringFilter`/`inListFilter` has no `caseSensitive` field — GA4 rejects it outright. */
export const CHANNEL_GROUP_STRING_MATCH_TYPES = ['EXACT', 'BEGINS_WITH', 'ENDS_WITH', 'CONTAINS', 'FULL_REGEXP', 'PARTIAL_REGEXP'] as const;

/** The config format this release reads. It changes only on a breaking change to the format. */
export const CONFIG_VERSION = 1;

export function validateConfig(parsed: ParsedConfig): AnalyticsConfig {
  const root = requireObject(parsed, parsed.data, []);

  // Checked before any key: a newer format may add keys, and "unknown property" would hide the cause.
  if (root.version !== CONFIG_VERSION) {
    const newer = typeof root.version === 'number' && Number.isInteger(root.version) && root.version > CONFIG_VERSION;
    fail(
      parsed,
      ['version'],
      newer
        ? [
            { label: 'Config version', value: String(root.version) },
            { label: 'This gtm-code reads', value: `version ${CONFIG_VERSION} only` },
            { label: 'Fix', value: 'upgrade @stackmade/gtm-as-code to a release that reads this version' },
          ]
        : [
            { label: 'Expected', value: String(CONFIG_VERSION) },
            { label: 'Received', value: describeType(root.version) },
          ],
    );
  }
  checkUnknownKeys(parsed, root, TOP_LEVEL_KEYS, []);

  const project = requireObject(parsed, root.project, ['project']);
  checkUnknownKeys(parsed, project, PROJECT_KEYS, ['project']);
  const projectName = requireString(parsed, project.name, ['project', 'name']);

  const google = requireObject(parsed, root.google, ['google']);
  checkUnknownKeys(parsed, google, GOOGLE_KEYS, ['google']);

  const gtmConfig = requireObject(parsed, google.gtm, ['google', 'gtm']);
  checkUnknownKeys(parsed, gtmConfig, GOOGLE_GTM_KEYS, ['google', 'gtm']);
  const accountId = requireNumericId(parsed, gtmConfig.accountId, ['google', 'gtm', 'accountId']);
  const containerId = requireNumericId(parsed, gtmConfig.containerId, ['google', 'gtm', 'containerId']);
  const workspace =
    gtmConfig.workspace !== undefined
      ? requireString(parsed, gtmConfig.workspace, ['google', 'gtm', 'workspace'])
      : undefined;

  const ga4Config = requireObject(parsed, google.ga4, ['google', 'ga4']);
  checkUnknownKeys(parsed, ga4Config, GOOGLE_GA4_KEYS, ['google', 'ga4']);
  const propertyId = requireNumericId(parsed, ga4Config.propertyId, ['google', 'ga4', 'propertyId']);
  const measurementId =
    ga4Config.measurementId !== undefined
      ? requireString(parsed, ga4Config.measurementId, ['google', 'ga4', 'measurementId'])
      : undefined;

  const events = validateEvents(parsed, root.events ?? {});
  const gtm = validateGtm(parsed, root.gtm ?? {});
  const ga4 = validateGa4(parsed, root.ga4 ?? {});
  const moved = root.moved !== undefined ? validateMoved(parsed, root.moved) : undefined;
  const access = root.access !== undefined ? validateAccess(parsed, root.access) : undefined;

  checkCrossReferences(parsed, gtm, ga4);
  checkConsentLint(parsed, gtm);
  checkPiiLint(parsed, events);
  checkGa4NamingLint(parsed, events);

  return {
    version: 1,
    project: { name: projectName },
    google: {
      gtm: { accountId, containerId, workspace },
      ga4: { propertyId, measurementId },
    },
    events,
    gtm,
    ga4,
    ...(moved ? { moved } : {}),
    ...(access ? { access } : {}),
  };
}

function validateAccess(parsed: ParsedConfig, raw: unknown): AccessDef {
  const root = requireObject(parsed, raw ?? {}, ['access']);
  checkUnknownKeys(parsed, root, ACCESS_KEYS, ['access']);
  const gtm: Record<string, GtmAccessPermission> = {};
  for (const [key, value] of Object.entries(requireObject(parsed, root.gtm ?? {}, ['access', 'gtm']))) {
    const email = accessEmail(parsed, key, gtm, ['access', 'gtm']);
    gtm[email] = requireEnum(parsed, value, GTM_ACCESS_PERMISSIONS, ['access', 'gtm', key]);
  }
  const ga4: Record<string, Ga4AccessRole[]> = {};
  for (const [key, value] of Object.entries(requireObject(parsed, root.ga4 ?? {}, ['access', 'ga4']))) {
    const email = accessEmail(parsed, key, ga4, ['access', 'ga4']);
    const list = typeof value === 'string' ? [value] : value;
    if (!Array.isArray(list) || list.length === 0) {
      fail(parsed, ['access', 'ga4', key], [
        { label: 'Expected', value: `a role or a non-empty list of roles: ${GA4_ACCESS_ROLES.join(' | ')}` },
        { label: 'Received', value: Array.isArray(list) ? 'empty list' : describeType(value) },
      ]);
    }
    const roles = list.map((role, index) => requireEnum(parsed, role, GA4_ACCESS_ROLES, ['access', 'ga4', key, String(index)]));
    ga4[email] = [...new Set(roles)].sort();
  }
  return { gtm, ga4 };
}

function accessEmail(parsed: ParsedConfig, key: string, seen: Record<string, unknown>, path: string[]): string {
  if (!EMAIL_PATTERN.test(key)) {
    fail(parsed, [...path, key], [
      { label: 'Expected', value: 'an email address as the key' },
      { label: 'Received', value: key },
    ]);
  }
  const email = key.toLowerCase();
  if (email in seen) fail(parsed, [...path, key], [{ label: 'The same user twice', value: email }]);
  return email;
}

/**
 * Checks each entry on its own and against the others. Whether `to` is declared and `from` is gone
 * is checked in `plan` (`checkMovedTargets`), because events compile into resources this function
 * never sees.
 */
function validateMoved(parsed: ParsedConfig, raw: unknown): MoveDef[] {
  if (!Array.isArray(raw)) {
    fail(parsed, ['moved'], [
      { label: 'Expected', value: 'a list of { kind, from, to }' },
      { label: 'Received', value: describeType(raw) },
    ]);
  }
  const moves = raw.map((item, index): MoveDef => {
    const path = ['moved', String(index)];
    const def = requireObject(parsed, item, path);
    checkUnknownKeys(parsed, def, MOVE_KEYS, path);
    if (typeof def.kind === 'string' && IMMOVABLE_KINDS[def.kind]) {
      fail(parsed, [...path, 'kind'], [
        { label: 'Cannot be renamed', value: def.kind },
        { label: 'Why', value: IMMOVABLE_KINDS[def.kind] },
      ]);
    }
    const kind = requireEnum(parsed, def.kind, MOVABLE_KINDS, [...path, 'kind']);
    const from = requireString(parsed, def.from, [...path, 'from']);
    const to = requireString(parsed, def.to, [...path, 'to']);
    if (from === to) {
      fail(parsed, [...path, 'to'], [{ label: 'Same as from', value: to }]);
    }
    return { kind, from, to };
  });
  const seen = new Set<string>();
  for (const [index, move] of moves.entries()) {
    for (const [side, id] of [['from', move.from], ['to', move.to]] as const) {
      const key = `${move.kind}:${side}:${id}`;
      if (seen.has(key)) fail(parsed, ['moved', String(index), side], [{ label: `The same ${side} twice`, value: `${move.kind} ${id}` }]);
      seen.add(key);
    }
    if (moves.some((other) => other.kind === move.kind && other.to === move.from)) {
      fail(parsed, ['moved', String(index), 'from'], [
        { label: 'Chained rename', value: `${move.kind} ${move.from} is also the target of another entry` },
        { label: 'Fix', value: 'move straight from the oldest name to the newest one' },
      ]);
    }
  }
  return moves;
}

export interface ConfigSummary {
  events: number;
  dimensions: number;
  keyEvents: number;
}

export function summarizeConfig(config: AnalyticsConfig): ConfigSummary {
  const dimensionNames = new Set(Object.keys(config.ga4.dimensions));
  const keyEventNames = new Set(Object.keys(config.ga4.keyEvents));
  for (const [name, event] of Object.entries(config.events)) {
    for (const [paramName, param] of Object.entries(event.parameters)) {
      if (param.dimension) dimensionNames.add(paramName);
    }
    if (event.keyEvent) keyEventNames.add(name);
  }
  return {
    events: Object.keys(config.events).length,
    dimensions: dimensionNames.size,
    keyEvents: keyEventNames.size,
  };
}

function validateEvents(parsed: ParsedConfig, raw: unknown): Record<string, EventDef> {
  const container = requireObject(parsed, raw, ['events']);
  const events: Record<string, EventDef> = {};
  for (const [name, value] of Object.entries(container)) {
    const path = ['events', name];
    const def = requireObject(parsed, value, path);
    checkUnknownKeys(parsed, def, EVENT_KEYS, path);
    const description =
      def.description !== undefined
        ? requireString(parsed, def.description, [...path, 'description'])
        : undefined;
    const keyEvent =
      def.keyEvent !== undefined ? requireBoolean(parsed, def.keyEvent, [...path, 'keyEvent']) : undefined;
    const parameters = validateParameters(parsed, def.parameters ?? {}, [...path, 'parameters']);
    const consent = def.consent !== undefined ? validateConsent(parsed, def.consent, [...path, 'consent']) : undefined;
    events[name] = { description, keyEvent, parameters, consent };
  }
  return events;
}

function validateParameters(
  parsed: ParsedConfig,
  raw: unknown,
  path: string[],
): Record<string, EventParameterDef> {
  const container = requireObject(parsed, raw, path);
  const result: Record<string, EventParameterDef> = {};
  for (const [name, value] of Object.entries(container)) {
    const paramPath = [...path, name];
    const def = requireObject(parsed, value, paramPath);
    checkUnknownKeys(parsed, def, PARAMETER_KEYS, paramPath);
    const type = def.type;
    if (typeof type !== 'string' || !(PARAMETER_TYPES as readonly string[]).includes(type)) {
      fail(parsed, paramPath, [
        { label: 'Expected', value: `type: ${PARAMETER_TYPES.join(' | ')}` },
        { label: 'Received', value: `type: ${describeType(type)}` },
      ]);
    }
    const dimension =
      def.dimension !== undefined
        ? requireBoolean(parsed, def.dimension, [...paramPath, 'dimension'])
        : undefined;
    if (dimension && type === 'items') {
      fail(parsed, [...paramPath, 'dimension'], [
        { label: 'A type: items parameter cannot be a dimension', value: 'GA4 custom dimensions take a single scalar value' },
      ]);
    }
    const optional =
      def.optional !== undefined
        ? requireBoolean(parsed, def.optional, [...paramPath, 'optional'])
        : undefined;
    result[name] = { type: type as EventParameterDef['type'], dimension, optional };
  }
  return result;
}

function validateGtm(parsed: ParsedConfig, raw: unknown): AnalyticsConfig['gtm'] {
  const container = requireObject(parsed, raw, ['gtm']);
  checkUnknownKeys(parsed, container, GTM_TOP_LEVEL_KEYS, ['gtm']);
  return {
    variables: validateResourceMap(parsed, 'variable', container.variables ?? {}, ['gtm', 'variables']),
    triggers: validateResourceMap(parsed, 'trigger', container.triggers ?? {}, ['gtm', 'triggers']),
    tags: validateTagMap(parsed, container.tags ?? {}, ['gtm', 'tags']),
    folders: requireObject(parsed, container.folders ?? {}, ['gtm', 'folders']),
    builtInVariables: validateBuiltInVariables(parsed, container.builtInVariables ?? [], ['gtm', 'builtInVariables']),
    environments: validateGtmEnvironments(parsed, container.environments ?? {}, ['gtm', 'environments']),
    templates: validateGtmTemplates(parsed, container.templates ?? {}, ['gtm', 'templates']),
  };
}

const GALLERY_SHA = /^[0-9a-f]{40}$/;

/**
 * Community-gallery templates. `.tpl` files from disk are not supported. `version` is the full
 * commit sha, and the gallery only imports one listed in the repository's metadata.yaml.
 */
function validateGtmTemplates(parsed: ParsedConfig, raw: unknown, path: string[]): Record<string, GtmTemplateDef> {
  const map = requireObject(parsed, raw, path);
  const result: Record<string, GtmTemplateDef> = {};
  for (const [key, value] of Object.entries(map)) {
    const entryPath = [...path, key];
    const entry = requireObject(parsed, value, entryPath);
    checkUnknownKeys(parsed, entry, GTM_TEMPLATE_KEYS, entryPath);
    const gallery = requireObject(parsed, entry.gallery, [...entryPath, 'gallery']);
    checkUnknownKeys(parsed, gallery, GTM_TEMPLATE_GALLERY_KEYS, [...entryPath, 'gallery']);
    const owner = requireString(parsed, gallery.owner, [...entryPath, 'gallery', 'owner']);
    const repository = requireString(parsed, gallery.repository, [...entryPath, 'gallery', 'repository']);
    const version = requireString(parsed, gallery.version, [...entryPath, 'gallery', 'version']);
    if (!GALLERY_SHA.test(version)) {
      fail(parsed, [...entryPath, 'gallery', 'version'], [
        { label: 'Expected', value: 'a full 40-character lowercase commit sha from the repository' },
        { label: 'Received', value: version },
      ]);
    }
    if (entry.acknowledgePermissions !== true) {
      fail(parsed, [...entryPath, 'acknowledgePermissions'], [
        { label: 'Expected', value: 'acknowledgePermissions: true' },
        { label: 'Received', value: describeType(entry.acknowledgePermissions) },
        {
          label: 'Why',
          value: 'importing a gallery template grants it the permissions it declares (such as injecting scripts or reading cookies); review them and set this to true',
        },
      ]);
    }
    // Both would map to one cvt_ tag type, and reading a tag back could not tell which key it used.
    const twin = Object.entries(result).find(([, other]) => other.gallery.owner === owner && other.gallery.repository === repository);
    if (twin) {
      fail(parsed, [...entryPath, 'gallery'], [
        { label: 'Same gallery template as', value: `gtm.templates.${twin[0]}` },
        { label: 'Fix', value: 'declare each gallery repository once and use that key from every tag' },
      ]);
    }
    result[key] = { gallery: { owner, repository, version }, acknowledgePermissions: true };
  }
  return result;
}

export const GTM_ENVIRONMENT_KEYS = ['url', 'enableDebug', 'protected'];

/**
 * GTM's own environment objects, which are container-level rather than workspace-level. The config
 * key is the environment's GTM name, as it is for folders. `description` is not configurable: it is
 * where the ownership stamp lives for this kind, the way `notes` does for everything else.
 */
function validateGtmEnvironments(
  parsed: ParsedConfig,
  raw: unknown,
  path: string[],
): Record<string, GtmEnvironmentDef> {
  const map = requireObject(parsed, raw, path);
  const result: Record<string, GtmEnvironmentDef> = {};
  for (const [name, value] of Object.entries(map)) {
    const entry = requireObject(parsed, value, [...path, name]);
    checkUnknownKeys(parsed, entry, GTM_ENVIRONMENT_KEYS, [...path, name]);
    const url = entry.url !== undefined ? requireString(parsed, entry.url, [...path, name, 'url']) : undefined;
    if (entry.enableDebug !== undefined && typeof entry.enableDebug !== 'boolean') {
      fail(parsed, [...path, name, 'enableDebug'], [
        { label: 'Expected', value: 'a boolean' },
        { label: 'Received', value: describeType(entry.enableDebug) },
      ]);
    }
    // Always a boolean, never absent: GTM omits `enableDebug` from a response when it is false
    // (proto3 JSON), so the reverse mapper reads the absence as `false`. Leaving it undefined here
    // would make an environment that never declares the field diff against `false` forever.
    result[name] = {
      url,
      enableDebug: entry.enableDebug === true,
      protected: entry.protected === true ? true : undefined,
    };
  }
  return result;
}

function validateBuiltInVariables(parsed: ParsedConfig, raw: unknown, path: string[]): string[] {
  const names = requireStringArray(parsed, raw, path);
  for (const [index, name] of names.entries()) {
    if (!BUILT_IN_VARIABLE_NAMES.includes(name)) {
      const suggestion = closestMatch(name, BUILT_IN_VARIABLE_NAMES);
      const body = [{ label: 'Unknown built-in variable', value: name }];
      if (suggestion) body.push({ label: 'Did you mean', value: suggestion });
      fail(parsed, [...path, String(index)], body);
    }
  }
  // A repeated name would be enabled twice in one request and show as a phantom offline diff.
  return [...new Set(names)];
}

// `type` is checked against what the provider layer can actually build (`requireSupportedType`).
// Per-type property shapes are still unchecked: they belong to the provider layer, which doesn't
// define them yet.
function validateResourceMap(
  parsed: ParsedConfig,
  kind: 'variable' | 'trigger',
  raw: unknown,
  path: string[],
): Record<string, ResourceDef> {
  const container = requireObject(parsed, raw, path);
  const result: Record<string, ResourceDef> = {};
  for (const [name, value] of Object.entries(container)) {
    const itemPath = [...path, name];
    const def = requireObject(parsed, value, itemPath);
    const type = requireString(parsed, def.type, [...itemPath, 'type']);
    requireSupportedType(parsed, kind, type, [...itemPath, 'type']);
    const folder = def.folder !== undefined ? requireString(parsed, def.folder, [...itemPath, 'folder']) : undefined;
    const isProtected = def.protected !== undefined ? requireBoolean(parsed, def.protected, [...itemPath, 'protected']) : undefined;
    const filter =
      kind === 'trigger' && def.filter !== undefined ? validateTriggerFilter(parsed, def.filter, [...itemPath, 'filter']) : undefined;
    result[name] = {
      ...def,
      type,
      folder,
      ...(isProtected !== undefined ? { protected: isProtected } : {}),
      ...(filter !== undefined ? { filter } : {}),
    };
  }
  return result;
}

export const TRIGGER_FILTER_KEYS = ['variable', 'operator', 'value', 'negate', 'ignoreCase'];
export const TRIGGER_FILTER_OPERATOR_NAMES = Object.keys(TRIGGER_FILTER_OPERATORS);

/**
 * Normalizes as it checks — a number `value` becomes the string GTM stores, and `negate: false` /
 * `ignoreCase: false` are dropped since GTM leaves them absent — so the reverse mapping of what
 * `apply` wrote compares equal.
 */
function validateTriggerFilter(parsed: ParsedConfig, raw: unknown, path: string[]): TriggerFilterCondition[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    fail(parsed, path, [
      { label: 'Expected', value: 'a non-empty array of conditions' },
      { label: 'Received', value: Array.isArray(raw) ? 'empty array' : describeType(raw) },
    ]);
  }
  return raw.map((item, index) => {
    const conditionPath = [...path, String(index)];
    const def = requireObject(parsed, item, conditionPath);
    checkUnknownKeys(parsed, def, TRIGGER_FILTER_KEYS, conditionPath);
    const variable = requireString(parsed, def.variable, [...conditionPath, 'variable']);
    if (!/^\{\{[^{}]+\}\}$/.test(variable)) {
      fail(parsed, [...conditionPath, 'variable'], [
        { label: 'Expected', value: 'a variable reference in {{…}} form, e.g. "{{Click Element}}"' },
        { label: 'Received', value: variable },
      ]);
    }
    const operator = requireString(parsed, def.operator, [...conditionPath, 'operator']);
    if (!TRIGGER_FILTER_OPERATOR_NAMES.includes(operator)) {
      // The GTM API's own names (`cssSelector`, `matchRegex`) are too far from the readable ones for
      // an edit-distance match, so they are looked up directly.
      const suggestion =
        TRIGGER_FILTER_OPERATOR_NAMES.find((name) => TRIGGER_FILTER_OPERATORS[name] === operator) ??
        closestMatch(operator, TRIGGER_FILTER_OPERATOR_NAMES);
      const body = [{ label: 'Unknown operator', value: operator }];
      if (suggestion) body.push({ label: 'Did you mean', value: suggestion });
      if (operator === 'urlMatches') body.push({ label: 'Note', value: 'urlMatches is a GTM condition type gtm-as-code does not support yet' });
      fail(parsed, [...conditionPath, 'operator'], body);
    }
    // An empty string is a valid right-hand side ("Click URL equals" nothing), so it skips requireString.
    const value =
      typeof def.value === 'number' ? String(def.value) : def.value === '' ? '' : requireString(parsed, def.value, [...conditionPath, 'value']);
    const negate = def.negate !== undefined ? requireBoolean(parsed, def.negate, [...conditionPath, 'negate']) : false;
    const ignoreCase = def.ignoreCase !== undefined ? requireBoolean(parsed, def.ignoreCase, [...conditionPath, 'ignoreCase']) : false;
    if (ignoreCase && operator !== 'matchesRegex') {
      fail(parsed, [...conditionPath, 'ignoreCase'], [
        { label: 'Expected', value: 'ignoreCase only with operator matchesRegex' },
        { label: 'Received', value: `operator ${operator}` },
      ]);
    }
    return { variable, operator, value, ...(negate ? { negate } : {}), ...(ignoreCase ? { ignoreCase } : {}) };
  });
}

function validateTagMap(parsed: ParsedConfig, raw: unknown, path: string[]): Record<string, TagDef> {
  const container = requireObject(parsed, raw, path);
  const result: Record<string, TagDef> = {};
  for (const [name, value] of Object.entries(container)) {
    const itemPath = [...path, name];
    const def = requireObject(parsed, value, itemPath);
    const type = requireString(parsed, def.type, [...itemPath, 'type']);
    requireSupportedType(parsed, 'tag', type, [...itemPath, 'type']);
    const trigger =
      def.trigger !== undefined
        ? requireStringArray(parsed, def.trigger, [...itemPath, 'trigger'])
        : undefined;
    const exceptTrigger =
      def.exceptTrigger !== undefined
        ? requireStringArray(parsed, def.exceptTrigger, [...itemPath, 'exceptTrigger'])
        : undefined;
    const setupTags =
      def.setupTags !== undefined ? requireStringArray(parsed, def.setupTags, [...itemPath, 'setupTags']) : undefined;
    const teardownTags =
      def.teardownTags !== undefined
        ? requireStringArray(parsed, def.teardownTags, [...itemPath, 'teardownTags'])
        : undefined;
    const folder = def.folder !== undefined ? requireString(parsed, def.folder, [...itemPath, 'folder']) : undefined;
    const consent = def.consent !== undefined ? validateConsent(parsed, def.consent, [...itemPath, 'consent']) : undefined;
    const isProtected = def.protected !== undefined ? requireBoolean(parsed, def.protected, [...itemPath, 'protected']) : undefined;
    const templateFields = validateTemplateTagFields(parsed, def, type, itemPath);
    result[name] = {
      ...def,
      ...templateFields,
      ...normalizeTypeFields(parsed, def, type, itemPath),
      type,
      trigger,
      // Empty means none, as GTM reads it back; keeping [] would plan an update on every run.
      exceptTrigger: exceptTrigger?.length ? exceptTrigger : undefined,
      setupTags,
      teardownTags,
      folder,
      consent,
      ...(isProtected !== undefined ? { protected: isProtected } : {}),
    };
  }
  return result;
}

/**
 * A `type: template` tag needs `template` and a `parameter` list; any other type takes neither.
 * The parameter list is GTM's own, passed through: each template defines its fields, so only the
 * shape GTM needs is checked. Whether `template` names a declared key is checked with the other
 * cross-references.
 */
/**
 * Brings type-specific tag fields to the form GTM reads back, so an empty or disabled option does not
 * plan an update on every run: an empty `configParameters`, `urlPassthrough: false` and empty
 * `linkerDomains` mean the same as leaving them out.
 */
function normalizeTypeFields(parsed: ParsedConfig, def: Json, type: string, path: string[]): Record<string, unknown> {
  if (type === 'googleTag' && def.configParameters !== undefined) {
    const params = requireObject(parsed, def.configParameters, [...path, 'configParameters']);
    return { configParameters: Object.keys(params).length > 0 ? params : undefined };
  }
  if (type === 'conversionLinker') {
    const urlPassthrough =
      def.urlPassthrough !== undefined ? requireBoolean(parsed, def.urlPassthrough, [...path, 'urlPassthrough']) : undefined;
    const rawDomains = typeof def.linkerDomains === 'string' ? def.linkerDomains.split(',') : def.linkerDomains;
    const domains =
      rawDomains !== undefined
        ? requireStringArray(parsed, rawDomains, [...path, 'linkerDomains']).map((d) => d.trim()).filter((d) => d !== '')
        : [];
    return { urlPassthrough: urlPassthrough || undefined, linkerDomains: domains.length > 0 ? domains : undefined };
  }
  return {};
}

function validateTemplateTagFields(parsed: ParsedConfig, def: Json, type: string, path: string[]): Pick<TagDef, 'template' | 'parameter'> {
  if (type !== 'template') {
    for (const field of ['template', 'parameter'] as const) {
      if (def[field] !== undefined) {
        fail(parsed, [...path, field], [{ label: 'Only on a template tag', value: `\`${field}\` belongs to \`type: template\` tags` }]);
      }
    }
    return {};
  }
  const template = requireString(parsed, def.template, [...path, 'template']);
  if (!Array.isArray(def.parameter)) {
    fail(parsed, [...path, 'parameter'], [
      { label: 'Expected', value: "a list of GTM parameters, e.g. [{ type: template, key: command, value: default }]" },
      { label: 'Received', value: describeType(def.parameter) },
    ]);
  }
  return { template, parameter: canonicalParameters(validateGtmParameters(parsed, def.parameter, [...path, 'parameter'], true)) };
}

/** GTM Parameter objects: `type` always, `key` on a top-level or `map` entry, `value`/`list`/`map` as written. */
function validateGtmParameters(parsed: ParsedConfig, raw: unknown[], path: string[], keyed: boolean): GtmParam[] {
  return raw.map((item, index) => {
    const itemPath = [...path, String(index)];
    const param = requireObject(parsed, item, itemPath);
    checkUnknownKeys(parsed, param, GTM_PARAMETER_KEYS, itemPath);
    const type = requireString(parsed, param.type, [...itemPath, 'type']);
    if (keyed) requireString(parsed, param.key, [...itemPath, 'key']);
    else if (param.key !== undefined) requireString(parsed, param.key, [...itemPath, 'key']);
    if (param.value !== undefined && !['string', 'number', 'boolean'].includes(typeof param.value)) {
      fail(parsed, [...itemPath, 'value'], [
        { label: 'Expected', value: 'a string, number or boolean' },
        { label: 'Received', value: describeType(param.value) },
      ]);
    }
    for (const field of ['list', 'map'] as const) {
      if (param[field] !== undefined && !Array.isArray(param[field])) {
        fail(parsed, [...itemPath, field], [
          { label: 'Expected', value: 'a list of GTM parameters' },
          { label: 'Received', value: describeType(param[field]) },
        ]);
      }
    }
    return {
      ...(param as unknown as GtmParam),
      type,
      ...(Array.isArray(param.list) ? { list: validateGtmParameters(parsed, param.list, [...itemPath, 'list'], false) } : {}),
      ...(Array.isArray(param.map) ? { map: validateGtmParameters(parsed, param.map, [...itemPath, 'map'], true) } : {}),
    };
  });
}

export const GTM_PARAMETER_KEYS = ['type', 'key', 'value', 'list', 'map'];

function validateConsent(parsed: ParsedConfig, raw: unknown, path: string[]): ConsentDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, CONSENT_KEYS, path);
  const status = requireEnum(parsed, def.status, CONSENT_STATUSES, [...path, 'status']);
  if (status === 'needed') {
    const types = requireStringArray(parsed, def.types, [...path, 'types']);
    if (types.length === 0) {
      fail(parsed, [...path, 'types'], [
        { label: 'Expected', value: 'at least one consent type' },
        { label: 'Received', value: 'empty array' },
      ]);
    }
    return { status, types };
  }
  if (def.types !== undefined) {
    fail(parsed, [...path, 'types'], [
      { label: 'Expected', value: 'no `types` (only used when `status` is `needed`)' },
      { label: 'Received', value: 'an array' },
    ]);
  }
  return { status };
}

function validateGa4(parsed: ParsedConfig, raw: unknown): AnalyticsConfig['ga4'] {
  const container = requireObject(parsed, raw, ['ga4']);
  checkUnknownKeys(parsed, container, GA4_TOP_LEVEL_KEYS, ['ga4']);

  const streamWebsiteUrl =
    container.streamWebsiteUrl !== undefined
      ? requireString(parsed, container.streamWebsiteUrl, ['ga4', 'streamWebsiteUrl'])
      : undefined;
  const dataRetention =
    container.dataRetention !== undefined
      ? requireEnum(parsed, container.dataRetention, RETENTION_DURATIONS, ['ga4', 'dataRetention'])
      : undefined;
  const googleSignals =
    container.googleSignals !== undefined
      ? requireEnum(parsed, container.googleSignals, GOOGLE_SIGNALS_STATES, ['ga4', 'googleSignals'])
      : undefined;
  const attributionSettings =
    container.attributionSettings !== undefined
      ? validateAttributionSettings(parsed, container.attributionSettings, ['ga4', 'attributionSettings'])
      : undefined;
  const enhancedMeasurement =
    container.enhancedMeasurement !== undefined
      ? validateEnhancedMeasurement(parsed, container.enhancedMeasurement, ['ga4', 'enhancedMeasurement'])
      : undefined;
  if (enhancedMeasurement !== undefined && streamWebsiteUrl === undefined) {
    fail(parsed, ['ga4', 'enhancedMeasurement'], [
      { label: 'Expected', value: '`ga4.streamWebsiteUrl` set (enhanced measurement is a stream-scoped setting)' },
      { label: 'Received', value: 'no `ga4.streamWebsiteUrl`' },
    ]);
  }

  const eventCreateRules = validateEventCreateRules(parsed, container.eventCreateRules ?? {}, ['ga4', 'eventCreateRules']);
  const eventEditRules = validateEventEditRules(parsed, container.eventEditRules ?? {}, ['ga4', 'eventEditRules']);
  const measurementProtocolSecrets = requireObject(parsed, container.measurementProtocolSecrets ?? {}, ['ga4', 'measurementProtocolSecrets']);
  if (
    (Object.keys(eventCreateRules).length > 0 || Object.keys(eventEditRules).length > 0 || Object.keys(measurementProtocolSecrets).length > 0) &&
    streamWebsiteUrl === undefined
  ) {
    fail(parsed, ['ga4', 'streamWebsiteUrl'], [
      { label: 'Expected', value: '`ga4.streamWebsiteUrl` set (event create/edit rules and measurement protocol secrets are stream-scoped)' },
      { label: 'Received', value: 'no `ga4.streamWebsiteUrl`' },
    ]);
  }

  return {
    dimensions: validateDimensions(parsed, container.dimensions ?? {}, ['ga4', 'dimensions']),
    metrics: validateMetrics(parsed, container.metrics ?? {}, ['ga4', 'metrics']),
    keyEvents: requireObject(parsed, container.keyEvents ?? {}, ['ga4', 'keyEvents']),
    streamWebsiteUrl,
    dataRetention,
    googleSignals,
    attributionSettings,
    enhancedMeasurement,
    audiences: validateAudiences(parsed, container.audiences ?? {}, ['ga4', 'audiences']),
    eventCreateRules,
    eventEditRules,
    calculatedMetrics: validateCalculatedMetrics(parsed, container.calculatedMetrics ?? {}, ['ga4', 'calculatedMetrics']),
    channelGroups: validateChannelGroups(parsed, container.channelGroups ?? {}, ['ga4', 'channelGroups']),
    measurementProtocolSecrets,
  };
}

function validateCalculatedMetrics(parsed: ParsedConfig, raw: unknown, path: string[]): Record<string, CalculatedMetricDef> {
  const container = requireObject(parsed, raw, path);
  const result: Record<string, CalculatedMetricDef> = {};
  for (const [name, value] of Object.entries(container)) {
    result[name] = validateCalculatedMetric(parsed, value, [...path, name]);
  }
  return result;
}

function validateCalculatedMetric(parsed: ParsedConfig, raw: unknown, path: string[]): CalculatedMetricDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, CALCULATED_METRIC_KEYS, path);
  const displayName = requireString(parsed, def.displayName, [...path, 'displayName']);
  const metricUnit = requireEnum(parsed, def.metricUnit, METRIC_UNITS, [...path, 'metricUnit']);
  const formula = requireString(parsed, def.formula, [...path, 'formula']);
  const description = def.description !== undefined ? requireString(parsed, def.description, [...path, 'description']) : undefined;
  return { displayName, metricUnit, formula, ...(description !== undefined ? { description } : {}) };
}

function validateChannelGroups(parsed: ParsedConfig, raw: unknown, path: string[]): Record<string, ChannelGroupDef> {
  const container = requireObject(parsed, raw, path);
  const result: Record<string, ChannelGroupDef> = {};
  for (const [name, value] of Object.entries(container)) {
    result[name] = validateChannelGroup(parsed, value, [...path, name]);
  }
  return result;
}

function validateChannelGroup(parsed: ParsedConfig, raw: unknown, path: string[]): ChannelGroupDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, CHANNEL_GROUP_KEYS, path);
  const description = def.description !== undefined ? requireString(parsed, def.description, [...path, 'description']) : undefined;
  const primary = def.primary !== undefined ? requireBoolean(parsed, def.primary, [...path, 'primary']) : undefined;
  const isProtected = def.protected !== undefined ? requireBoolean(parsed, def.protected, [...path, 'protected']) : undefined;

  const rulesPath = [...path, 'groupingRule'];
  if (!Array.isArray(def.groupingRule) || def.groupingRule.length === 0 || def.groupingRule.length > 50) {
    fail(parsed, rulesPath, [
      { label: 'Expected', value: 'array of 1-50 grouping rules' },
      { label: 'Received', value: Array.isArray(def.groupingRule) ? `array of ${def.groupingRule.length}` : describeType(def.groupingRule) },
    ]);
  }
  const groupingRule = def.groupingRule.map((rule, index) => validateGroupingRule(parsed, rule, [...rulesPath, String(index)]));

  return {
    groupingRule,
    ...(description !== undefined ? { description } : {}),
    ...(primary !== undefined ? { primary } : {}),
    ...(isProtected !== undefined ? { protected: isProtected } : {}),
  };
}

function validateGroupingRule(parsed: ParsedConfig, raw: unknown, path: string[]): GroupingRuleDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, GROUPING_RULE_KEYS, path);
  return {
    displayName: requireString(parsed, def.displayName, [...path, 'displayName']),
    expression: canonicalizeChannelGroupFilterExpression(
      validateChannelGroupFilterExpression(parsed, def.expression, [...path, 'expression']),
    ),
  };
}

/** GA4 requires a grouping rule's top-level expression to be an `andGroup` of `orGroup`s, the same
 *  shape audiences require (confirmed live 2026-08-29) — normalized here for the same reason
 *  `canonicalizeAudienceFilterExpression` exists: `diff()` compares the config value directly. */
function canonicalizeChannelGroupFilterExpression(expr: ChannelGroupFilterExpressionDef): ChannelGroupFilterExpressionDef {
  if (expr.and) {
    return { and: expr.and.map((child) => (child.or !== undefined ? child : { or: [child] })) };
  }
  if (expr.or) {
    return { and: [expr] };
  }
  return { and: [{ or: [expr] }] };
}

function validateChannelGroupFilterExpression(parsed: ParsedConfig, raw: unknown, path: string[]): ChannelGroupFilterExpressionDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, CHANNEL_GROUP_FILTER_EXPRESSION_KEYS, path);

  const present = CHANNEL_GROUP_FILTER_EXPRESSION_KEYS.filter((key) => def[key] !== undefined);
  if (present.length !== 1) {
    fail(parsed, path, [
      { label: 'Expected', value: `exactly one of ${CHANNEL_GROUP_FILTER_EXPRESSION_KEYS.join(', ')}` },
      { label: 'Received', value: present.length === 0 ? 'none' : present.join(', ') },
    ]);
  }

  const result: ChannelGroupFilterExpressionDef = {};
  if (def.and !== undefined) {
    if (!Array.isArray(def.and)) fail(parsed, [...path, 'and'], [{ label: 'Expected', value: 'array' }, { label: 'Received', value: describeType(def.and) }]);
    result.and = def.and.map((item, i) => validateChannelGroupFilterExpression(parsed, item, [...path, 'and', String(i)]));
  }
  if (def.or !== undefined) {
    if (!Array.isArray(def.or)) fail(parsed, [...path, 'or'], [{ label: 'Expected', value: 'array' }, { label: 'Received', value: describeType(def.or) }]);
    result.or = def.or.map((item, i) => validateChannelGroupFilterExpression(parsed, item, [...path, 'or', String(i)]));
  }
  if (def.not !== undefined) {
    result.not = validateChannelGroupFilterExpression(parsed, def.not, [...path, 'not']);
  }
  if (def.filter !== undefined) {
    result.filter = validateChannelGroupFilter(parsed, def.filter, [...path, 'filter']);
  }
  return result;
}

function validateChannelGroupFilter(parsed: ParsedConfig, raw: unknown, path: string[]): ChannelGroupFilterDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, CHANNEL_GROUP_FILTER_KEYS, path);
  const fieldName = requireString(parsed, def.fieldName, [...path, 'fieldName']);

  const present = CHANNEL_GROUP_ONE_FILTER_KEYS.filter((key) => def[key] !== undefined);
  if (present.length !== 1) {
    fail(parsed, path, [
      { label: 'Expected', value: `exactly one of ${CHANNEL_GROUP_ONE_FILTER_KEYS.join(', ')}` },
      { label: 'Received', value: present.length === 0 ? 'none' : present.join(', ') },
    ]);
  }

  const result: ChannelGroupFilterDef = { fieldName };
  if (def.string !== undefined) {
    const s = requireObject(parsed, def.string, [...path, 'string']);
    checkUnknownKeys(parsed, s, CHANNEL_GROUP_STRING_FILTER_KEYS, [...path, 'string']);
    result.string = {
      matchType: requireEnum(parsed, s.matchType, CHANNEL_GROUP_STRING_MATCH_TYPES, [...path, 'string', 'matchType']),
      value: requireString(parsed, s.value, [...path, 'string', 'value']),
    };
  }
  if (def.inList !== undefined) {
    const l = requireObject(parsed, def.inList, [...path, 'inList']);
    checkUnknownKeys(parsed, l, CHANNEL_GROUP_IN_LIST_KEYS, [...path, 'inList']);
    result.inList = { values: requireStringArray(parsed, l.values, [...path, 'inList', 'values']) };
  }
  return result;
}

function validateEventCreateRules(parsed: ParsedConfig, raw: unknown, path: string[]): Record<string, EventCreateRuleDef> {
  const container = requireObject(parsed, raw, path);
  const result: Record<string, EventCreateRuleDef> = {};
  for (const [name, value] of Object.entries(container)) {
    result[name] = validateEventCreateRule(parsed, value, [...path, name]);
  }
  return result;
}

function validateEventCreateRule(parsed: ParsedConfig, raw: unknown, path: string[]): EventCreateRuleDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, EVENT_CREATE_RULE_KEYS, path);
  const eventConditions = validateMatchingConditions(parsed, def.eventConditions, [...path, 'eventConditions']);
  const sourceCopyParameters =
    def.sourceCopyParameters !== undefined ? requireBoolean(parsed, def.sourceCopyParameters, [...path, 'sourceCopyParameters']) : undefined;
  const parameterMutations =
    def.parameterMutations !== undefined
      ? validateParameterMutations(parsed, def.parameterMutations, [...path, 'parameterMutations'])
      : undefined;
  return {
    eventConditions,
    ...(sourceCopyParameters !== undefined ? { sourceCopyParameters } : {}),
    ...(parameterMutations !== undefined ? { parameterMutations } : {}),
  };
}

function validateEventEditRules(parsed: ParsedConfig, raw: unknown, path: string[]): Record<string, EventEditRuleDef> {
  const container = requireObject(parsed, raw, path);
  const result: Record<string, EventEditRuleDef> = {};
  for (const [name, value] of Object.entries(container)) {
    result[name] = validateEventEditRule(parsed, value, [...path, name]);
  }
  return result;
}

function validateEventEditRule(parsed: ParsedConfig, raw: unknown, path: string[]): EventEditRuleDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, EVENT_EDIT_RULE_KEYS, path);
  const eventConditions = validateMatchingConditions(parsed, def.eventConditions, [...path, 'eventConditions']);
  const parameterMutations = validateParameterMutations(parsed, def.parameterMutations, [...path, 'parameterMutations'], { requireNonEmpty: true });
  return { eventConditions, parameterMutations };
}

/** GA4 caps `eventConditions` at 1-10 entries. */
function validateMatchingConditions(parsed: ParsedConfig, raw: unknown, path: string[]): MatchingConditionDef[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 10) {
    fail(parsed, path, [
      { label: 'Expected', value: 'array of 1-10 conditions' },
      { label: 'Received', value: Array.isArray(raw) ? `array of ${raw.length}` : describeType(raw) },
    ]);
  }
  return raw.map((item, index) => validateMatchingCondition(parsed, item, [...path, String(index)]));
}

function validateMatchingCondition(parsed: ParsedConfig, raw: unknown, path: string[]): MatchingConditionDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, MATCHING_CONDITION_KEYS, path);
  const field = requireString(parsed, def.field, [...path, 'field']);
  const comparisonType = requireEnum(parsed, def.comparisonType, COMPARISON_TYPES, [...path, 'comparisonType']);
  const value = requireString(parsed, def.value, [...path, 'value']);
  const negated = def.negated !== undefined ? requireBoolean(parsed, def.negated, [...path, 'negated']) : undefined;
  return { field, comparisonType, value, ...(negated !== undefined ? { negated } : {}) };
}

/** GA4 caps `parameterMutations` at 20 entries; `eventEditRules` additionally requires at least one. */
function validateParameterMutations(
  parsed: ParsedConfig,
  raw: unknown,
  path: string[],
  opts: { requireNonEmpty?: boolean } = {},
): ParameterMutationDef[] {
  if (!Array.isArray(raw) || raw.length > 20 || (opts.requireNonEmpty && raw.length === 0)) {
    fail(parsed, path, [
      { label: 'Expected', value: opts.requireNonEmpty ? 'array of 1-20 mutations' : 'array of at most 20 mutations' },
      { label: 'Received', value: Array.isArray(raw) ? `array of ${raw.length}` : describeType(raw) },
    ]);
  }
  return raw.map((item, index) => validateParameterMutation(parsed, item, [...path, String(index)]));
}

function validateParameterMutation(parsed: ParsedConfig, raw: unknown, path: string[]): ParameterMutationDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, PARAMETER_MUTATION_KEYS, path);
  return {
    parameter: requireString(parsed, def.parameter, [...path, 'parameter']),
    parameterValue: requireString(parsed, def.parameterValue, [...path, 'parameterValue']),
  };
}

function validateAudiences(parsed: ParsedConfig, raw: unknown, path: string[]): Record<string, AudienceDef> {
  const container = requireObject(parsed, raw, path);
  const result: Record<string, AudienceDef> = {};
  for (const [name, value] of Object.entries(container)) {
    result[name] = validateAudience(parsed, value, [...path, name]);
  }
  return result;
}

function validateAudience(parsed: ParsedConfig, raw: unknown, path: string[]): AudienceDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, AUDIENCE_KEYS, path);

  const description = requireString(parsed, def.description, [...path, 'description']);
  const membershipDurationDays = requireNumber(parsed, def.membershipDurationDays, [...path, 'membershipDurationDays']);
  const eventTrigger =
    def.eventTrigger !== undefined ? validateAudienceEventTrigger(parsed, def.eventTrigger, [...path, 'eventTrigger']) : undefined;
  const exclusionDurationMode =
    def.exclusionDurationMode !== undefined
      ? requireEnum(parsed, def.exclusionDurationMode, AUDIENCE_EXCLUSION_DURATION_MODES, [...path, 'exclusionDurationMode'])
      : undefined;

  const clausesPath = [...path, 'filterClauses'];
  if (!Array.isArray(def.filterClauses) || def.filterClauses.length === 0) {
    fail(parsed, clausesPath, [
      { label: 'Expected', value: 'non-empty array' },
      { label: 'Received', value: describeType(def.filterClauses) },
    ]);
  }
  const filterClauses = (def.filterClauses as unknown[]).map((clause, index) =>
    validateAudienceFilterClause(parsed, clause, [...clausesPath, String(index)]),
  );

  const isProtected = def.protected !== undefined ? requireBoolean(parsed, def.protected, [...path, 'protected']) : undefined;

  return {
    description,
    membershipDurationDays,
    filterClauses,
    ...(eventTrigger !== undefined ? { eventTrigger } : {}),
    ...(exclusionDurationMode !== undefined ? { exclusionDurationMode } : {}),
    ...(isProtected !== undefined ? { protected: isProtected } : {}),
  };
}

function validateAudienceEventTrigger(parsed: ParsedConfig, raw: unknown, path: string[]): AudienceEventTriggerDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, AUDIENCE_EVENT_TRIGGER_KEYS, path);
  return {
    eventName: requireString(parsed, def.eventName, [...path, 'eventName']),
    logCondition: requireEnum(parsed, def.logCondition, AUDIENCE_LOG_CONDITIONS, [...path, 'logCondition']),
  };
}

function validateAudienceFilterClause(parsed: ParsedConfig, raw: unknown, path: string[]): AudienceFilterClauseDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, AUDIENCE_FILTER_CLAUSE_KEYS, path);
  return {
    clauseType: requireEnum(parsed, def.clauseType, AUDIENCE_CLAUSE_TYPES, [...path, 'clauseType']),
    scope: requireEnum(parsed, def.scope, AUDIENCE_FILTER_SCOPES, [...path, 'scope']),
    filter: canonicalizeAudienceFilterExpression(validateAudienceFilterExpression(parsed, def.filter, [...path, 'filter'])),
  };
}

/**
 * GA4 itself requires every clause's top-level filter expression to be an `andGroup` whose direct
 * children are each an `orGroup` (confirmed live 2026-08-29: GA4 rejects both a bare leaf at the top
 * and a non-`orGroup` child of an `andGroup`). Writing that by hand for the common single-condition
 * case would be pure boilerplate, so config accepts any shape and this normalizes it to the one GA4
 * accepts. Applied once, at validation time, so both the config's own stored value (compared
 * directly in `plan`'s diff) and GA4's response (which is always already in this canonical shape)
 * end up structurally identical.
 */
function canonicalizeAudienceFilterExpression(expr: AudienceFilterExpressionDef): AudienceFilterExpressionDef {
  if (expr.and) {
    return { and: expr.and.map((child) => (child.or !== undefined ? child : { or: [child] })) };
  }
  if (expr.or) {
    return { and: [expr] };
  }
  return { and: [{ or: [expr] }] };
}

/** Recursive, and picky: GA4 itself rejects a filter expression with more than one branch set. */
function validateAudienceFilterExpression(parsed: ParsedConfig, raw: unknown, path: string[]): AudienceFilterExpressionDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, AUDIENCE_FILTER_EXPRESSION_KEYS, path);

  const present = AUDIENCE_FILTER_EXPRESSION_KEYS.filter((key) => def[key] !== undefined);
  if (present.length !== 1) {
    fail(parsed, path, [
      { label: 'Expected', value: `exactly one of ${AUDIENCE_FILTER_EXPRESSION_KEYS.join(', ')}` },
      { label: 'Received', value: present.length === 0 ? 'none' : present.join(', ') },
    ]);
  }

  const result: AudienceFilterExpressionDef = {};
  if (def.and !== undefined) {
    if (!Array.isArray(def.and)) fail(parsed, [...path, 'and'], [{ label: 'Expected', value: 'array' }, { label: 'Received', value: describeType(def.and) }]);
    result.and = def.and.map((item, i) => validateAudienceFilterExpression(parsed, item, [...path, 'and', String(i)]));
  }
  if (def.or !== undefined) {
    if (!Array.isArray(def.or)) fail(parsed, [...path, 'or'], [{ label: 'Expected', value: 'array' }, { label: 'Received', value: describeType(def.or) }]);
    result.or = def.or.map((item, i) => validateAudienceFilterExpression(parsed, item, [...path, 'or', String(i)]));
  }
  if (def.not !== undefined) {
    result.not = validateAudienceFilterExpression(parsed, def.not, [...path, 'not']);
  }
  if (def.dimensionOrMetric !== undefined) {
    result.dimensionOrMetric = validateAudienceDimensionOrMetricFilter(parsed, def.dimensionOrMetric, [...path, 'dimensionOrMetric']);
  }
  if (def.event !== undefined) {
    result.event = validateAudienceEventFilter(parsed, def.event, [...path, 'event']);
  }
  return result;
}

function validateAudienceDimensionOrMetricFilter(
  parsed: ParsedConfig,
  raw: unknown,
  path: string[],
): AudienceDimensionOrMetricFilterDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, AUDIENCE_DIMENSION_OR_METRIC_FILTER_KEYS, path);

  const fieldName = requireString(parsed, def.fieldName, [...path, 'fieldName']);
  const atAnyPointInTime =
    def.atAnyPointInTime !== undefined ? requireBoolean(parsed, def.atAnyPointInTime, [...path, 'atAnyPointInTime']) : undefined;
  const inAnyNDayPeriod =
    def.inAnyNDayPeriod !== undefined ? requireNumber(parsed, def.inAnyNDayPeriod, [...path, 'inAnyNDayPeriod']) : undefined;

  const present = AUDIENCE_ONE_FILTER_KEYS.filter((key) => def[key] !== undefined);
  if (present.length !== 1) {
    fail(parsed, path, [
      { label: 'Expected', value: `exactly one of ${AUDIENCE_ONE_FILTER_KEYS.join(', ')}` },
      { label: 'Received', value: present.length === 0 ? 'none' : present.join(', ') },
    ]);
  }

  const result: AudienceDimensionOrMetricFilterDef = {
    fieldName,
    ...(atAnyPointInTime !== undefined ? { atAnyPointInTime } : {}),
    ...(inAnyNDayPeriod !== undefined ? { inAnyNDayPeriod } : {}),
  };
  if (def.string !== undefined) {
    const s = requireObject(parsed, def.string, [...path, 'string']);
    checkUnknownKeys(parsed, s, AUDIENCE_STRING_FILTER_KEYS, [...path, 'string']);
    const caseSensitive = s.caseSensitive !== undefined ? requireBoolean(parsed, s.caseSensitive, [...path, 'string', 'caseSensitive']) : undefined;
    result.string = {
      matchType: requireEnum(parsed, s.matchType, AUDIENCE_STRING_MATCH_TYPES, [...path, 'string', 'matchType']),
      value: requireString(parsed, s.value, [...path, 'string', 'value']),
      ...(caseSensitive !== undefined ? { caseSensitive } : {}),
    };
  }
  if (def.inList !== undefined) {
    const l = requireObject(parsed, def.inList, [...path, 'inList']);
    checkUnknownKeys(parsed, l, AUDIENCE_IN_LIST_FILTER_KEYS, [...path, 'inList']);
    const caseSensitive = l.caseSensitive !== undefined ? requireBoolean(parsed, l.caseSensitive, [...path, 'inList', 'caseSensitive']) : undefined;
    result.inList = {
      values: requireStringArray(parsed, l.values, [...path, 'inList', 'values']),
      ...(caseSensitive !== undefined ? { caseSensitive } : {}),
    };
  }
  if (def.numeric !== undefined) {
    const n = requireObject(parsed, def.numeric, [...path, 'numeric']);
    checkUnknownKeys(parsed, n, AUDIENCE_NUMERIC_FILTER_KEYS, [...path, 'numeric']);
    result.numeric = {
      operation: requireEnum(parsed, n.operation, AUDIENCE_NUMERIC_OPERATIONS, [...path, 'numeric', 'operation']),
      value: requireNumber(parsed, n.value, [...path, 'numeric', 'value']),
    };
  }
  if (def.between !== undefined) {
    const b = requireObject(parsed, def.between, [...path, 'between']);
    checkUnknownKeys(parsed, b, AUDIENCE_BETWEEN_FILTER_KEYS, [...path, 'between']);
    result.between = {
      from: requireNumber(parsed, b.from, [...path, 'between', 'from']),
      to: requireNumber(parsed, b.to, [...path, 'between', 'to']),
    };
  }
  return result;
}

function validateAudienceEventFilter(parsed: ParsedConfig, raw: unknown, path: string[]): AudienceEventFilterDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, AUDIENCE_EVENT_FILTER_KEYS, path);
  const eventName = requireString(parsed, def.eventName, [...path, 'eventName']);
  const parameterFilter =
    def.parameterFilter !== undefined
      ? validateAudienceFilterExpression(parsed, def.parameterFilter, [...path, 'parameterFilter'])
      : undefined;
  return { eventName, ...(parameterFilter !== undefined ? { parameterFilter } : {}) };
}

function validateAttributionSettings(parsed: ParsedConfig, raw: unknown, path: string[]): AttributionSettingsDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, ATTRIBUTION_SETTINGS_KEYS, path);
  const result: AttributionSettingsDef = {};
  for (const key of ATTRIBUTION_SETTINGS_KEYS) {
    if (def[key] !== undefined) (result as Record<string, string>)[key] = requireString(parsed, def[key], [...path, key]);
  }
  return result;
}

function validateEnhancedMeasurement(parsed: ParsedConfig, raw: unknown, path: string[]): EnhancedMeasurementDef {
  const def = requireObject(parsed, raw, path);
  checkUnknownKeys(parsed, def, ENHANCED_MEASUREMENT_KEYS, path);
  const result: EnhancedMeasurementDef = {};
  for (const key of ENHANCED_MEASUREMENT_KEYS) {
    if (def[key] !== undefined) (result as Record<string, boolean>)[key] = requireBoolean(parsed, def[key], [...path, key]);
  }
  return result;
}

function validateDimensions(
  parsed: ParsedConfig,
  raw: unknown,
  path: string[],
): Record<string, DimensionDef> {
  const container = requireObject(parsed, raw, path);
  const result: Record<string, DimensionDef> = {};
  for (const [name, value] of Object.entries(container)) {
    const itemPath = [...path, name];
    const def = requireObject(parsed, value, itemPath);
    checkUnknownKeys(parsed, def, DIMENSION_KEYS, itemPath);
    const scope = requireEnum(parsed, def.scope, SCOPES, [...itemPath, 'scope']);
    const parameter = requireString(parsed, def.parameter, [...itemPath, 'parameter']);
    const isProtected = def.protected !== undefined ? requireBoolean(parsed, def.protected, [...itemPath, 'protected']) : undefined;
    result[name] = { scope, parameter, ...(isProtected !== undefined ? { protected: isProtected } : {}) };
  }
  return result;
}

function validateMetrics(
  parsed: ParsedConfig,
  raw: unknown,
  path: string[],
): Record<string, MetricDef> {
  const container = requireObject(parsed, raw, path);
  const result: Record<string, MetricDef> = {};
  for (const [name, value] of Object.entries(container)) {
    const itemPath = [...path, name];
    const def = requireObject(parsed, value, itemPath);
    checkUnknownKeys(parsed, def, METRIC_KEYS, itemPath);
    const scope = requireEnum(parsed, def.scope, SCOPES, [...itemPath, 'scope']);
    const parameter = requireString(parsed, def.parameter, [...itemPath, 'parameter']);
    // GA4 always reports a unit and reports it upper-case; `fromGa4Payload` lower-cases it. Normalized
    // the same way here, defaulting to GA4's own default, or a metric that leaves the unit out, or
    // writes it as `STANDARD`, plans an update on every run (sandbox idempotency check, 2026-12-22).
    const measurementUnit = (
      def.measurementUnit !== undefined
        ? requireString(parsed, def.measurementUnit, [...itemPath, 'measurementUnit'])
        : 'standard'
    ).toLowerCase();
    const isProtected = def.protected !== undefined ? requireBoolean(parsed, def.protected, [...itemPath, 'protected']) : undefined;
    result[name] = { scope, parameter, measurementUnit, ...(isProtected !== undefined ? { protected: isProtected } : {}) };
  }
  return result;
}

// `setupTags`/`teardownTags` can cycle (tag A sets up B, B sets up A); that is caught by
// `buildDependencyGraph`'s topological sort (`CircularDependencyError`), not here.
// Tag types that load a Google measurement/advertising script, so they need an explicit consent
// call before firing. Other tag types (customHtml, customImage, ...) are too generic to guess at.
export const TAG_TYPES_THAT_NEED_CONSENT = ['ga4Event', 'googleTag'] as const;

function checkConsentLint(parsed: ParsedConfig, gtm: AnalyticsConfig['gtm']): void {
  for (const [name, tag] of Object.entries(gtm.tags)) {
    if (!(TAG_TYPES_THAT_NEED_CONSENT as readonly string[]).includes(tag.type)) continue;
    if (tag.consent === undefined) {
      fail(parsed, ['gtm', 'tags', name], [
        { label: 'Missing consent', value: `a "${tag.type}" tag needs a \`consent\` block` },
        { label: 'Fix', value: 'declare `consent: {status: needed, types: [...]}`, or `consent: {status: notNeeded}` to waive it explicitly' },
      ]);
    }
  }
}

// Substrings of GA4 event/user parameter names that suggest personal data. GA4 forbids sending
// PII in event parameters and responds by deleting the offending data, not just warning about it.
const PII_NAME_PATTERNS = [
  'email',
  'phone',
  'address',
  'street',
  'zip',
  'postal',
  'ssn',
  'social_security',
  'passport',
  'credit_card',
  'card_number',
  'cvv',
  'password',
  'first_name',
  'last_name',
  'full_name',
  'birth',
  'national_id',
  'tax_id',
  'ip_address',
];

function checkPiiLint(parsed: ParsedConfig, events: Record<string, EventDef>): void {
  for (const [eventName, event] of Object.entries(events)) {
    for (const paramName of Object.keys(event.parameters)) {
      const normalized = paramName.toLowerCase();
      const match = PII_NAME_PATTERNS.find((pattern) => normalized.includes(pattern));
      if (match) {
        fail(parsed, ['events', eventName, 'parameters', paramName], [
          { label: 'Parameter name suggests personal data', value: paramName },
          { label: 'Matched pattern', value: match },
          { label: 'Fix', value: 'rename it, or drop it: GA4 deletes event data that carries PII rather than just rejecting it' },
        ]);
      }
    }
  }
}

// GA4 naming/limit rules, verified against support.google.com/analytics/answer/13316687
// (2026-08-28): names start with a letter and contain only letters, digits, underscores;
// event and parameter names cap at 40 characters; an event carries at most 25 parameters;
// a property carries at most 50 event-scoped custom dimensions (checked in `compile.ts`,
// where event-derived and hand-written dimensions are merged).
export const GA4_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;
export const GA4_NAME_MAX_LENGTH = 40;
export const GA4_MAX_PARAMETERS_PER_EVENT = 25;

// Automatically-collected event names GA4 refuses to accept as custom event names.
const GA4_RESERVED_EVENT_NAMES = [
  'ad_impression',
  'app_remove',
  'app_store_refund',
  'app_store_subscription_cancel',
  'app_store_subscription_renew',
  'click',
  'error',
  'file_download',
  'first_open',
  'first_visit',
  'form_start',
  'form_submit',
  'in_app_purchase',
  'page_view',
  'scroll',
  'session_start',
  'user_engagement',
  'view_complete',
  'video_progress',
  'video_start',
  'view_search_results',
  'ad_activeview',
  'ad_click',
  'ad_exposure',
  'app_exception',
  'app_install',
  'app_update',
  'firebase_campaign',
  'os_update',
];
const GA4_RESERVED_EVENT_PREFIXES = ['dynamic_link_', 'notification_'];

// GA4 parameter names cannot start with these, and these exact names are reserved for GA4 itself.
const GA4_RESERVED_PARAMETER_PREFIXES = ['_', 'firebase_', 'ga_', 'google_', 'gtag.'];
const GA4_RESERVED_PARAMETER_NAMES = ['cid', 'customer_id', 'dclid', 'gclid', 'query_id', 'session_id', 'uid', 'user_id'];
// `currency` is reserved only for custom dimension/metric creation (support.google.com/analytics/answer/13316687);
// GA4's own recommended ecommerce events require it as a standard parameter, so it's only blocked with `dimension: true`.
const GA4_DIMENSION_RESERVED_PARAMETER_NAMES = [...GA4_RESERVED_PARAMETER_NAMES, 'currency'];

function checkGa4NamingLint(parsed: ParsedConfig, events: Record<string, EventDef>): void {
  for (const [eventName, event] of Object.entries(events)) {
    const eventPath = ['events', eventName];
    if (!GA4_NAME_PATTERN.test(eventName)) {
      fail(parsed, eventPath, [
        { label: 'Invalid GA4 event name', value: eventName },
        { label: 'Fix', value: 'start with a letter, use only letters, digits and underscores' },
      ]);
    }
    if (eventName.length > GA4_NAME_MAX_LENGTH) {
      fail(parsed, eventPath, [
        { label: 'GA4 event name too long', value: `${eventName} (${eventName.length} chars)` },
        { label: 'Limit', value: `${GA4_NAME_MAX_LENGTH} characters` },
      ]);
    }
    if (
      GA4_RESERVED_EVENT_NAMES.includes(eventName) ||
      GA4_RESERVED_EVENT_PREFIXES.some((prefix) => eventName.startsWith(prefix))
    ) {
      fail(parsed, eventPath, [
        { label: 'Reserved GA4 event name', value: eventName },
        { label: 'Fix', value: 'this name is automatically collected by GA4; pick a different name for a custom event' },
      ]);
    }

    const parameterNames = Object.keys(event.parameters);
    if (parameterNames.length > GA4_MAX_PARAMETERS_PER_EVENT) {
      fail(parsed, [...eventPath, 'parameters'], [
        { label: 'Too many parameters', value: `${parameterNames.length} declared` },
        { label: 'Limit', value: `${GA4_MAX_PARAMETERS_PER_EVENT} parameters per event` },
      ]);
    }

    for (const paramName of parameterNames) {
      const paramPath = [...eventPath, 'parameters', paramName];
      if (!GA4_NAME_PATTERN.test(paramName)) {
        fail(parsed, paramPath, [
          { label: 'Invalid GA4 parameter name', value: paramName },
          { label: 'Fix', value: 'start with a letter, use only letters, digits and underscores' },
        ]);
      }
      if (paramName.length > GA4_NAME_MAX_LENGTH) {
        fail(parsed, paramPath, [
          { label: 'GA4 parameter name too long', value: `${paramName} (${paramName.length} chars)` },
          { label: 'Limit', value: `${GA4_NAME_MAX_LENGTH} characters` },
        ]);
      }
      const reservedNames = event.parameters[paramName]?.dimension
        ? GA4_DIMENSION_RESERVED_PARAMETER_NAMES
        : GA4_RESERVED_PARAMETER_NAMES;
      if (
        reservedNames.includes(paramName) ||
        GA4_RESERVED_PARAMETER_PREFIXES.some((prefix) => paramName.startsWith(prefix))
      ) {
        fail(parsed, paramPath, [
          { label: 'Reserved GA4 parameter name', value: paramName },
          { label: 'Fix', value: 'GA4 reserves this name (or prefix) for its own use; pick a different parameter name' },
        ]);
      }
    }
  }
}

function checkCrossReferences(
  parsed: ParsedConfig,
  gtm: AnalyticsConfig['gtm'],
  ga4: AnalyticsConfig['ga4'],
): void {
  const seen = new Map<string, string>();
  const record = (id: string, where: string, path: string[]) => {
    const existing = seen.get(id);
    if (existing) {
      fail(parsed, path, [
        { label: 'Duplicate resource id', value: id },
        { label: 'Also defined at', value: existing },
      ]);
    }
    seen.set(id, where);
  };

  for (const name of Object.keys(gtm.variables)) record(name, `gtm.variables.${name}`, ['gtm', 'variables', name]);
  for (const name of Object.keys(gtm.triggers)) record(name, `gtm.triggers.${name}`, ['gtm', 'triggers', name]);
  for (const name of Object.keys(gtm.tags)) record(name, `gtm.tags.${name}`, ['gtm', 'tags', name]);
  for (const name of Object.keys(gtm.folders)) record(name, `gtm.folders.${name}`, ['gtm', 'folders', name]);
  for (const name of Object.keys(ga4.dimensions)) record(name, `ga4.dimensions.${name}`, ['ga4', 'dimensions', name]);
  for (const name of Object.keys(ga4.metrics)) record(name, `ga4.metrics.${name}`, ['ga4', 'metrics', name]);

  for (const [name, tag] of Object.entries(gtm.tags)) {
    for (const field of ['trigger', 'exceptTrigger'] as const) {
      for (const triggerName of tag[field] ?? []) {
        if (!gtm.triggers[triggerName] && !BUILT_IN_TRIGGERS[triggerName]) {
          const suggestion = closestMatch(triggerName, [...Object.keys(gtm.triggers), ...BUILT_IN_TRIGGER_NAMES]);
          const body = [{ label: 'Unknown trigger', value: triggerName }];
          if (suggestion) body.push({ label: 'Did you mean', value: suggestion });
          fail(parsed, ['gtm', 'tags', name, field], body);
        }
      }
    }
  }

  for (const [name, tag] of Object.entries(gtm.tags)) {
    if (tag.template === undefined || tag.template in gtm.templates) continue;
    const suggestion = closestMatch(tag.template, Object.keys(gtm.templates));
    const body = [{ label: 'Unknown template', value: tag.template }];
    if (suggestion) body.push({ label: 'Did you mean', value: suggestion });
    else body.push({ label: 'Fix', value: 'declare it under gtm.templates' });
    fail(parsed, ['gtm', 'tags', name, 'template'], body);
  }

  for (const [name, tag] of Object.entries(gtm.tags)) {
    for (const field of ['setupTags', 'teardownTags'] as const) {
      for (const tagName of tag[field] ?? []) {
        if (tagName === name) {
          fail(parsed, ['gtm', 'tags', name, field], [{ label: 'A tag cannot reference itself', value: tagName }]);
        }
        if (!gtm.tags[tagName]) {
          const suggestion = closestMatch(tagName, Object.keys(gtm.tags));
          const body = [{ label: 'Unknown tag', value: tagName }];
          if (suggestion) body.push({ label: 'Did you mean', value: suggestion });
          fail(parsed, ['gtm', 'tags', name, field], body);
        }
      }
    }
  }

  for (const [section, defs] of [
    ['variables', gtm.variables],
    ['triggers', gtm.triggers],
    ['tags', gtm.tags],
  ] as const) {
    for (const [name, def] of Object.entries(defs)) {
      if (def.folder === undefined) continue;
      if (!(def.folder in gtm.folders)) {
        const suggestion = closestMatch(def.folder, Object.keys(gtm.folders));
        const body = [{ label: 'Unknown folder', value: def.folder }];
        if (suggestion) body.push({ label: 'Did you mean', value: suggestion });
        fail(parsed, ['gtm', section, name, 'folder'], body);
      }
    }
  }
}

function fail(parsed: ParsedConfig, path: string[], body: { label: string; value: string }[]): never {
  throw new ConfigError(locateFile(parsed, path), locateLine(parsed, path), path.join('.'), body);
}

function isPlainObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describeType(value: unknown): string {
  if (value === undefined) return 'undefined (missing)';
  if (value === null) return 'null';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object') return 'object';
  return String(value);
}

function requireObject(parsed: ParsedConfig, value: unknown, path: string[]): Json {
  if (!isPlainObject(value)) {
    fail(parsed, path, [
      { label: 'Expected', value: 'object' },
      { label: 'Received', value: describeType(value) },
    ]);
  }
  return value;
}

function requireString(parsed: ParsedConfig, value: unknown, path: string[]): string {
  if (typeof value !== 'string' || value.length === 0) {
    fail(parsed, path, [
      { label: 'Expected', value: 'non-empty string' },
      { label: 'Received', value: describeType(value) },
    ]);
  }
  return value;
}

/**
 * Account, container and property ids are spliced into Google API URL paths. Anything but digits
 * (`../`, `?`, `#`) would let the config redirect a request to a different endpoint than the one
 * the command means to call, so they are held to the numeric form Google issues.
 */
function requireNumericId(parsed: ParsedConfig, value: unknown, path: string[]): string {
  const id = requireString(parsed, value, path);
  if (!/^\d+$/.test(id)) {
    fail(parsed, path, [
      { label: 'Expected', value: 'a numeric id, e.g. "123456789"' },
      { label: 'Received', value: id },
    ]);
  }
  return id;
}

function requireBoolean(parsed: ParsedConfig, value: unknown, path: string[]): boolean {
  if (typeof value !== 'boolean') {
    fail(parsed, path, [
      { label: 'Expected', value: 'boolean' },
      { label: 'Received', value: describeType(value) },
    ]);
  }
  return value;
}

function requireNumber(parsed: ParsedConfig, value: unknown, path: string[]): number {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    fail(parsed, path, [
      { label: 'Expected', value: 'number' },
      { label: 'Received', value: describeType(value) },
    ]);
  }
  return value;
}

function requireStringArray(parsed: ParsedConfig, value: unknown, path: string[]): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    fail(parsed, path, [
      { label: 'Expected', value: 'array of strings' },
      { label: 'Received', value: describeType(value) },
    ]);
  }
  return value as string[];
}

/**
 * Rejects a `type` the provider layer has no payload mapping for. Without this the only guard is
 * `toGtmPayload`'s throw, which fires during `apply` after earlier resources in the same run have
 * already been written to the workspace.
 */
function requireSupportedType(parsed: ParsedConfig, kind: 'variable' | 'trigger' | 'tag', type: string, path: string[]): void {
  const supported = SUPPORTED_GTM_TYPES[kind];
  if (supported.includes(type)) return;
  const suggestion = closestMatch(type, supported);
  const body = [{ label: `Unsupported ${kind} type`, value: type }];
  if (suggestion) body.push({ label: 'Did you mean', value: suggestion });
  fail(parsed, path, body);
}

function requireEnum<T extends string>(
  parsed: ParsedConfig,
  value: unknown,
  allowed: readonly T[],
  path: string[],
): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    fail(parsed, path, [
      { label: 'Expected', value: allowed.join(' | ') },
      { label: 'Received', value: describeType(value) },
    ]);
  }
  return value as T;
}

function checkUnknownKeys(parsed: ParsedConfig, obj: Json, allowed: readonly string[], path: string[]): void {
  for (const key of Object.keys(obj)) {
    if (allowed.includes(key)) continue;
    const suggestion = closestMatch(key, allowed);
    const body = [{ label: 'Unknown property', value: key }];
    if (suggestion) body.push({ label: 'Did you mean', value: suggestion });
    fail(parsed, path, body);
  }
}
