import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { GoogleAuth } from 'google-auth-library';
import { apply } from './apply.js';
import { computePlan } from './plan.js';
import { SCOPES } from '../../providers/google/auth/index.js';
import { buildOwnershipNotes } from '../../providers/google/gtm/ownership.js';
import { GtmClient, type GtmTemplate } from '../../providers/google/gtm/client.js';
import type { Change } from '../../core/resource.js';

// Every Google call in this file goes to a fake `auth.request`. Nothing here reaches a real API.

interface Request {
  url: string;
  method?: string;
  params?: Record<string, unknown>;
  data?: unknown;
}

const SHA = '2363063bd8cac24c856273b3e2b4714b0b2587a5';
const OTHER_SHA = 'ffffffffffffffffffffffffffffffffffffffff';
const WS = 'https://www.googleapis.com/tagmanager/v2/accounts/1/containers/2/workspaces/7';
const STATE_KEY = 'google:gtm.template:2:consent-mode';

const liveTemplate = (templateId: string, version = SHA): GtmTemplate => ({
  templateId,
  path: `accounts/1/containers/2/workspaces/7/templates/${templateId}`,
  name: 'Consent Mode (Google tags)',
  galleryReference: { host: 'github.com', owner: 'gtm-templates-simo-ahava', repository: 'consent-mode', version, galleryTemplateId: 'K8GSG' },
});

interface Live {
  templates?: GtmTemplate[];
  tags?: Record<string, unknown>[];
  triggers?: Record<string, unknown>[];
}

function fakeGoogle(live: Live): { request: (req: Request) => Promise<{ data: unknown }>; calls: Request[] } {
  const calls: Request[] = [];
  let nextId = 200;
  const request = async (req: Request) => {
    calls.push(req);
    const method = req.method ?? 'GET';
    if (method === 'GET' && req.url.endsWith('/workspaces')) return { data: { workspace: [{ workspaceId: '7' }] } };
    if (method === 'GET' && req.url === `${WS}/templates`) return { data: { template: live.templates ?? [] } };
    if (method === 'GET' && req.url === `${WS}/tags`) return { data: { tag: live.tags ?? [] } };
    if (method === 'GET' && req.url === `${WS}/triggers`) return { data: { trigger: live.triggers ?? [] } };
    if (method === 'POST' && req.url === `${WS}/templates:import_from_gallery`) return { data: liveTemplate('117') };
    if (method === 'POST' && req.url === `${WS}/triggers`) return { data: { ...(req.data as object), triggerId: String(nextId++) } };
    if (method === 'POST' && req.url === `${WS}/tags`) return { data: { ...(req.data as object), tagId: String(nextId++) } };
    return { data: {} };
  };
  return { request, calls };
}

const BASE = {
  version: 1,
  project: { name: 'test' },
  google: { gtm: { accountId: '1', containerId: '2' }, ga4: { propertyId: '5' } },
};

const TEMPLATES = {
  'consent-mode': {
    gallery: { owner: 'gtm-templates-simo-ahava', repository: 'consent-mode', version: SHA },
    acknowledgePermissions: true,
  },
};

const TAG = {
  type: 'template',
  template: 'consent-mode',
  parameter: [
    { type: 'template', key: 'wait_for_update', value: '500' },
    { type: 'template', key: 'command', value: 'default' },
  ],
  trigger: ['All Pages'],
};

const liveTag = (parameter: unknown[]) => ({
  tagId: '50',
  name: 'consent default',
  type: 'cvt_K8GSG',
  parameter,
  firingTriggerId: ['2147479553'],
  notes: buildOwnershipNotes('consent default'),
});

/** Runs `fn` in a temp project with `config` and optional state, with GoogleAuth answered by `live`. */
async function withProject<T>(
  t: TestContext,
  gtm: Record<string, unknown>,
  live: Live,
  fn: (ctx: { dir: string; calls: Request[]; opts: { config: string; autoApprove: boolean; verbose: false; quiet: false; format: 'text' } }) => Promise<T>,
  options: { state?: Record<string, string>; moved?: unknown[] } = {},
): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'gtm-templates-'));
  const file = join(dir, 'analytics.yaml');
  writeFileSync(file, JSON.stringify({ ...BASE, gtm, ...(options.moved ? { moved: options.moved } : {}) }));
  if (options.state) {
    mkdirSync(join(dir, '.analytics'));
    writeFileSync(join(dir, '.analytics', 'state.json'), JSON.stringify({ version: 1, resources: options.state }));
  }
  const google = fakeGoogle(live);
  t.mock.method(GoogleAuth.prototype, 'getClient', async () => google);
  t.mock.method(console, 'log', () => {});
  const cwd = process.cwd();
  const exitCode = process.exitCode;
  process.chdir(dir);
  try {
    return await fn({ dir, calls: google.calls, opts: { config: file, autoApprove: true, verbose: false, quiet: false, format: 'text' } });
  } finally {
    process.chdir(cwd);
    process.exitCode = exitCode;
  }
}

const plan = (opts: { config: string }) => computePlan({ ...opts, verbose: false, quiet: false, format: 'text' } as never, [SCOPES.gtmReadonly, SCOPES.ga4Readonly]);

const summary = (changes: Change[]) =>
  changes.map((c) => `${c.operation} ${c.operation === 'update' ? c.after.type : c.resource.type} ${c.operation === 'update' ? c.after.id : c.resource.id}`).sort();

const readStateFile = (dir: string) => JSON.parse(readFileSync(join(dir, '.analytics', 'state.json'), 'utf8')).resources;

test('plan with no state creates the template and the tag, and shows the tag by template key', async (t) => {
  await withProject(t, { templates: TEMPLATES, tags: { 'consent default': TAG } }, {}, async ({ opts }) => {
    const result = await plan(opts);
    assert.deepEqual(summary(result.changes), ['create gtm.tag consent default', 'create gtm.template consent-mode']);
    const tag = result.changes.find((c) => c.operation === 'create' && c.resource.type === 'gtm.tag');
    assert.equal((tag as { resource: { desiredState: { template: string; type: string } } }).resource.desiredState.template, 'consent-mode');
    assert.equal((tag as { resource: { desiredState: { type: string } } }).resource.desiredState.type, 'template');
  });
});

test('apply imports the template before creating its tag, types the tag cvt_<galleryTemplateId>, and records the templateId', async (t) => {
  await withProject(t, { templates: TEMPLATES, tags: { 'consent default': TAG } }, {}, async ({ opts, calls, dir }) => {
    await apply(opts);
    assert.equal(process.exitCode, undefined);
    const importIndex = calls.findIndex((c) => c.url.endsWith('/templates:import_from_gallery'));
    const tagIndex = calls.findIndex((c) => c.method === 'POST' && c.url === `${WS}/tags`);
    assert.ok(importIndex >= 0 && tagIndex > importIndex, 'template imported before the tag is created');
    assert.deepEqual(calls[importIndex].params, {
      galleryOwner: 'gtm-templates-simo-ahava',
      galleryRepository: 'consent-mode',
      gallerySha: SHA,
      acknowledgePermissions: true,
    });
    const tag = calls[tagIndex].data as Record<string, unknown>;
    assert.equal(tag.type, 'cvt_K8GSG');
    assert.deepEqual(tag.parameter, [
      { type: 'template', key: 'command', value: 'default' },
      { type: 'template', key: 'wait_for_update', value: '500' },
    ]);
    assert.deepEqual(readStateFile(dir), { [STATE_KEY]: '117' });
  });
});

test('a tag added later for an already-imported template uses the live galleryTemplateId and imports nothing', async (t) => {
  const live = { templates: [liveTemplate('117')] };
  await withProject(t, { templates: TEMPLATES, tags: { 'consent default': TAG } }, live, async ({ opts, calls }) => {
    await apply(opts);
    assert.ok(!calls.some((c) => c.url.endsWith(':import_from_gallery')));
    assert.equal((calls.find((c) => c.method === 'POST' && c.url === `${WS}/tags`)?.data as { type: string }).type, 'cvt_K8GSG');
  }, { state: { [STATE_KEY]: '117' } });
});

test('plan after apply has nothing to do, even when GTM lists the parameters in another order', async (t) => {
  const live = {
    templates: [liveTemplate('117')],
    tags: [liveTag([{ type: 'template', key: 'wait_for_update', value: '500' }, { type: 'template', key: 'command', value: 'default' }])],
  };
  await withProject(t, { templates: TEMPLATES, tags: { 'consent default': TAG } }, live, async ({ opts }) => {
    assert.deepEqual(summary((await plan(opts)).changes), []);
  }, { state: { [STATE_KEY]: '117' } });
});

test('a changed parameter value plans an update of the tag, and apply keeps the cvt_ type', async (t) => {
  const live = { templates: [liveTemplate('117')], tags: [liveTag([{ type: 'template', key: 'command', value: 'update' }])] };
  await withProject(t, { templates: TEMPLATES, tags: { 'consent default': TAG } }, live, async ({ opts, calls }) => {
    assert.deepEqual(summary((await plan(opts)).changes), ['update gtm.tag consent default']);
    await apply(opts);
    const put = calls.find((c) => c.method === 'PUT');
    assert.equal(put?.url, `${WS}/tags/50`);
    assert.equal((put?.data as { type: string }).type, 'cvt_K8GSG');
  }, { state: { [STATE_KEY]: '117' } });
});

test('plan refuses a changed version, saying to upgrade in the GTM UI', async (t) => {
  const live = { templates: [liveTemplate('117', OTHER_SHA)] };
  await withProject(t, { templates: TEMPLATES }, live, async ({ opts }) => {
    await assert.rejects(plan(opts), /changes version from f{40} to 2363063b[\s\S]*Upgrade the template in the GTM UI/);
  }, { state: { [STATE_KEY]: '117' } });
});

test('state that points at a template GTM no longer lists plans a create', async (t) => {
  await withProject(t, { templates: TEMPLATES }, { templates: [] }, async ({ opts }) => {
    assert.deepEqual(summary((await plan(opts)).changes), ['create gtm.template consent-mode']);
  }, { state: { [STATE_KEY]: '117' } });
});

test('a template nobody recorded is never planned for deletion', async (t) => {
  await withProject(t, {}, { templates: [liveTemplate('300')] }, async ({ opts }) => {
    assert.deepEqual(summary((await plan(opts)).changes), []);
  });
});

test('a cvt_ tag whose template is not tracked in state is not mapped to a guessed template', async (t) => {
  const live = { templates: [liveTemplate('117')], tags: [liveTag([])] };
  await withProject(t, { tags: {} }, live, async ({ opts }) => {
    await assert.rejects(plan(opts), /No reverse mapping for tag type "cvt_K8GSG"/);
  });
});

test('apply deletes the template after the tag that uses it, and forgets it in state', async (t) => {
  const live = { templates: [liveTemplate('117')], tags: [liveTag([{ type: 'template', key: 'command', value: 'default' }])] };
  await withProject(t, {}, live, async ({ opts, calls, dir }) => {
    await apply({ ...opts, allowDestroy: true } as never);
    assert.equal(process.exitCode, undefined);
    const deletes = calls.filter((c) => c.method === 'DELETE').map((c) => c.url);
    assert.deepEqual(deletes, [`${WS}/tags/50`, `${WS}/templates/117`]);
    assert.deepEqual(readStateFile(dir), {});
  }, { state: { [STATE_KEY]: '117' } });
});

test('moved: renaming a template key relabels state and touches nothing in GTM', async (t) => {
  const live = { templates: [liveTemplate('117')], tags: [liveTag([{ type: 'template', key: 'command', value: 'default' }])] };
  const config = {
    templates: { consent: TEMPLATES['consent-mode'] },
    tags: { 'consent default': { ...TAG, template: 'consent', parameter: [{ type: 'template', key: 'command', value: 'default' }] } },
  };
  const moved = [{ kind: 'gtm.template', from: 'consent-mode', to: 'consent' }];
  await withProject(t, config, live, async ({ opts, calls, dir }) => {
    const result = await plan(opts);
    assert.deepEqual(summary(result.changes), ['update gtm.template consent']);
    await apply(opts);
    assert.ok(!calls.some((c) => c.method === 'POST' && c.url.includes('/templates')));
    assert.ok(!calls.some((c) => c.method === 'DELETE' || c.method === 'PUT'));
    assert.deepEqual(readStateFile(dir), { 'google:gtm.template:2:consent': '117' });
  }, { state: { [STATE_KEY]: '117' }, moved });
});

test('an import GTM answers 404 explains that the sha must be listed in metadata.yaml', async () => {
  const auth = {
    request: async () => {
      throw Object.assign(new Error('Not found or permission denied'), {
        response: { status: 404, data: { error: { status: 'NOT_FOUND', message: 'Not found or permission denied.' } } },
      });
    },
  };
  const gtm = new GtmClient(auth as never, { accountId: '1', containerId: '2', workspaceId: '7' });
  await assert.rejects(
    gtm.importTemplateFromGallery('consent-mode', { owner: 'o', repository: 'r', version: SHA }),
    /listed in the repository's metadata\.yaml/,
  );
});

test('a tag switched to another template is updated before the old template is deleted', async (t) => {
  const other: GtmTemplate = {
    templateId: '118',
    path: 'accounts/1/containers/2/workspaces/7/templates/118',
    galleryReference: { owner: 'someone', repository: 'other', version: SHA, galleryTemplateId: 'ZZZZZ' },
  };
  const live = { templates: [liveTemplate('117'), other], tags: [liveTag([{ type: 'template', key: 'command', value: 'default' }])] };
  const config = {
    templates: { other: { gallery: { owner: 'someone', repository: 'other', version: SHA }, acknowledgePermissions: true } },
    tags: { 'consent default': { ...TAG, template: 'other' } },
  };
  const state = { [STATE_KEY]: '117', 'google:gtm.template:2:other': '118' };
  await withProject(t, config, live, async ({ opts, calls, dir }) => {
    await apply({ ...opts, allowDestroy: true } as never);
    const writes = calls.filter((c) => c.method === 'PUT' || c.method === 'DELETE').map((c) => `${c.method} ${c.url}`);
    assert.deepEqual(writes, [`PUT ${WS}/tags/50`, `DELETE ${WS}/templates/117`]);
    assert.equal((calls.find((c) => c.method === 'PUT')?.data as { type: string }).type, 'cvt_ZZZZZ');
    assert.deepEqual(readStateFile(dir), { 'google:gtm.template:2:other': '118' });
  }, { state });
});

test('a moved: rename is written before a tag created in the same apply that references the new name', async (t) => {
  const live: Live = { triggers: [{ triggerId: '30', name: 'old', type: 'pageview', notes: buildOwnershipNotes('old') }] };
  const gtm = {
    triggers: { new: { type: 'pageview' } },
    tags: { pixel: { type: 'customHtml', html: '<script></script>', trigger: ['new'], consent: { status: 'notNeeded' } } },
  };
  await withProject(t, gtm, live, async ({ opts, calls }) => {
    await apply(opts);
    const writes = calls.filter((c) => (c.method === 'PUT' || c.method === 'POST') && !c.url.endsWith(':sync')).map((c) => `${c.method} ${c.url.replace(WS, '')}`);
    assert.deepEqual(writes, ['PUT /triggers/30', 'POST /tags']);
    const tag = calls.find((c) => c.method === 'POST' && c.url === `${WS}/tags`)!.data as { firingTriggerId: string[] };
    assert.deepEqual(tag.firingTriggerId, ['30']);
  }, { moved: [{ kind: 'gtm.trigger', from: 'old', to: 'new' }] });
});

test('one key can own a template instance in each workspace: import adds its id, read matches any, delete removes only its own', async (t) => {
  // Another workspace already imported this key as template 90; this workspace has none yet.
  await withProject(t, { templates: TEMPLATES }, {}, async ({ opts, dir }) => {
    await apply(opts);
    assert.equal(readStateFile(dir)[STATE_KEY], '90 117');
  }, { state: { [STATE_KEY]: '90' } });

  await withProject(t, { templates: TEMPLATES }, { templates: [liveTemplate('117')] }, async ({ opts }) => {
    assert.deepEqual((await plan(opts)).changes, []);
  }, { state: { [STATE_KEY]: '90 117' } });

  await withProject(t, {}, { templates: [liveTemplate('117')] }, async ({ opts, dir }) => {
    await apply({ ...opts, allowDestroy: true } as never);
    assert.equal(readStateFile(dir)[STATE_KEY], '90');
  }, { state: { [STATE_KEY]: '90 117' } });
});
