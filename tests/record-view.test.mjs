import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DOCUMENT_FIELDS,
  getVisibleSections,
} from '../js/workspace-schema.js';

test('document details omit internal document identifiers', () => {
  assert.deepEqual(
    DOCUMENT_FIELDS.map((field) => field.path),
    ['document_type', 'document_url', 'updated_at']
  );
});

test('financial details are absent from a viewer record', () => {
  const sections = getVisibleSections('equipment', { financialRead: false });

  assert.equal(sections.some((section) => section.title === 'Financial'), false);
});

test('embedded cost fields are absent while inventory quantities remain visible', () => {
  const accessoryFields = getVisibleSections('accessory', { financialRead: false })
    .flatMap((section) => section.fields.map((field) => field.path));
  const consumableFields = getVisibleSections('consumable', { financialRead: false })
    .flatMap((section) => section.fields.map((field) => field.path));

  assert.equal(accessoryFields.includes('unit_cost'), false);
  assert.equal(accessoryFields.includes('quantity_on_hand'), true);
  assert.equal(consumableFields.includes('total_cost'), false);
  assert.equal(consumableFields.includes('minimum_required_quantity'), true);
});

test('financial details remain available to authorized roles', () => {
  const sections = getVisibleSections('equipment', { financialRead: true });

  assert.equal(sections.some((section) => section.title === 'Financial'), true);
});
