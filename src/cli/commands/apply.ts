import { computePlan, hasPlanChanges, describeGa4SettingsChanges, type PlanResult } from './plan.js';
import { confirm } from '../confirm.js';
import { buildDependencyGraph } from '../../core/graph.js';
import { writeState, recordManaged, forgetManaged, setProtected, readState } from '../../core/state.js';
import { withStateLock } from '../../core/lock.js';
import type { Change, Resource } from '../../core/resource.js';
import { SCOPES } from '../../providers/google/auth/index.js';
import { toGtmPayload } from '../../providers/google/gtm/mapping.js';
import type { GalleryRef, GtmKind } from '../../providers/google/gtm/client.js';
import { gtmIdField } from '../../providers/google/gtm/client.js';
import { toGa4Payload } from '../../providers/google/ga4/mapping.js';
import type { Ga4Kind } from '../../providers/google/ga4/client.js';
import { hasGa4SettingsChanges, verifyGa4SettingsApplied, type Ga4SettingsMismatch } from '../../providers/google/ga4/settings.js';
import { WorkspaceConflictError } from '../../providers/google/gtm/errors.js';
import { APPLY_ACCESS_SCOPES, applyAccessChanges, findAccessRevokes, isAccessType, reconcileAccessState } from '../../providers/google/access.js';
import { printFailure } from '../failure.js';
import type { GlobalOptions } from '../options.js';

// Environments reference nothing in the container and nothing references them, so they sit at the
// end of the create order and, reversed, at the front of the delete order. Either position is
// equally correct; last keeps them out of the way of the tag/trigger/variable chain that does have
// ordering constraints.
const GTM_KIND_ORDER: GtmKind[] = ['folder', 'variable', 'trigger', 'tag', 'environment'];
const GA4_UPDATE_MASK: Record<Ga4Kind, string[]> = {
  dimension: ['displayName'],
  metric: ['displayName'],
  keyEvent: [],
  /** `membershipDurationDays`/`exclusionDurationMode`/`filterClauses` are immutable — `plan` refuses to reach here if they changed. */
  audience: ['displayName', 'description'],
  eventCreateRule: ['eventConditions', 'sourceCopyParameters', 'parameterMutations'],
  /** `processingOrder` is output-only — GA4 rejects it in any `updateMask` (confirmed live 2026-08-29). */
  eventEditRule: ['displayName', 'eventConditions', 'parameterMutations'],
  /** `calculatedMetricId` is immutable and create-only, not part of any update mask. */
  calculatedMetric: ['displayName', 'metricUnit', 'formula', 'description'],
  channelGroup: ['displayName', 'description', 'groupingRule', 'primary'],
  measurementProtocolSecret: ['displayName'],
};

export async function apply(opts: GlobalOptions): Promise<void> {
  try {
    const result = await computePlan(opts, [SCOPES.gtmEdit, SCOPES.ga4Edit], APPLY_ACCESS_SCOPES);

    if (!hasPlanChanges(result)) {
      if (result.config.access) await withStateLock(result.statePath, () => recordAccessState(result));
      console.log('No changes.');
      return;
    }

    if (await result.gtm.hasSyncConflicts()) throw new WorkspaceConflictError(result.config.google.gtm.containerId);

    if (result.counts.delete > 0 && !opts.allowDestroy) {
      throw new Error(
        `This apply would delete ${result.counts.delete} resource${result.counts.delete === 1 ? '' : 's'}. ` +
          'Pass --allow-destroy to allow apply to include deletes.',
      );
    }

    const protectedDeletes = findProtectedDeletes(result.changes);
    if (protectedDeletes.length > 0 && !opts.allowDestroyProtected) {
      throw new Error(
        'This apply would delete protected resource(s): ' +
          protectedDeletes.map((c) => c.resource.id).join(', ') +
          '. Pass --allow-destroy-protected to allow it.',
      );
    }

    checkAccessRevokes(result.changes, opts);

    printDestructiveWarnings(result.changes);
    console.log('Apply these changes?\n');
    console.log(`${result.counts.create} to create`);
    console.log(`${result.counts.update} to update`);
    console.log(`${result.counts.delete} to delete`);
    if (result.builtInVariablesToEnable.length > 0) console.log(`${result.builtInVariablesToEnable.length} built-in variable(s) to enable`);
    if (hasGa4SettingsChanges(result.ga4Settings)) {
      console.log(`GA4 property/stream settings to update: ${describeGa4SettingsChanges(result.ga4Settings).join(', ')}`);
    }
    console.log('');

    if (!opts.autoApprove && !(await confirm())) {
      console.log('Cancelled.');
      return;
    }

    await withStateLock(result.statePath, () => execute(result));

    const mismatches = await verifyGa4SettingsApplied(result.ga4, result.ga4Settings);
    if (mismatches.length > 0) {
      printSettingsMismatches(mismatches);
      process.exitCode = 1;
      return;
    }

    console.log('Apply complete.');
  } catch (error) {
    printFailure(error);
    process.exitCode = 1;
  }
}

/**
 * GA4 answers some settings writes with a `200` and then leaves the property unchanged. Everything
 * else in the run did apply, so this is reported rather than thrown, but the exit code is non-zero:
 * a declared value the API won't set means `plan` and `drift` report the same update forever.
 */
function printSettingsMismatches(mismatches: Ga4SettingsMismatch[]): void {
  console.log('Apply finished, but GA4 accepted these settings writes without applying them:\n');
  for (const { setting, field, requested, live } of mismatches) {
    console.log(`  ${setting}.${field}: asked for ${JSON.stringify(requested)}, property still reports ${JSON.stringify(live)}`);
  }
  console.log(
    '\nDrop the field from config, or set it through the GA4 UI if it belongs there — a value GA4 ' +
      'refuses to set leaves permanent drift in every later plan.',
  );
}

/**
 * Revoking someone's access is a separate decision from deleting a tag, so it needs its own flag on
 * top of `--allow-destroy`, which this runs after.
 */
export function checkAccessRevokes(changes: Change[], opts: Pick<GlobalOptions, 'allowRevokeAccess'>): void {
  const revokes = findAccessRevokes(changes);
  if (revokes.length === 0 || opts.allowRevokeAccess) return;
  throw new Error(
    'This apply would revoke access: ' +
      revokes.map((c) => `${c.resource.type} ${c.resource.id}`).join(', ') +
      '. Pass --allow-revoke-access, together with --allow-destroy, to allow it.',
  );
}

/** Records listed users who already have their access, and forgets tracked ones whose access is gone. */
async function recordAccessState(result: PlanResult): Promise<void> {
  if (!result.access) return;
  const state = await readState(result.statePath);
  const next = reconcileAccessState(result.config, result.access, state);
  if (next !== state) await writeState(result.statePath, next);
}

/** Deletes of resources marked `protected: true`, which need `--allow-destroy-protected` on top of `--allow-destroy`. */
export function findProtectedDeletes(changes: Change[]): Array<Extract<Change, { operation: 'delete' }>> {
  return changes.filter(
    (c): c is Extract<Change, { operation: 'delete' }> =>
      c.operation === 'delete' && (c.resource.desiredState as Record<string, unknown>)?.protected === true,
  );
}

function printDestructiveWarnings(changes: Change[]): void {
  for (const change of changes) {
    if (change.operation !== 'delete') continue;
    const kind = change.resource.type.startsWith('gtm.') ? 'GTM' : 'GA4';
    console.log(`⚠ DELETE\n\n${kind} ${change.resource.type.split('.')[1]}:\n${change.resource.id}\n`);
  }
}


async function execute(result: PlanResult): Promise<void> {
  const { changes, compiled, gtm, ga4, statePath } = result;
  const order = buildDependencyGraph(compiled).topologicalOrder();
  let state = await readState(statePath);
  const triggerGtmIds = invert(result.triggerGtmIdToLogicalId);
  const folderGtmIds = invert(result.folderGtmIdToLogicalId);
  // Template key -> galleryTemplateId: the live ones now, the imported ones added below.
  const templateGalleryIds: Record<string, string> = {};
  for (const [key, template] of Object.entries(result.templates)) {
    if (template.galleryTemplateId) templateGalleryIds[key] = template.galleryTemplateId;
  }

  // Enabled first: tags/triggers created below may reference these by name.
  await gtm.enableBuiltInVariables(result.builtInVariablesToEnable);

  const { ga4Settings } = result;
  if (ga4Settings.dataRetention) {
    await ga4.updateDataRetentionSettings(ga4Settings.dataRetention.patch, ga4Settings.dataRetention.updateMask);
  }
  if (ga4Settings.googleSignals) {
    await ga4.updateGoogleSignalsSettings(ga4Settings.googleSignals.patch, ga4Settings.googleSignals.updateMask);
  }
  if (ga4Settings.attributionSettings) {
    await ga4.updateAttributionSettings(ga4Settings.attributionSettings.patch, ga4Settings.attributionSettings.updateMask);
  }
  if (ga4Settings.enhancedMeasurement && ga4Settings.streamName) {
    await ga4.updateEnhancedMeasurementSettings(
      ga4Settings.streamName,
      ga4Settings.enhancedMeasurement.patch,
      ga4Settings.enhancedMeasurement.updateMask,
    );
  }

  const gtmChangesByKind = groupGtm(changes);
  const ga4Changes = changes.filter((c) => resourceOf(c).type.startsWith('ga4.') && !isAccessType(resourceOf(c).type));
  const templateChanges = changes.filter((c) => resourceOf(c).type === 'gtm.template');

  const isDelete = (c: Change): c is Extract<Change, { operation: 'delete' }> => c.operation === 'delete';
  const isUpdate = (c: Change): c is Extract<Change, { operation: 'update' }> => c.operation === 'update';
  const isCreate = (c: Change): c is Extract<Change, { operation: 'create' }> => c.operation === 'create';

  // Reverse dependency order: a tag must go before the trigger/variable it uses.
  for (const kind of [...GTM_KIND_ORDER].reverse()) {
    for (const change of gtmChangesByKind[kind].filter(isDelete)) {
      const gtmId = result.gtmIds[`${kind}:${change.resource.id}`];
      if (!gtmId) continue;
      await gtm.delete(kind, change.resource.id, gtmId);
    }
  }
  // A rename: the same template, tracked under its new key. `plan` refuses any other template update.
  for (const change of templateChanges.filter(isUpdate)) {
    const template = result.templates[change.after.id];
    if (!template || change.movedFrom === undefined) continue;
    const ids = state.resources[gtm.templateStateKey(change.movedFrom)] ?? template.templateId;
    state = recordManaged(forgetManaged(state, gtm.templateStateKey(change.movedFrom)), gtm.templateStateKey(change.after.id), ids);
    await writeState(statePath, state);
  }
  for (const change of ga4Changes.filter(isDelete)) {
    const kind = ga4KindOf(change.resource.type);
    const name = result.ga4Names[`${kind}:${change.resource.id}`];
    if (!name) continue;
    await ga4.delete(kind, name);
    state = forgetManaged(state, ga4.stateKeyFor(kind, change.resource.id));
    await writeState(statePath, state);
  }

  const updateGtm = async (kind: GtmKind, change: Extract<Change, { operation: 'update' }>): Promise<void> => {
    const id = change.after.id;
    const gtmId = result.gtmIds[`${kind}:${id}`];
    if (!gtmId) return;
    const payload = toGtmPayload(kind, id, change.after.desiredState as Record<string, unknown>, {
      measurementId: result.measurementId,
      triggerGtmIds,
      folderGtmIds,
      templateGalleryIds,
    });
    const isProtected = (change.after.desiredState as Record<string, unknown>).protected === true;
    const existingNotes = (change.before.desiredState as Record<string, unknown>).notes as string | undefined;
    await gtm.update(kind, id, gtmId, payload, isProtected, existingNotes);
  };

  // Dependency order, tracking new trigger ids so a tag created in the same run can reference them.
  // Renames (`moved:`) run in this order too: a tag created here may reference a variable by its new
  // name, which GTM only knows once the rename is written.
  const createsById = new Map<string, Change>(
    changes
      .filter((c) => isCreate(c) || (isUpdate(c) && c.movedFrom !== undefined))
      .filter((c) => resourceOf(c).type.startsWith('gtm.') && !isAccessType(resourceOf(c).type) && resourceOf(c).type !== 'gtm.template')
      .map((c) => [`${resourceOf(c).type.split('.')[1]}:${resourceOf(c).id}`, c]),
  );
  // A GTM resource kind that is not a node in the dependency graph would be silently skipped here
  // and `apply` would still report success, which is the worst shape a bug in this tool can take.
  const unordered = [...createsById.keys()].filter((key) => !order.includes(key));
  if (unordered.length > 0) {
    throw new Error(
      `apply built a plan containing GTM resources the dependency graph does not order: ${unordered.join(', ')}. ` +
        'This is a bug in gtm-as-code, not in the config: creating them would depend on an order nothing computed. ' +
        'Nothing was created for them; report this with the resource kinds named above.',
    );
  }

  // Imported before anything in the graph order, so every tag below can resolve its `cvt_` type.
  // State is written after each import: importing again would create a second template.
  for (const change of templateChanges.filter(isCreate)) {
    const key = change.resource.id;
    const imported = await gtm.importTemplateFromGallery(key, (change.resource.desiredState as { gallery: GalleryRef }).gallery);
    if (!imported.templateId) throw new Error(`GTM imported template "${key}" but returned no templateId, so it cannot be tracked.`);
    state = gtm.withTemplateId(state, key, imported.templateId);
    await writeState(statePath, state);
    const galleryTemplateId = imported.galleryReference?.galleryTemplateId;
    if (!galleryTemplateId) {
      throw new Error(`GTM imported template "${key}" (templateId ${imported.templateId}) but returned no galleryReference.galleryTemplateId, which its tags need.`);
    }
    templateGalleryIds[key] = galleryTemplateId;
  }

  for (const node of order) {
    const change = createsById.get(node);
    if (!change) continue;
    if (isUpdate(change)) {
      await updateGtm(change.after.type.split('.')[1] as GtmKind, change);
      continue;
    }
    if (!isCreate(change)) continue;
    const kind = change.resource.type.split('.')[1] as GtmKind;
    const payload = toGtmPayload(kind, change.resource.id, change.resource.desiredState as Record<string, unknown>, {
      measurementId: result.measurementId,
      triggerGtmIds,
      folderGtmIds,
      templateGalleryIds,
    });
    const isProtected = (change.resource.desiredState as Record<string, unknown>).protected === true;
    const created = await gtm.create(kind, change.resource.id, payload, isProtected);
    const gtmId = created[gtmIdField(kind)];
    if (typeof gtmId === 'string') {
      if (kind === 'trigger') triggerGtmIds[change.resource.id] = gtmId;
      if (kind === 'folder') folderGtmIds[change.resource.id] = gtmId;
    }
  }
  for (const change of ga4Changes.filter(isCreate)) {
    const kind = ga4KindOf(change.resource.type);
    const payload = toGa4Payload(kind, change.resource.id, change.resource.desiredState as Record<string, unknown>);
    const created = await ga4.create(kind, payload, ga4Settings.streamName, change.resource.id);
    if (created.name) {
      const key = ga4.stateKeyFor(kind, change.resource.id);
      state = recordManaged(state, key, created.name);
      if ((change.resource.desiredState as Record<string, unknown>).protected === true) state = setProtected(state, key, true);
      await writeState(statePath, state);
    }
  }

  for (const kind of GTM_KIND_ORDER) {
    for (const change of gtmChangesByKind[kind].filter(isUpdate)) {
      if (change.movedFrom === undefined) await updateGtm(kind, change);
    }
  }
  // After every tag delete and update, so no tag still uses a template when it goes.
  for (const change of templateChanges.filter(isDelete)) {
    const template = result.templates[change.resource.id];
    if (!template) continue;
    await gtm.deleteTemplate(change.resource.id, template.path);
    state = gtm.withoutTemplateId(state, change.resource.id, template.templateId);
    await writeState(statePath, state);
  }
  for (const change of ga4Changes.filter(isUpdate)) {
    const kind = ga4KindOf(change.after.type);
    const name = result.ga4Names[`${kind}:${change.after.id}`];
    if (!name) continue;
    const payload = toGa4Payload(kind, change.after.id, change.after.desiredState as Record<string, unknown>);
    await ga4.update(kind, name, payload, GA4_UPDATE_MASK[kind]);
    const key = ga4.stateKeyFor(kind, change.after.id);
    if (change.movedFrom !== undefined) {
      // A rename: the same GA4 object, tracked under its new id from now on.
      state = recordManaged(forgetManaged(state, ga4.stateKeyFor(kind, change.movedFrom)), key, name);
    }
    state = setProtected(state, key, (change.after.desiredState as Record<string, unknown>).protected === true);
    await writeState(statePath, state);
  }

  // Last, so a failure in the container or property above leaves access as it was.
  if (result.access) {
    state = await applyAccessChanges(changes, { config: result.config, gtm, ga4, live: result.access }, state, (next) => writeState(statePath, next));
    const recorded = reconcileAccessState(result.config, result.access, state);
    if (recorded !== state) await writeState(statePath, recorded);
  }
}

function groupGtm(changes: Change[]): Record<GtmKind, Change[]> {
  const groups: Record<GtmKind, Change[]> = { folder: [], variable: [], trigger: [], tag: [], environment: [] };
  for (const change of changes) {
    const type = resourceOf(change).type;
    if (!type.startsWith('gtm.') || isAccessType(type) || type === 'gtm.template') continue;
    groups[type.split('.')[1] as GtmKind].push(change);
  }
  return groups;
}

function ga4KindOf(type: string): Ga4Kind {
  return type.split('.')[1] as Ga4Kind;
}

function resourceOf(change: Change): Resource {
  return change.operation === 'update' ? change.after : change.resource;
}

function invert(map: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [gtmId, logicalId] of Object.entries(map)) result[logicalId] = gtmId;
  return result;
}
