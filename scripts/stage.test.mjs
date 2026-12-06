import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stageOf, versionOf } from './stage.mjs';

test('main is the real site', () => assert.equal(stageOf('main', ''), ''));
test('other branches are staging', () => {
  assert.equal(stageOf('staging', ''), 'Staging');
  assert.equal(stageOf('claude/some-branch', undefined), 'Staging');
});
test('an unknown branch is never marked', () => {
  assert.equal(stageOf('', ''), '');
  assert.equal(stageOf('HEAD', ''), '');
});
test('the STAGE variable wins', () => {
  assert.equal(stageOf('main', 'Preview'), 'Preview');
  assert.equal(stageOf('staging', 'production'), '');
});
test('version leaves out what is not known', () => {
  assert.equal(versionOf({ number: 4, date: '2026-12-06', sha: 'abc1234' }), 'v4 · 2026-12-06 · abc1234');
  assert.equal(versionOf({ number: 0, date: '2026-12-06', sha: '' }), '2026-12-06');
});
