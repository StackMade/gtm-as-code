import type { AnalyticsConfig } from '../config/schema.js';
import { ConfigError } from '../config/errors.js';
import type { Resource } from './resource.js';
import { buildDependencyGraph } from './graph.js';

/**
 * Expands high-level `events.*` declarations into the GTM/GA4 resources they
 * imply. An explicit `gtm.*`/`ga4.*` primitive in the same section wins over
 * the derived one — that is the escape hatch. A collision across *different*
 * sections has no such reading and is rejected.
 */
export function compileEvents(
  config: AnalyticsConfig,
  file: string,
  overrides: { measurementId?: string } = {},
): AnalyticsConfig {
  const measurementId = overrides.measurementId ?? config.google.ga4.measurementId;
  const usedIds = new Map<string, string>();
  const record = (id: string, where: string): void => {
    usedIds.set(id, where);
  };
  const assertAvailable = (id: string, where: string): void => {
    const existing = usedIds.get(id);
    if (existing !== undefined && existing !== where) {
      throw new ConfigError(file, undefined, where, [
        { label: 'Event-derived resource id collides with explicit config', value: id },
        { label: 'Also defined at', value: existing },
      ]);
    }
  };

  for (const [id, where] of sectionEntries(config)) record(id, where);

  const variables = { ...config.gtm.variables };
  const triggers = { ...config.gtm.triggers };
  const tags = { ...config.gtm.tags };
  const dimensions = { ...config.ga4.dimensions };
  const keyEvents = { ...config.ga4.keyEvents };

  for (const [eventId, event] of Object.entries(config.events)) {
    const eventWhere = `events.${eventId}`;
    const tagParameters: Record<string, string> = {};

    for (const [paramName, param] of Object.entries(event.parameters)) {
      const paramWhere = `${eventWhere}.parameters.${paramName}`;
      tagParameters[paramName] = `{{${paramName}}}`;

      if (!(paramName in variables)) {
        assertAvailable(paramName, paramWhere);
        record(paramName, paramWhere);
        variables[paramName] = { type: 'dataLayerVariable', variableName: paramName };
      }

      if (param.dimension && !(paramName in dimensions)) {
        assertAvailable(paramName, paramWhere);
        record(paramName, paramWhere);
        dimensions[paramName] = { scope: 'event', parameter: paramName };
      }
    }

    if (!(eventId in triggers)) {
      assertAvailable(eventId, eventWhere);
      record(eventId, eventWhere);
      triggers[eventId] = { type: 'customEvent', eventName: eventId };
    }

    if (!(eventId in tags)) {
      assertAvailable(eventId, eventWhere);
      record(eventId, eventWhere);
      if (event.consent === undefined) {
        throw new ConfigError(file, undefined, eventWhere, [
          { label: 'Missing consent', value: `event "${eventId}" compiles to a ga4Event tag, which needs a \`consent\` block` },
          { label: 'Fix', value: 'declare `consent: {status: needed, types: [...]}`, or `consent: {status: notNeeded}` to waive it explicitly' },
        ]);
      }
      tags[eventId] = {
        type: 'ga4Event',
        eventName: eventId,
        trigger: [eventId],
        parameters: tagParameters,
        consent: event.consent,
        ...(measurementId ? { measurementId } : {}),
      };
    }

    if (event.keyEvent && !(eventId in keyEvents)) {
      assertAvailable(eventId, eventWhere);
      record(eventId, eventWhere);
      keyEvents[eventId] = {};
    }
  }

  // GA4 caps a property at 50 event-scoped custom dimensions; check the merged total (hand-written
  // `ga4.dimensions` plus dimensions synthesized from `events.*.parameters[].dimension`), since
  // either half alone can look fine while the union exceeds the cap.
  const eventScopedCount = Object.values(dimensions).filter((d) => d.scope === 'event').length;
  if (eventScopedCount > GA4_MAX_EVENT_SCOPED_DIMENSIONS) {
    throw new ConfigError(file, undefined, 'ga4.dimensions', [
      { label: 'Too many event-scoped custom dimensions', value: `${eventScopedCount} (hand-written + event-derived)` },
      { label: 'Limit', value: `${GA4_MAX_EVENT_SCOPED_DIMENSIONS} per property` },
    ]);
  }

  const compiled = {
    ...config,
    gtm: { ...config.gtm, variables, triggers, tags },
    ga4: { ...config.ga4, dimensions, keyEvents },
  };
  buildDependencyGraph(compiled).topologicalOrder();
  return compiled;
}

// Verified against support.google.com/analytics/answer/13316687 (2026-08-28).
const GA4_MAX_EVENT_SCOPED_DIMENSIONS = 50;

function* sectionEntries(config: AnalyticsConfig): Generator<[string, string]> {
  for (const id of Object.keys(config.gtm.variables)) yield [id, `gtm.variables.${id}`];
  for (const id of Object.keys(config.gtm.triggers)) yield [id, `gtm.triggers.${id}`];
  for (const id of Object.keys(config.gtm.tags)) yield [id, `gtm.tags.${id}`];
  for (const id of Object.keys(config.ga4.dimensions)) yield [id, `ga4.dimensions.${id}`];
  for (const id of Object.keys(config.ga4.keyEvents)) yield [id, `ga4.keyEvents.${id}`];
}

/** Flattens a (compiled) config into the generic Resource model. */
export function toResources(config: AnalyticsConfig): Resource[] {
  const resources: Resource[] = [];
  const push = (id: string, type: string, desiredState: unknown): void => {
    resources.push({ id, type, provider: 'google', desiredState });
  };

  // A folder's name is its key. Anything else an older `pull` wrote, such as `name`, would differ from
  // the `{}` GTM reads back on every run, so only `protected` is compared.
  for (const [id, def] of Object.entries(config.gtm.folders)) {
    const isProtected = (def as { protected?: unknown } | null)?.protected === true;
    push(id, 'gtm.folder', isProtected ? { protected: true } : {});
  }
  for (const [id, def] of Object.entries(config.gtm.variables)) push(id, 'gtm.variable', def);
  for (const [id, def] of Object.entries(config.gtm.triggers)) push(id, 'gtm.trigger', def);
  for (const [id, def] of Object.entries(config.gtm.tags)) push(id, 'gtm.tag', def);
  for (const [id, def] of Object.entries(config.gtm.environments)) push(id, 'gtm.environment', def);
  // Only where the template comes from is compared: `templateData` is GTM's, and the permission
  // acknowledgement is a config-side gate with nothing live to match.
  for (const [id, def] of Object.entries(config.gtm.templates)) push(id, 'gtm.template', { gallery: def.gallery });
  for (const [id, def] of Object.entries(config.ga4.dimensions)) push(id, 'ga4.dimension', def);
  for (const [id, def] of Object.entries(config.ga4.metrics)) push(id, 'ga4.metric', def);
  for (const [id, def] of Object.entries(config.ga4.keyEvents)) push(id, 'ga4.keyEvent', def);
  for (const [id, def] of Object.entries(config.ga4.audiences)) push(id, 'ga4.audience', def);
  for (const [id, def] of Object.entries(config.ga4.eventCreateRules)) push(id, 'ga4.eventCreateRule', def);
  for (const [id, def] of Object.entries(config.ga4.eventEditRules)) push(id, 'ga4.eventEditRule', def);
  for (const [id, def] of Object.entries(config.ga4.calculatedMetrics)) push(id, 'ga4.calculatedMetric', def);
  for (const [id, def] of Object.entries(config.ga4.channelGroups)) push(id, 'ga4.channelGroup', def);
  for (const [id, def] of Object.entries(config.ga4.measurementProtocolSecrets)) push(id, 'ga4.measurementProtocolSecret', def);
  // `access:` users, keyed by lower-cased email. See providers/google/access.ts for how they are read and written.
  for (const [email, permission] of Object.entries(config.access?.gtm ?? {})) push(email, 'gtm.userPermission', { permission });
  for (const [email, roles] of Object.entries(config.access?.ga4 ?? {})) push(email, 'ga4.accessBinding', { roles });

  return resources;
}
