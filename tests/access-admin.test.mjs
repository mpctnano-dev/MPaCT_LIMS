import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ROLE_OPTIONS,
  canChangeRole,
  canInvite,
  canRemoveUser,
  canResendInvite,
  canSetActive,
  formatUserName,
  sortUsers,
} from '../js/access-admin.js';

test('ROLE_OPTIONS are exactly the three roles in rank order', () => {
  assert.deepEqual([...ROLE_OPTIONS], ['admin', 'editor', 'viewer']);
});

test('formatUserName prefers full name and falls back to email local-part', () => {
  assert.equal(
    formatUserName({ first_name: 'Jane', last_name: 'Doe', email: 'j@x.edu' }),
    'Jane Doe'
  );
  assert.equal(
    formatUserName({ first_name: '', last_name: '', email: 'j@x.edu' }),
    'J'
  );
  assert.equal(
    formatUserName({ first_name: '', last_name: '', email: 'lab.user@nau.edu' }),
    'Lab User'
  );
});

test('sortUsers puts the current user first, then alphabetical by name', () => {
  const users = [
    { id: '3', first_name: 'Zoe', last_name: '', email: 'z@x.edu' },
    { id: '1', first_name: 'Me', last_name: '', email: 'me@x.edu' },
    { id: '2', first_name: 'Amy', last_name: '', email: 'a@x.edu' },
  ];
  assert.deepEqual(sortUsers(users, '1').map((user) => user.id), ['1', '2', '3']);
});

test('canChangeRole blocks self-demotion out of admin', () => {
  assert.equal(canChangeRole({ id: '1', role: 'admin' }, 'editor', '1').ok, false);
  assert.equal(canChangeRole({ id: '1', role: 'admin' }, 'admin', '1').ok, true);
  assert.equal(canChangeRole({ id: '2', role: 'admin' }, 'viewer', '1').ok, true);
});

test('canSetActive blocks self-revoke', () => {
  assert.equal(canSetActive({ id: '1' }, false, '1').ok, false);
  assert.equal(canSetActive({ id: '1' }, true, '1').ok, true);
  assert.equal(canSetActive({ id: '2' }, false, '1').ok, true);
});

test('canResendInvite only allows pending invitations', () => {
  assert.equal(canResendInvite({ confirmed: false }).ok, true);
  assert.equal(canResendInvite({ confirmed: true }).ok, false);
});

test('canRemoveUser blocks removing the signed-in administrator', () => {
  assert.equal(canRemoveUser({ id: '1' }, '1').ok, false);
  assert.equal(canRemoveUser({ id: '2' }, '1').ok, true);
});

test('canInvite requires email and role', () => {
  assert.equal(canInvite('bad', 'viewer').ok, false);
  assert.equal(canInvite('lab@nau.edu', 'owner').ok, false);
  assert.equal(canInvite('lab@nau.edu', 'viewer').ok, true);
  assert.equal(canInvite('lab@nau.edu', 'viewer').email, 'lab@nau.edu');
});
