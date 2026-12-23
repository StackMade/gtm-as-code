import type { AnalyticsConfig } from '../../config/schema.js';
import type { Change, Resource } from '../../core/resource.js';
import { forgetManaged, recordManaged, stateKey, type StateFile } from '../../core/state.js';
import { SCOPES } from './auth/index.js';
import type { GtmClient, GtmUserPermission } from './gtm/client.js';
import type { Ga4AccessBinding, Ga4Client } from './ga4/client.js';

/**
 * `access:` as plan resources. The id is the lower-cased email. A user is managed when `access:`
 * lists them or an earlier apply recorded them in `.analytics/state.json`; nobody else is read,
 * changed or revoked. Only this config's container entry and property-level bindings are touched.
 */
export const GTM_ACCESS_TYPE = 'gtm.userPermission';
export const GA4_ACCESS_TYPE = 'ga4.accessBinding';
const ROLE_PREFIX = 'predefinedRoles/';

/** GTM has no read-only scope for user permissions; GA4 does, so `plan` and `drift` use it. */
export const PLAN_ACCESS_SCOPES = [SCOPES.gtmManageUsers, SCOPES.ga4ManageUsersReadonly];
export const APPLY_ACCESS_SCOPES = [SCOPES.gtmManageUsers, SCOPES.ga4ManageUsers];

export function isAccessType(type: string): boolean {
  return type === GTM_ACCESS_TYPE || type === GA4_ACCESS_TYPE;
}

/** Configs without `access:` request exactly the scopes they did before access existed. */
export function scopesFor(config: AnalyticsConfig, base: string[], accessScopes: string[]): string[] {
  return config.access ? [...base, ...accessScopes] : base;
}

function gtmKey(config: AnalyticsConfig, email: string): string {
  return stateKey('google', GTM_ACCESS_TYPE, config.google.gtm.containerId, email);
}

function ga4Key(config: AnalyticsConfig, email: string): string {
  return stateKey('google', GA4_ACCESS_TYPE, config.google.ga4.propertyId, email);
}

function tracked(state: StateFile, type: string, scope: string): Set<string> {
  const prefix = `google:${type}:${scope}:`;
  return new Set(Object.keys(state.resources).filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)));
}

/**
 * Which sections plan has to read: one that lists users, or one whose users state still tracks.
 * Reading a section needs the Administrator role there, so a config managing only GTM users must not
 * need it on the GA4 property too.
 */
export function accessSections(config: AnalyticsConfig, state: StateFile): { gtm: boolean; ga4: boolean } {
  if (!config.access) return { gtm: false, ga4: false };
  return {
    gtm: Object.keys(config.access.gtm ?? {}).length > 0 || tracked(state, GTM_ACCESS_TYPE, config.google.gtm.containerId).size > 0,
    ga4: Object.keys(config.access.ga4 ?? {}).length > 0 || tracked(state, GA4_ACCESS_TYPE, config.google.ga4.propertyId).size > 0,
  };
}

/**
 * Removing the whole `access:` block would otherwise drop the manage-users scopes and every listing
 * with it, so users an earlier apply granted would silently stay. Fail instead.
 */
export function checkTrackedAccessWithoutBlock(config: AnalyticsConfig, state: StateFile): void {
  if (config.access) return;
  const users = [
    ...tracked(state, GTM_ACCESS_TYPE, config.google.gtm.containerId),
    ...tracked(state, GA4_ACCESS_TYPE, config.google.ga4.propertyId),
  ];
  if (users.length === 0) return;
  throw new Error(
    `.analytics/state.json records access that an earlier apply granted (${[...new Set(users)].join(', ')}), but this config ` +
      'has no access: block. Without one, plan cannot read or revoke that access. Declare `access: {}` to plan revoking it ' +
      '(apply then needs --allow-destroy --allow-revoke-access), or list the users to keep them.',
  );
}

/**
 * The identity gtm-code runs as must hold admin rights to manage users. Listing it would let a
 * config change lower or revoke the access every later run depends on.
 */
export function checkPrincipal(config: AnalyticsConfig, principal: string | null, state?: StateFile): void {
  if (!config.access) return;
  if (principal === null) {
    throw new Error(
      'access: is declared, but the credential gtm-code runs as does not name an email address. That is the case for user ' +
        'credentials from `gcloud auth application-default login` and for Workload Identity Federation without service-account ' +
        'impersonation. The check that this identity is not listed in access: cannot run, so plan stops. Use a service-account ' +
        'key, or impersonate a service account (`gcloud auth application-default login --impersonate-service-account`, or ' +
        '`service_account_impersonation_url` in the WIF credential).',
    );
  }
  const sections = (['gtm', 'ga4'] as const).filter((section) => principal in (config.access?.[section] ?? {}));
  if (sections.length > 0) {
    throw new Error(
      `access.${sections[0]} lists ${principal}, the identity gtm-code runs as. Remove it from access: and manage that ` +
        "identity's own access outside this config, so no config change can lock gtm-code out.",
    );
  }
  // A user recorded by an earlier apply and no longer listed plans a revoke. After a credential
  // rotation that user can be the identity gtm-code now runs as.
  const trackedSections = state
    ? (['gtm', 'ga4'] as const).filter((section) =>
        section === 'gtm'
          ? tracked(state, GTM_ACCESS_TYPE, config.google.gtm.containerId).has(principal)
          : tracked(state, GA4_ACCESS_TYPE, config.google.ga4.propertyId).has(principal),
      )
    : [];
  if (trackedSections.length > 0) {
    throw new Error(
      `.analytics/state.json records access.${trackedSections[0]} for ${principal}, the identity gtm-code runs as. Remove ` +
        'its entry from state.json and manage that identity outside this config, so no apply can revoke its own access.',
    );
  }
}

/** Every live object for every user, managed or not: a GTM grant to a user already on the account is a PUT, not a POST. */
export interface AccessLive {
  gtmByEmail: Record<string, GtmUserPermission>;
  ga4ByEmail: Record<string, Ga4AccessBinding>;
  /** State keys of users an earlier apply recorded who are no longer listed and have no access left, e.g. revoked in the UI. */
  staleKeys: string[];
}

export function readAccess(
  config: AnalyticsConfig,
  state: StateFile,
  gtmPermissions: GtmUserPermission[],
  ga4Bindings: Ga4AccessBinding[],
): { remote: Resource[]; live: AccessLive } {
  const { accountId, containerId } = config.google.gtm;
  const remote: Resource[] = [];
  const live: AccessLive = { gtmByEmail: {}, ga4ByEmail: {}, staleKeys: [] };

  const gtmTracked = tracked(state, GTM_ACCESS_TYPE, containerId);
  const gtmManaged = new Set([...Object.keys(config.access?.gtm ?? {}), ...gtmTracked]);
  for (const permission of gtmPermissions) {
    if (!permission.emailAddress) continue;
    const email = permission.emailAddress.toLowerCase();
    live.gtmByEmail[email] = permission;
    if (!gtmManaged.has(email)) continue;
    if (permission.accountAccess?.permission === 'admin') {
      throw new Error(
        `${email} is an administrator of GTM account ${accountId}. access: does not manage account administrators: a ` +
          'container permission does not limit them, and writing their record could change account-level access. Remove ' +
          `${email} from access.gtm, and if an earlier apply recorded it, remove its entry from .analytics/state.json.`,
      );
    }
    const entry = (permission.containerAccess ?? []).find((access) => access.containerId === containerId);
    if (!entry?.permission || entry.permission === 'noAccess') continue;
    remote.push({ id: email, type: GTM_ACCESS_TYPE, provider: 'google', desiredState: { permission: entry.permission } });
  }

  const ga4Tracked = tracked(state, GA4_ACCESS_TYPE, config.google.ga4.propertyId);
  const ga4Managed = new Set([...Object.keys(config.access?.ga4 ?? {}), ...ga4Tracked]);
  for (const binding of ga4Bindings) {
    // Group bindings have no `user`; this tool manages users only.
    if (!binding.user || !binding.name) continue;
    const email = binding.user.toLowerCase();
    if (live.ga4ByEmail[email]) {
      if (!ga4Managed.has(email)) continue;
      // Writing or deleting only one of them would report success and leave the other's access in place.
      throw new Error(
        `${email} has more than one access binding on GA4 property ${config.google.ga4.propertyId}. access: manages one binding ` +
          'per user, so a change or revoke here would leave the other in place. Remove the extra access in GA4 (Admin -> ' +
          'Property access management), then run plan again.',
      );
    }
    live.ga4ByEmail[email] = binding;
    if (!ga4Managed.has(email)) continue;
    const roles = (binding.roles ?? []).map((role) => (role.startsWith(ROLE_PREFIX) ? role.slice(ROLE_PREFIX.length) : role)).sort();
    remote.push({ id: email, type: GA4_ACCESS_TYPE, provider: 'google', desiredState: { roles } });
  }

  const hasRemote = (type: string, email: string) => remote.some((resource) => resource.type === type && resource.id === email);
  for (const email of gtmTracked) {
    if (!(email in (config.access?.gtm ?? {})) && !hasRemote(GTM_ACCESS_TYPE, email)) live.staleKeys.push(gtmKey(config, email));
  }
  for (const email of ga4Tracked) {
    if (!(email in (config.access?.ga4 ?? {})) && !hasRemote(GA4_ACCESS_TYPE, email)) live.staleKeys.push(ga4Key(config, email));
  }

  return { remote, live };
}

/** Access revokes, which need `--allow-revoke-access` on top of `--allow-destroy`. */
export function findAccessRevokes(changes: Change[]): Array<Extract<Change, { operation: 'delete' }>> {
  return changes.filter((c): c is Extract<Change, { operation: 'delete' }> => c.operation === 'delete' && isAccessType(c.resource.type));
}

/**
 * Brings state in line with `access:` once apply has written its changes. Listed users whose live
 * access already matched planned no change, so they are recorded here; without this, removing one
 * from `access:` later would plan nothing. Tracked users with no access left and no longer listed
 * are forgotten, or they would block dropping the `access:` block forever.
 */
export function reconcileAccessState(config: AnalyticsConfig, live: AccessLive, state: StateFile): StateFile {
  let next = state;
  for (const key of live.staleKeys) if (key in next.resources) next = forgetManaged(next, key);
  for (const email of Object.keys(config.access?.gtm ?? {})) {
    const key = gtmKey(config, email);
    if (!(key in next.resources)) next = recordManaged(next, key, live.gtmByEmail[email]?.path ?? email);
  }
  for (const email of Object.keys(config.access?.ga4 ?? {})) {
    const key = ga4Key(config, email);
    const name = live.ga4ByEmail[email]?.name;
    if (!(key in next.resources) && name) next = recordManaged(next, key, name);
  }
  return next;
}

export interface AccessApplyContext {
  config: AnalyticsConfig;
  gtm: GtmClient;
  ga4: Ga4Client;
  live: AccessLive;
}

/** Writes each access change and saves state after each one, so a failure part-way loses nothing already applied. */
export async function applyAccessChanges(
  changes: Change[],
  ctx: AccessApplyContext,
  state: StateFile,
  save: (state: StateFile) => Promise<void>,
): Promise<StateFile> {
  let next = state;
  for (const change of changes) {
    const resource = change.operation === 'update' ? change.after : change.resource;
    if (!isAccessType(resource.type)) continue;
    const email = resource.id;
    const desired = change.operation === 'delete' ? null : (resource.desiredState as { permission?: string; roles?: string[] });

    if (resource.type === GTM_ACCESS_TYPE) {
      const path = await writeGtmContainerAccess(ctx, email, desired?.permission ?? null);
      const key = gtmKey(ctx.config, email);
      next = desired === null ? forgetManaged(next, key) : recordManaged(next, key, path);
    } else {
      const key = ga4Key(ctx.config, email);
      const existing = ctx.live.ga4ByEmail[email]?.name;
      if (desired === null) {
        if (existing) await ctx.ga4.deleteAccessBinding(existing);
        next = forgetManaged(next, key);
      } else {
        const roles = (desired.roles ?? []).map((role) => `${ROLE_PREFIX}${role}`);
        const name = existing
          ? (await ctx.ga4.updateAccessBindingRoles(existing, email, roles), existing)
          : (await ctx.ga4.createAccessBinding({ user: email, roles })).name;
        if (name) next = recordManaged(next, key, name);
      }
    }
    await save(next);
  }
  return next;
}

/**
 * Sets (or with `null`, removes) this container's entry on the user's UserPermission. Read fresh
 * right before the PUT, because the PUT replaces the whole record: a snapshot from plan could
 * overwrite a change made to another container in between. Never deletes the UserPermission, which
 * would remove the user from every container on the account. Returns the record's `path`.
 */
async function writeGtmContainerAccess(ctx: AccessApplyContext, email: string, permission: string | null): Promise<string> {
  const { accountId, containerId } = ctx.config.google.gtm;
  const path = ctx.live.gtmByEmail[email]?.path;
  if (!path) {
    if (permission === null) return email;
    const created = await ctx.gtm.createUserPermission({
      accountId,
      emailAddress: email,
      accountAccess: { permission: 'user' },
      containerAccess: [{ containerId, permission }],
    });
    return created.path ?? email;
  }
  const current = await ctx.gtm.getUserPermission(path, email);
  if (current.accountAccess?.permission === 'admin') {
    throw new Error(`${email} became an administrator of GTM account ${accountId} after plan ran. Nothing was written for this user.`);
  }
  const others = (current.containerAccess ?? []).filter((access) => access.containerId !== containerId);
  const containerAccess = permission === null ? others : [...others, { containerId, permission }];
  await ctx.gtm.updateUserPermission(path, { ...current, containerAccess });
  return path;
}
