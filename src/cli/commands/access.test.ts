import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { GoogleAuth } from 'google-auth-library';
import { apply, checkAccessRevokes } from './apply.js';
import { computePlan } from './plan.js';
import { drift } from './drift.js';
import { SCOPES } from '../../providers/google/auth/index.js';
import type { GtmUserPermission } from '../../providers/google/gtm/client.js';
import type { Ga4AccessBinding } from '../../providers/google/ga4/client.js';
import type { Change } from '../../core/resource.js';

// Every Google call in this file goes to a fake `auth.request`. Nothing here reaches a real API.

interface Request {
  url: string;
  method?: string;
  data?: unknown;
}

interface Live {
  userPermissions?: GtmUserPermission[];
  accessBindings?: Ga4AccessBinding[];
}

const SA = 'ci@project.iam.gserviceaccount.com';

function fakeGoogle(live: Live): { request: (req: Request) => Promise<{ data: unknown }>; calls: Request[] } {
  const calls: Request[] = [];
  const userPermissions = live.userPermissions ?? [];
  const request = async (req: Request) => {
    calls.push(req);
    const method = req.method ?? 'GET';
    if (method === 'GET' && req.url.endsWith('/workspaces')) return { data: { workspace: [{ workspaceId: '7' }] } };
    if (method === 'GET' && req.url.endsWith('/user_permissions')) return { data: { userPermission: userPermissions } };
    if (method === 'GET' && req.url.endsWith('/accessBindings')) return { data: { accessBindings: live.accessBindings ?? [] } };
    if (method === 'GET' && req.url.includes('/user_permissions/')) {
      return { data: structuredClone(userPermissions.find((p) => req.url.endsWith(`/${p.path}`))) };
    }
    if (method === 'POST' && req.url.endsWith('/user_permissions')) return { data: { ...(req.data as object), path: 'accounts/1/user_permissions/99' } };
    if (method === 'POST' && req.url.endsWith('/accessBindings')) return { data: { ...(req.data as object), name: 'properties/5/accessBindings/new' } };
    return { data: {} };
  };
  return { request, calls };
}

const BASE = {
  version: 1,
  project: { name: 'test' },
  google: { gtm: { accountId: '1', containerId: '2' }, ga4: { propertyId: '5' } },
};

/** Runs `fn` in a temp project with `config` and optional state, with GoogleAuth answered by `live`. */
async function withProject<T>(
  t: TestContext,
  config: Record<string, unknown>,
  live: Live,
  fn: (ctx: { dir: string; calls: Request[]; scopes: string[][]; opts: { config: string; autoApprove: boolean; verbose: false; quiet: false; format: 'text' } }) => Promise<T>,
  options: { principal?: string | null; state?: Record<string, string> } = {},
): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'gtm-access-'));
  const file = join(dir, 'analytics.yaml');
  writeFileSync(file, JSON.stringify({ ...BASE, ...config }));
  if (options.state) {
    mkdirSync(join(dir, '.analytics'));
    writeFileSync(join(dir, '.analytics', 'state.json'), JSON.stringify({ version: 1, resources: options.state }));
  }
  const google = fakeGoogle(live);
  const scopes: string[][] = [];
  t.mock.method(GoogleAuth.prototype, 'getClient', async function (this: { scopes?: string[] }) {
    scopes.push(this.scopes ?? []);
    return google;
  });
  const principal = options.principal === undefined ? SA : options.principal;
  t.mock.method(GoogleAuth.prototype, 'getCredentials', async () => ({ client_email: principal ?? undefined }));
  t.mock.method(console, 'log', () => {});
  const cwd = process.cwd();
  const exitCode = process.exitCode;
  process.chdir(dir);
  try {
    return await fn({ dir, calls: google.calls, scopes, opts: { config: file, autoApprove: true, verbose: false, quiet: false, format: 'text' } });
  } finally {
    process.chdir(cwd);
    process.exitCode = exitCode;
  }
}

const summary = (changes: Change[]) =>
  changes.map((c) => `${c.operation} ${c.operation === 'update' ? c.after.type : c.resource.type} ${c.operation === 'update' ? c.after.id : c.resource.id}`).sort();

const gtmUser = (n: number, email: string, containers: Array<[string, string]>, account = 'user'): GtmUserPermission => ({
  path: `accounts/1/user_permissions/${n}`,
  accountId: '1',
  emailAddress: email,
  accountAccess: { permission: account },
  containerAccess: containers.map(([containerId, permission]) => ({ containerId, permission })),
});

test('a config without access: requests exactly the scopes it did before, and never reads the principal', async (t) => {
  await withProject(t, {}, {}, async ({ scopes, opts, calls }) => {
    await computePlan(opts, [SCOPES.gtmReadonly, SCOPES.ga4Readonly]);
    assert.deepEqual(scopes, [[SCOPES.gtmReadonly, SCOPES.ga4Readonly]]);
    assert.equal((GoogleAuth.prototype.getCredentials as unknown as { mock: { callCount(): number } }).mock.callCount(), 0);
    assert.ok(!calls.some((c) => c.url.includes('user_permissions') || c.url.includes('accessBindings')));
    await apply(opts);
    assert.deepEqual(scopes[1], [SCOPES.gtmEdit, SCOPES.ga4Edit]);
  });
});

test('a config with access: adds the manage-users scopes: read-only for GA4 in plan, write in apply', async (t) => {
  await withProject(t, { access: { gtm: { 'a@example.com': 'read' } } }, {}, async ({ scopes, opts }) => {
    await computePlan(opts, [SCOPES.gtmReadonly, SCOPES.ga4Readonly]);
    assert.deepEqual(scopes[0], [SCOPES.gtmReadonly, SCOPES.ga4Readonly, SCOPES.gtmManageUsers, SCOPES.ga4ManageUsersReadonly]);
    await apply(opts);
    assert.deepEqual(scopes[1], [SCOPES.gtmEdit, SCOPES.ga4Edit, SCOPES.gtmManageUsers, SCOPES.ga4ManageUsers]);
  });
});

test('plan creates, updates and revokes managed users only, with one user-permission listing', async (t) => {
  const live: Live = {
    userPermissions: [
      gtmUser(1, 'Changed@Example.com', [['2', 'read'], ['3', 'publish']]),
      gtmUser(2, 'gone@example.com', [['2', 'edit']]),
      gtmUser(3, 'stranger@example.com', [['2', 'publish']]),
      gtmUser(4, 'same@example.com', [['2', 'edit']]),
      gtmUser(5, 'other-container@example.com', [['3', 'edit'], ['2', 'noAccess']]),
    ],
    accessBindings: [
      { name: 'properties/5/accessBindings/1', user: 'changed@example.com', roles: ['predefinedRoles/viewer'] },
      { name: 'properties/5/accessBindings/2', user: 'gone@example.com', roles: ['predefinedRoles/analyst'] },
      { name: 'properties/5/accessBindings/3', user: 'stranger@example.com', roles: ['predefinedRoles/admin'] },
    ],
  };
  const config = {
    access: {
      gtm: { 'changed@example.com': 'edit', 'new@example.com': 'read', 'same@example.com': 'edit', 'other-container@example.com': 'read' },
      ga4: { 'changed@example.com': ['analyst', 'editor'], 'new@example.com': 'viewer' },
    },
  };
  const state = {
    'google:gtm.userPermission:2:gone@example.com': 'accounts/1/user_permissions/2',
    'google:ga4.accessBinding:5:gone@example.com': 'properties/5/accessBindings/2',
  };
  await withProject(t, config, live, async ({ opts, calls }) => {
    const result = await computePlan(opts, [SCOPES.gtmReadonly, SCOPES.ga4Readonly]);
    assert.deepEqual(summary(result.changes), [
      'create ga4.accessBinding new@example.com',
      'create gtm.userPermission new@example.com',
      'create gtm.userPermission other-container@example.com',
      'delete ga4.accessBinding gone@example.com',
      'delete gtm.userPermission gone@example.com',
      'update ga4.accessBinding changed@example.com',
      'update gtm.userPermission changed@example.com',
    ]);
    assert.equal(calls.filter((c) => c.url.endsWith('/user_permissions')).length, 1);
  }, { state });
});

test('drift reports access changes', async (t) => {
  await withProject(t, { access: { gtm: { 'a@example.com': 'read' } } }, {}, async ({ opts }) => {
    process.exitCode = 0;
    await drift(opts);
    assert.equal(process.exitCode, 1);
  });
});

test('plan refuses a config that lists the identity gtm-code runs as', async (t) => {
  await withProject(t, { access: { ga4: { [SA]: 'admin' } } }, {}, async ({ opts, calls }) => {
    await assert.rejects(() => computePlan(opts, []), /access\.ga4 lists ci@project\.iam\.gserviceaccount\.com, the identity gtm-code runs as/);
    assert.ok(!calls.some((c) => c.url.includes('user_permissions') || c.url.includes('accessBindings')));
  });
});

test('plan refuses access: when the credential names no email, saying the check cannot run', async (t) => {
  await withProject(t, { access: { gtm: { 'a@example.com': 'read' } } }, {}, async ({ opts }) => {
    await assert.rejects(() => computePlan(opts, []), /does not name an email address[\s\S]*cannot run/);
  }, { principal: null });
});

test('plan refuses a GTM account administrator, listed or tracked', async (t) => {
  const live: Live = { userPermissions: [gtmUser(1, 'Boss@example.com', [['2', 'publish']], 'admin')] };
  await withProject(t, { access: { gtm: { 'boss@example.com': 'publish' } } }, live, async ({ opts }) => {
    await assert.rejects(() => computePlan(opts, []), /boss@example\.com is an administrator of GTM account 1/);
  });
  await withProject(t, { access: {} }, live, async ({ opts }) => {
    await assert.rejects(() => computePlan(opts, []), /boss@example\.com is an administrator/);
  }, { state: { 'google:gtm.userPermission:2:boss@example.com': 'accounts/1/user_permissions/1' } });
});

test('plan refuses when state tracks the identity gtm-code runs as, so a revoke cannot remove its own access', async (t) => {
  await withProject(t, { access: {} }, {}, async ({ opts, calls }) => {
    await assert.rejects(() => computePlan(opts, []), /records access\.ga4 for ci@project\.iam\.gserviceaccount\.com/);
    assert.ok(!calls.some((c) => c.url.includes('accessBindings')));
  }, { state: { [`google:ga4.accessBinding:5:${SA}`]: 'properties/5/accessBindings/9' } });
});

test('apply with no changes and no access: takes no state lock and writes nothing', async (t) => {
  const { existsSync } = await import('node:fs');
  await withProject(t, {}, {}, async ({ opts, dir }) => {
    await apply(opts);
    assert.equal(existsSync(join(dir, '.analytics')), false);
  });
});

test('plan reads only the access sections the config declares or state tracks, since each needs its own admin role', async (t) => {
  const listed = (calls: Request[]) => ({
    gtm: calls.some((c) => c.url.endsWith('/user_permissions')),
    ga4: calls.some((c) => c.url.endsWith('/accessBindings')),
  });
  await withProject(t, { access: { gtm: { 'a@example.com': 'read' } } }, {}, async ({ opts, calls }) => {
    await computePlan(opts, []);
    assert.deepEqual(listed(calls), { gtm: true, ga4: false });
  });
  await withProject(t, { access: { ga4: { 'a@example.com': 'viewer' } } }, {}, async ({ opts, calls }) => {
    await computePlan(opts, []);
    assert.deepEqual(listed(calls), { gtm: false, ga4: true });
  });
  await withProject(t, { access: {} }, {}, async ({ opts, calls }) => {
    await computePlan(opts, []);
    assert.deepEqual(listed(calls), { gtm: false, ga4: false });
  });
  await withProject(t, { access: {} }, {}, async ({ opts, calls }) => {
    await computePlan(opts, []);
    assert.deepEqual(listed(calls), { gtm: false, ga4: true });
  }, { state: { 'google:ga4.accessBinding:5:gone@example.com': 'properties/5/accessBindings/2' } });
});

test('plan refuses a managed GA4 user with two bindings, listed or tracked, and ignores an unmanaged one', async (t) => {
  const live: Live = {
    accessBindings: [
      { name: 'properties/5/accessBindings/1', user: 'twice@example.com', roles: ['predefinedRoles/viewer'] },
      { name: 'properties/5/accessBindings/2', user: 'Twice@example.com', roles: ['predefinedRoles/admin'] },
    ],
  };
  await withProject(t, { access: { ga4: { 'twice@example.com': 'viewer' } } }, live, async ({ opts }) => {
    await assert.rejects(() => computePlan(opts, []), /twice@example\.com has more than one access binding on GA4 property 5/);
  });
  await withProject(t, { access: {} }, live, async ({ opts }) => {
    await assert.rejects(() => computePlan(opts, []), /twice@example\.com has more than one access binding/);
  }, { state: { 'google:ga4.accessBinding:5:twice@example.com': 'properties/5/accessBindings/1' } });
  await withProject(t, { access: { ga4: { 'a@example.com': 'viewer' } } }, live, async ({ opts }) => {
    assert.deepEqual(summary((await computePlan(opts, [])).changes), ['create ga4.accessBinding a@example.com']);
  });
});

test('plan ignores an unmanaged GTM administrator', async (t) => {
  const live: Live = { userPermissions: [gtmUser(1, 'boss@example.com', [['2', 'publish']], 'admin')] };
  await withProject(t, { access: {} }, live, async ({ opts }) => {
    assert.deepEqual((await computePlan(opts, [])).changes, []);
  });
});

test('plan fails when state tracks access but the config dropped the access: block', async (t) => {
  await withProject(t, {}, {}, async ({ opts, scopes }) => {
    await assert.rejects(() => computePlan(opts, []), /has no access: block[\s\S]*access: \{\}/);
    assert.equal(scopes.length, 0);
  }, { state: { 'google:ga4.accessBinding:5:gone@example.com': 'properties/5/accessBindings/2' } });
});

test('checkAccessRevokes needs --allow-revoke-access for an access delete, and ignores other deletes', () => {
  const revoke: Change = { operation: 'delete', resource: { id: 'a@example.com', type: 'gtm.userPermission', provider: 'google', desiredState: {} } };
  const tag: Change = { operation: 'delete', resource: { id: 't', type: 'gtm.tag', provider: 'google', desiredState: {} } };
  assert.throws(() => checkAccessRevokes([revoke, tag], {}), /--allow-revoke-access/);
  assert.doesNotThrow(() => checkAccessRevokes([revoke], { allowRevokeAccess: true }));
  assert.doesNotThrow(() => checkAccessRevokes([tag], {}));
});

const revokeSetup = {
  live: {
    userPermissions: [gtmUser(2, 'gone@example.com', [['3', 'publish'], ['2', 'edit']])],
    accessBindings: [{ name: 'properties/5/accessBindings/2', user: 'gone@example.com', roles: ['predefinedRoles/analyst'] }],
  } as Live,
  state: {
    'google:gtm.userPermission:2:gone@example.com': 'accounts/1/user_permissions/2',
    'google:ga4.accessBinding:5:gone@example.com': 'properties/5/accessBindings/2',
  },
};

test('apply refuses to revoke access with --allow-destroy alone, and writes nothing', async (t) => {
  const errors: string[] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => errors.push(args.join(' ')));
  await withProject(t, { access: {} }, revokeSetup.live, async ({ opts, calls }) => {
    await apply({ ...opts, allowDestroy: true });
    assert.equal(process.exitCode, 1);
    assert.match(errors.join('\n'), /would revoke access: gtm\.userPermission gone@example\.com, ga4\.accessBinding gone@example\.com/);
    assert.ok(!calls.some((c) => c.method === 'PUT' || c.method === 'DELETE'));
  }, { state: revokeSetup.state });
});

test('apply revokes by removing only this container entry, never deleting the GTM user, and forgets the user', async (t) => {
  await withProject(t, { access: {} }, revokeSetup.live, async ({ opts, calls, dir }) => {
    await apply({ ...opts, allowDestroy: true, allowRevokeAccess: true });
    const put = calls.find((c) => c.method === 'PUT');
    assert.equal(put?.url, 'https://www.googleapis.com/tagmanager/v2/accounts/1/user_permissions/2');
    assert.deepEqual(put?.data, {
      path: 'accounts/1/user_permissions/2',
      accountId: '1',
      emailAddress: 'gone@example.com',
      accountAccess: { permission: 'user' },
      containerAccess: [{ containerId: '3', permission: 'publish' }],
    });
    const deletes = calls.filter((c) => c.method === 'DELETE').map((c) => c.url);
    assert.deepEqual(deletes, ['https://analyticsadmin.googleapis.com/v1alpha/properties/5/accessBindings/2']);
    const state = JSON.parse(readFileSync(join(dir, '.analytics', 'state.json'), 'utf8'));
    assert.deepEqual(state.resources, {});
  }, { state: revokeSetup.state });
});

test('apply grants: POST for a new user, PUT keeping other containers for a known one, and GA4 create and patch', async (t) => {
  const live: Live = {
    userPermissions: [gtmUser(4, 'known@example.com', [['3', 'publish']])],
    accessBindings: [{ name: 'properties/5/accessBindings/4', user: 'known@example.com', roles: ['predefinedRoles/viewer'] }],
  };
  const config = {
    access: {
      gtm: { 'new@example.com': 'edit', 'known@example.com': 'read' },
      ga4: { 'new@example.com': 'viewer', 'known@example.com': ['analyst'] },
    },
  };
  await withProject(t, config, live, async ({ opts, calls, dir }) => {
    await apply(opts);
    assert.equal(process.exitCode, undefined);
    const writes = calls.filter((c) => c.method && c.method !== 'GET' && !c.url.endsWith(':sync'));
    assert.deepEqual(
      writes.map((c) => [c.method, c.url.replace(/^https:\/\/[^/]+\/(tagmanager\/v2|v1alpha)\//, ''), c.data]),
      [
        ['POST', 'accounts/1/user_permissions', { accountId: '1', emailAddress: 'new@example.com', accountAccess: { permission: 'user' }, containerAccess: [{ containerId: '2', permission: 'edit' }] }],
        ['PUT', 'accounts/1/user_permissions/4', { ...live.userPermissions![0], containerAccess: [{ containerId: '3', permission: 'publish' }, { containerId: '2', permission: 'read' }] }],
        ['POST', 'properties/5/accessBindings', { user: 'new@example.com', roles: ['predefinedRoles/viewer'] }],
        ['PATCH', 'properties/5/accessBindings/4', { user: 'known@example.com', roles: ['predefinedRoles/analyst'] }],
      ],
    );
    const state = JSON.parse(readFileSync(join(dir, '.analytics', 'state.json'), 'utf8'));
    assert.deepEqual(state.resources, {
      'google:gtm.userPermission:2:new@example.com': 'accounts/1/user_permissions/99',
      'google:gtm.userPermission:2:known@example.com': 'accounts/1/user_permissions/4',
      'google:ga4.accessBinding:5:new@example.com': 'properties/5/accessBindings/new',
      'google:ga4.accessBinding:5:known@example.com': 'properties/5/accessBindings/4',
    });
  });
});

test('apply with no changes still records listed users who already have their access', async (t) => {
  const live: Live = {
    userPermissions: [gtmUser(4, 'known@example.com', [['2', 'read']])],
    accessBindings: [{ name: 'properties/5/accessBindings/4', user: 'known@example.com', roles: ['predefinedRoles/viewer'] }],
  };
  await withProject(t, { access: { gtm: { 'known@example.com': 'read' }, ga4: { 'known@example.com': 'viewer' } } }, live, async ({ opts, calls, dir }) => {
    await apply(opts);
    assert.ok(!calls.some((c) => c.method && c.method !== 'GET'));
    const state = JSON.parse(readFileSync(join(dir, '.analytics', 'state.json'), 'utf8'));
    assert.deepEqual(state.resources, {
      'google:gtm.userPermission:2:known@example.com': 'accounts/1/user_permissions/4',
      'google:ga4.accessBinding:5:known@example.com': 'properties/5/accessBindings/4',
    });
  });
});

test('apply forgets a tracked user whose access was removed outside gtm-code, so the block can then be dropped', async (t) => {
  const state = {
    'google:gtm.userPermission:2:gone@example.com': 'accounts/1/user_permissions/2',
    'google:ga4.accessBinding:5:gone@example.com': 'properties/5/accessBindings/2',
  };
  const live: Live = { userPermissions: [gtmUser(2, 'gone@example.com', [['2', 'noAccess']])] };
  await withProject(t, { access: {} }, live, async ({ opts, dir }) => {
    assert.deepEqual((await computePlan(opts, [])).changes, []);
    await apply(opts);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, '.analytics', 'state.json'), 'utf8')).resources, {});
    writeFileSync(opts.config, JSON.stringify(BASE));
    assert.deepEqual((await computePlan(opts, [])).changes, []);
  }, { state });
});
