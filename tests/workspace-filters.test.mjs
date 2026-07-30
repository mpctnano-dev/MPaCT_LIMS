import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  filterRecords,
  distinctValues,
  getCategorySchema,
} from '../js/workspace-schema.js';

const equipment = getCategorySchema('equipment');
const consumable = getCategorySchema('consumable');
const inventoryJs = await readFile(new URL('../js/inventory.js', import.meta.url), 'utf8');

const equipmentRecords = [
  { equipment_name: 'Microscope', status: 'Operational', current_physical_location: 'Lab A' },
  { equipment_name: 'Spinner', status: 'Out of Service', current_physical_location: 'Lab B' },
  { equipment_name: 'Oven', status: 'Operational', current_physical_location: 'Lab A' },
];

test('no filters returns every record', () => {
  assert.equal(filterRecords(equipmentRecords, {}, equipment).length, 3);
});

test('location filter uses the category location path', () => {
  const result = filterRecords(equipmentRecords, { location: 'Lab A' }, equipment);
  assert.deepEqual(result.map((r) => r.equipment_name), ['Microscope', 'Oven']);
});

test('availability filter matches the status path', () => {
  const result = filterRecords(equipmentRecords, { status: 'Out of Service' }, equipment);
  assert.deepEqual(result.map((r) => r.equipment_name), ['Spinner']);
});

test('location and availability combine with AND', () => {
  const result = filterRecords(equipmentRecords, { location: 'Lab A', status: 'Operational' }, equipment);
  assert.deepEqual(result.map((r) => r.equipment_name), ['Microscope', 'Oven']);
});

test('query still matches across all fields, case-insensitively', () => {
  const result = filterRecords(equipmentRecords, { query: 'spinner' }, equipment);
  assert.deepEqual(result.map((r) => r.equipment_name), ['Spinner']);
});

test('query matches record values without matching field names', () => {
  const records = [
    { accessory_name: 'Vacuum pump', item_link_url: null },
    { accessory_name: 'TEM sample holder', item_link_url: null },
  ];

  const result = filterRecords(
    records,
    { query: 'tem' },
    getCategorySchema('accessory')
  );
  assert.deepEqual(result.map((record) => record.accessory_name), ['TEM sample holder']);
});

test('query and filters compose', () => {
  const result = filterRecords(equipmentRecords, { location: 'Lab A', query: 'oven' }, equipment);
  assert.deepEqual(result.map((r) => r.equipment_name), ['Oven']);
});

test('consumables filter on storage_location, not current_physical_location', () => {
  const consumables = [
    { name: 'Wafers', status: 'In stock', storage_location: 'Cabinet 1', current_physical_location: 'ignored' },
    { name: 'Gloves', status: 'In stock', storage_location: 'Cabinet 2' },
  ];
  const result = filterRecords(consumables, { location: 'Cabinet 1' }, consumable);
  assert.deepEqual(result.map((r) => r.name), ['Wafers']);
});

test('distinctValues dedupes, drops blanks, and sorts', () => {
  const records = [
    { current_physical_location: 'Lab B' },
    { current_physical_location: 'Lab A' },
    { current_physical_location: 'Lab A' },
    { current_physical_location: '' },
    { current_physical_location: null },
    {},
  ];
  assert.deepEqual(distinctValues(records, 'current_physical_location'), ['Lab A', 'Lab B']);
});

test('category changes preserve the global search and reset category-specific filters', () => {
  const switchCategory = inventoryJs.match(
    /function switchCategory\(category\) \{[\s\S]*?\n\}/
  )?.[0];

  assert.ok(switchCategory, 'switchCategory should remain directly testable');
  assert.doesNotMatch(switchCategory, /state\.query\s*=/);
  assert.doesNotMatch(switchCategory, /searchInput\.value\s*=/);
  assert.match(switchCategory, /state\.filters = \{ location: '', status: '' \}/);
});
