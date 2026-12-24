import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkMovedTargets, relabelMoved, type MovedFrom } from './moved.js';
import { diff } from './diff.js';
import type { Resource } from './resource.js';

const tag = (id: string, desiredState: unknown = { type: 'customHtml', html: '<p>' }): Resource => ({ id, type: 'gtm.tag', provider: 'google', desiredState });

test('relabelMoved gives the live resource its new id and records the old one', () => {
  const movedFrom: MovedFrom = new Map();
  const relabeled = relabelMoved([tag('old'), tag('other')], [{ kind: 'gtm.tag', from: 'old', to: 'new' }], movedFrom);
  assert.deepEqual(relabeled.map((r) => r.id), ['new', 'other']);
  assert.deepEqual([...movedFrom], [['gtm.tag:new', 'old']]);
});

test('relabelMoved leaves other kinds with the same id alone', () => {
  const trigger: Resource = { id: 'old', type: 'gtm.trigger', provider: 'google', desiredState: {} };
  const movedFrom: MovedFrom = new Map();
  assert.deepEqual(relabelMoved([trigger], [{ kind: 'gtm.tag', from: 'old', to: 'new' }], movedFrom), [trigger]);
  assert.equal(movedFrom.size, 0);
});

test('relabelMoved is a no-op once the rename has been applied', () => {
  const movedFrom: MovedFrom = new Map();
  assert.deepEqual(relabelMoved([tag('new')], [{ kind: 'gtm.tag', from: 'old', to: 'new' }], movedFrom).map((r) => r.id), ['new']);
  assert.equal(movedFrom.size, 0);
});

test('relabelMoved refuses when both the old and the new id exist live', () => {
  assert.throws(() => relabelMoved([tag('old'), tag('new')], [{ kind: 'gtm.tag', from: 'old', to: 'new' }], new Map()), /both exist live/);
});

test('a renamed resource plans an update carrying movedFrom, even when nothing else changed', () => {
  const movedFrom: MovedFrom = new Map();
  const remote = relabelMoved([tag('old')], [{ kind: 'gtm.tag', from: 'old', to: 'new' }], movedFrom);
  const changes = diff([tag('new')], remote, movedFrom);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].operation, 'update');
  assert.equal(changes[0].operation === 'update' && changes[0].movedFrom, 'old');
});

test('without a moved entry a rename is a delete and a create', () => {
  const ops = diff([tag('new')], [tag('old')]).map((c) => c.operation).sort();
  assert.deepEqual(ops, ['create', 'delete']);
});

test('checkMovedTargets requires the new id declared and the old one gone', () => {
  const moves = [{ kind: 'gtm.tag' as const, from: 'old', to: 'new' }];
  assert.doesNotThrow(() => checkMovedTargets(moves, [tag('new')]));
  assert.throws(() => checkMovedTargets(moves, []), /is not declared/);
  assert.throws(() => checkMovedTargets(moves, [tag('new'), tag('old')]), /still declared/);
  assert.doesNotThrow(() => checkMovedTargets(undefined, []));
});
