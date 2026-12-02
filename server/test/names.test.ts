import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickDisplayName } from '../src/services/names';

test('name uses the profile name first', () => {
  assert.equal(pickDisplayName('Sam', 'Samuel', 'sam@x.com'), 'Sam');
});
test('name falls back to the sign-in name when there is no profile name', () => {
  assert.equal(pickDisplayName(undefined, 'Samuel J', 'sam@x.com'), 'Samuel J');
  assert.equal(pickDisplayName('  ', 'Samuel J', 'sam@x.com'), 'Samuel J');
});
test('name falls back to the email handle, then Player', () => {
  assert.equal(pickDisplayName(undefined, null, 'hooper12@gatech.edu'), 'hooper12');
  assert.equal(pickDisplayName(undefined, undefined, undefined), 'Player');
});
