import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AVAILABILITY_OPTIONS,
  INVITE_PASSWORD_MIN_LENGTH,
  formatProfileName,
  normalizeAvailability,
  normalizeDepartment,
  normalizeName,
  profileInitials,
  validatePasswordPair,
} from '../js/profile.js';

test('availability options are free, busy, away', () => {
  assert.deepEqual([...AVAILABILITY_OPTIONS], ['free', 'busy', 'away']);
});

test('normalizeName trims and caps length', () => {
  assert.equal(normalizeName('  Ada  '), 'Ada');
  assert.equal(normalizeName('x'.repeat(80)).length, 60);
});

test('normalizeDepartment caps at 120', () => {
  assert.equal(normalizeDepartment('x'.repeat(200)).length, 120);
});

test('normalizeAvailability defaults unknown values to free', () => {
  assert.equal(normalizeAvailability('BUSY'), 'busy');
  assert.equal(normalizeAvailability('nope'), 'free');
});

test('formatProfileName prefers full name then email local-part', () => {
  assert.equal(formatProfileName({ firstName: 'Ada', lastName: 'Lovelace', email: 'a@x.edu' }), 'Ada Lovelace');
  assert.equal(formatProfileName({ firstName: '', lastName: '', email: 'lab.user@nau.edu' }), 'Lab User');
  assert.equal(formatProfileName({}, 'solo@nau.edu'), 'Solo');
  assert.equal(profileInitials({ firstName: 'Ada', lastName: 'Lovelace' }), 'AL');
  assert.equal(profileInitials({}, 'lab.user@nau.edu'), 'LU');
});

test('validatePasswordPair requires eight matching characters', () => {
  assert.equal(INVITE_PASSWORD_MIN_LENGTH, 8);
  assert.deepEqual(validatePasswordPair('short', 'short'), {
    ok: false,
    reason: 'Use at least 8 characters.',
  });
  assert.deepEqual(validatePasswordPair('long-enough', 'different'), {
    ok: false,
    reason: 'Passwords do not match.',
  });
  assert.deepEqual(validatePasswordPair('long-enough', 'long-enough'), {
    ok: true,
    reason: '',
  });
});
