import test from 'node:test';
import assert from 'node:assert/strict';
import { configFields, collectionWithAdded, collectionWithRemoved } from '../entry/src/main/ets/logic/HarnessSchema.ts';

const ns = {
  ns: 'x', autoGenerate: true, revision: 1, applies: 'live', secrets: [{ path: ['token'], set: true }],
  schema: { type: 'object', dict: {
    mode: { type: 'union', list: [
      { type: 'object', dict: { kind: { type: 'const', value: 'a' }, path: { type: 'string' } } },
      { type: 'object', dict: { kind: { type: 'const', value: 'b' }, url: { type: 'string' } } },
    ] },
    ports: { type: 'array', inner: { type: 'number' } },
    token: { type: 'string' },
    flag: { type: 'boolean' },
    level: { type: 'union', list: [{ type: 'const', value: 'low' }, { type: 'const', value: 'high' }] },
    labels: { type: 'dict', inner: { type: 'string' } },
  } },
  value: { mode: { kind: 'b', url: 'u' }, ports: [9], flag: true, level: 'low', labels: { a: '1' } },
};

test('union branches, collection and secret fields classify', () => {
  const fields = configFields(ns);
  assert.equal(fields.find((f) => f.path.join('.') === 'mode').kind, 'union');
  assert.equal(fields.find((f) => f.path.join('.') === 'token').secret, true);
  assert.equal(fields.find((f) => f.path.join('.') === 'flag').kind, 'boolean');
  const ports = fields.find((f) => f.kind === 'collection');
  assert.deepEqual(collectionWithAdded(ports, [9]), [9, 0]);
  assert.deepEqual(collectionWithRemoved(ports, [9, 8], '0'), [8]);
  const level = fields.find((f) => f.path.join('.') === 'level');
  assert.deepEqual(level.choices, ['low', 'high']);
  const labels = fields.find((f) => f.path.join('.') === 'labels');
  assert.equal(labels.collection.type, 'dict');
  assert.deepEqual(collectionWithAdded(labels, { a: '1' }, 'b'), { a: '1', b: '' });
});
