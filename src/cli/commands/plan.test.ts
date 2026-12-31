import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { GoogleAuth } from 'google-auth-library';
import { computePlan, buildPlanJson, buildPlanMarkdown, planJsonWithBuiltIns, planMarkdownWithBuiltIns, checkAudienceImmutableFields, checkUndeletableKeyEvents, type PlanResult } from './plan.js';
import type { Change } from '../../core/resource.js';
import type { Ga4SettingsDiff } from '../../providers/google/ga4/settings.js';

function resultWith(changes: Change[], ga4Settings: Ga4SettingsDiff = {}): PlanResult {
  const counts = { create: 0, update: 0, delete: 0 };
  for (const change of changes) counts[change.operation]++;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { changes, counts, builtInVariablesToEnable: [], ga4Settings } as any as PlanResult;
}

const createTrigger: Change = {
  operation: 'create',
  resource: { id: 'generate_lead', type: 'gtm.trigger', provider: 'google', desiredState: {} },
};
const deleteDimension: Change = {
  operation: 'delete',
  resource: { id: 'lead_type', type: 'ga4.dimension', provider: 'google', desiredState: {} },
};

test('checkAudienceImmutableFields is a no-op when only displayName/description-equivalent fields change', () => {
  const change: Change = {
    operation: 'update',
    before: { id: 'a', type: 'ga4.audience', provider: 'google', desiredState: { description: 'old', membershipDurationDays: 30, filterClauses: [1] } },
    after: { id: 'a', type: 'ga4.audience', provider: 'google', desiredState: { description: 'new', membershipDurationDays: 30, filterClauses: [1] } },
  };
  assert.doesNotThrow(() => checkAudienceImmutableFields([change]));
});

test('checkAudienceImmutableFields throws naming the field when filterClauses changes on an existing audience', () => {
  const change: Change = {
    operation: 'update',
    before: { id: 'a', type: 'ga4.audience', provider: 'google', desiredState: { membershipDurationDays: 30, filterClauses: [1] } },
    after: { id: 'a', type: 'ga4.audience', provider: 'google', desiredState: { membershipDurationDays: 30, filterClauses: [2] } },
  };
  assert.throws(() => checkAudienceImmutableFields([change]), /ga4\.audiences\.a changes filterClauses/);
});

test('checkAudienceImmutableFields ignores create/delete and non-audience updates', () => {
  const audienceCreate: Change = { operation: 'create', resource: { id: 'a', type: 'ga4.audience', provider: 'google', desiredState: {} } };
  const dimensionUpdate: Change = {
    operation: 'update',
    before: { id: 'd', type: 'ga4.dimension', provider: 'google', desiredState: { scope: 'event', parameter: 'x' } },
    after: { id: 'd', type: 'ga4.dimension', provider: 'google', desiredState: { scope: 'user', parameter: 'x' } },
  };
  assert.doesNotThrow(() => checkAudienceImmutableFields([audienceCreate, dimensionUpdate, deleteDimension]));
});

test('buildPlanJson reports hasChanges, counts, and a flat change list', () => {
  const json = buildPlanJson(resultWith([createTrigger, deleteDimension]));

  assert.deepEqual(json, {
    hasChanges: true,
    counts: { create: 1, update: 0, delete: 1 },
    changes: [
      { operation: 'create', type: 'gtm.trigger', id: 'generate_lead' },
      { operation: 'delete', type: 'ga4.dimension', id: 'lead_type' },
    ],
  });
});

test('buildPlanJson lists the changed fields of an update, and only those', () => {
  const update: Change = {
    operation: 'update',
    before: { id: 'pixel', type: 'gtm.tag', provider: 'google', desiredState: { type: 'html', html: 'a', folder: 'ads' } },
    after: { id: 'pixel', type: 'gtm.tag', provider: 'google', desiredState: { type: 'html', html: 'b', paused: true } },
  };

  // Through JSON, as a consumer reads it: a side without a value is absent.
  assert.deepEqual(JSON.parse(JSON.stringify(buildPlanJson(resultWith([update])))).changes, [
    {
      operation: 'update',
      type: 'gtm.tag',
      id: 'pixel',
      fields: [
        { field: 'html', before: 'a', after: 'b' },
        { field: 'folder', before: 'ads' },
        { field: 'paused', after: true },
      ],
    },
  ]);
});

test('buildPlanJson leaves fields out of an update that only renames', () => {
  const state = { scope: 'event', parameter: 'x' };
  const rename: Change = {
    operation: 'update',
    movedFrom: 'old',
    before: { id: 'new', type: 'ga4.dimension', provider: 'google', desiredState: state },
    after: { id: 'new', type: 'ga4.dimension', provider: 'google', desiredState: { ...state } },
  };

  assert.deepEqual(buildPlanJson(resultWith([rename])).changes, [{ operation: 'update', type: 'ga4.dimension', id: 'new', movedFrom: 'old' }]);
});

test('buildPlanJson reports hasChanges: false with an empty change list', () => {
  assert.deepEqual(buildPlanJson(resultWith([])), { hasChanges: false, counts: { create: 0, update: 0, delete: 0 }, changes: [] });
});

test('buildPlanMarkdown renders a counts line and one table row per change', () => {
  const markdown = buildPlanMarkdown(resultWith([createTrigger, deleteDimension]));

  assert.match(markdown, /1 to create, 0 to update, 1 to delete/);
  assert.match(markdown, /\| \+ create \| trigger \| `generate_lead` \|/);
  assert.match(markdown, /\| - delete \| custom dimension \| `lead_type` \|/);
});

test('buildPlanMarkdown reports no changes without a table', () => {
  assert.equal(buildPlanMarkdown(resultWith([])), '**GTM as Code**: no changes.');
});

test('planJsonWithBuiltIns adds a ga4Settings key only when a setting actually differs', () => {
  const dataRetention = { patch: { eventDataRetention: 'FOURTEEN_MONTHS' }, updateMask: ['eventDataRetention'] };
  const json = planJsonWithBuiltIns(resultWith([], { dataRetention }));
  assert.deepEqual(json.ga4Settings, { dataRetention });
  assert.equal(planJsonWithBuiltIns(resultWith([])).ga4Settings, undefined);
});

test('planMarkdownWithBuiltIns lists each GA4 setting that changed', () => {
  const markdown = planMarkdownWithBuiltIns(
    resultWith([], {
      dataRetention: { patch: { eventDataRetention: 'FOURTEEN_MONTHS' }, updateMask: ['eventDataRetention'] },
      googleSignals: { patch: { state: 'GOOGLE_SIGNALS_DISABLED' }, updateMask: ['state'] },
    }),
  );
  assert.match(markdown, /GA4 settings to update: dataRetention → FOURTEEN_MONTHS, googleSignals → GOOGLE_SIGNALS_DISABLED/);
});

const deletePurchaseKeyEvent: Change = {
  operation: 'delete',
  resource: { id: 'purchase', type: 'ga4.keyEvent', provider: 'google', desiredState: {} },
};

test('checkUndeletableKeyEvents throws naming a key event GA4 reports as not deletable', () => {
  assert.throws(
    () => checkUndeletableKeyEvents([deletePurchaseKeyEvent], new Set(['purchase'])),
    /ga4\.keyEvents\.purchase is a key event GA4 reports as not deletable/,
  );
});

test('checkUndeletableKeyEvents allows deleting a custom key event', () => {
  assert.doesNotThrow(() => checkUndeletableKeyEvents([deletePurchaseKeyEvent], new Set(['generate_lead'])));
});

test('checkUndeletableKeyEvents ignores non-delete changes and other kinds', () => {
  const update: Change = {
    operation: 'update',
    before: { id: 'purchase', type: 'ga4.keyEvent', provider: 'google', desiredState: {} },
    after: { id: 'purchase', type: 'ga4.keyEvent', provider: 'google', desiredState: { protected: true } },
  };
  assert.doesNotThrow(() => checkUndeletableKeyEvents([update, deleteDimension], new Set(['purchase', 'lead_type'])));
});

test('settings-only and built-in-only plans agree across JSON, Markdown and change detection', () => {
  const settings = resultWith([], { dataRetention: { patch: { eventDataRetention: 'FOURTEEN_MONTHS' }, updateMask: ['eventDataRetention'] } });
  const builtins = { ...resultWith([]), builtInVariablesToEnable: ['clickId'] };
  for (const result of [settings, builtins]) {
    assert.equal(planJsonWithBuiltIns(result).hasChanges, true);
    assert.doesNotMatch(planMarkdownWithBuiltIns(result), /no changes/i);
  }
  assert.equal(planJsonWithBuiltIns(resultWith([], { streamName: 'properties/1/dataStreams/2' })).hasChanges, false);
});

test('computePlan reads Google in two round trips: stream and workspace, then every listing and setting', async (t) => {
  const stream = { name: 'properties/5/dataStreams/9', type: 'WEB_DATA_STREAM', webStreamData: { defaultUri: 'https://example.com' } };
  const waves: string[][] = [];
  // Requests sent before any answer arrives share a wave.
  let open: string[] | undefined;
  const request = async ({ url }: { url: string }) => {
    if (!open) {
      waves.push((open = []));
      setTimeout(() => (open = undefined), 20);
    }
    open.push(url.slice(url.lastIndexOf('/') + 1));
    await new Promise((resolve) => setTimeout(resolve, 40));
    if (url.endsWith('/workspaces')) return { data: { workspace: [{ workspaceId: '7' }] } };
    if (url.endsWith('/dataStreams')) return { data: { dataStreams: [stream] } };
    return { data: {} };
  };
  t.mock.method(GoogleAuth.prototype, 'getClient', async () => ({ request }));

  const file = join(mkdtempSync(join(tmpdir(), 'gtm-plan-')), 'analytics.yaml');
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      project: { name: 'test' },
      google: { gtm: { accountId: '1', containerId: '2' }, ga4: { propertyId: '5' } },
      ga4: {
        streamWebsiteUrl: 'https://example.com',
        dataRetention: 'FOURTEEN_MONTHS',
        googleSignals: 'GOOGLE_SIGNALS_ENABLED',
        enhancedMeasurement: { scrollsEnabled: true },
      },
    }),
  );

  await computePlan({ config: file, verbose: false, quiet: false, format: 'text' }, []);

  assert.equal(waves.length, 2, JSON.stringify(waves));
  assert.deepEqual(waves[0].sort(), ['dataStreams', 'workspaces']);
  // 7 GTM listings, 9 GA4 listings, 3 settings.
  assert.equal(waves[1].length, 19);
});
