import assert from 'node:assert/strict';
import test from 'node:test';

import { DOCUMENT_FIELDS } from '../js/workspace-schema.js';

test('document details omit internal document identifiers', () => {
  assert.deepEqual(
    DOCUMENT_FIELDS.map((field) => field.path),
    ['document_type', 'document_url', 'updated_at']
  );
});
