import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildServiceRecordPatch,
  combineDowntime,
  splitDowntime,
} from '../js/inventory-editor.js';
import { formatDowntime } from '../js/record-fields.js';

const requiredValues = {
  date_service_performed: '2026-05-01',
  service_type_code: 'repair',
};

const storedRecord = {
  date_service_performed: '2026-05-01',
  service_type_code: 'repair',
  work_order_id: 'WO-1',
  vendor_id: 5,
  performed_by_staff_id: 4,
  downtime_minutes: 120,
  cost_of_service: 250,
  parts_used_replaced: 'Objective lens',
  notes_brief_resolution: 'Replaced the lens.',
  link_to_full_service_report: 'https://example.org/report.pdf',
};

function valuesFrom(record, overrides = {}) {
  return {
    ...Object.fromEntries(Object.entries(record).map(([key, value]) => [key, String(value)])),
    ...overrides,
  };
}

test('splits stored minutes into the largest whole unit', () => {
  assert.deepEqual(splitDowntime(90), { amount: 90, unitMinutes: 1 });
  assert.deepEqual(splitDowntime(120), { amount: 2, unitMinutes: 60 });
  assert.deepEqual(splitDowntime(2880), { amount: 2, unitMinutes: 1440 });
  assert.deepEqual(splitDowntime(0), { amount: 0, unitMinutes: 1 });
});

test('reports an empty downtime amount when nothing is stored', () => {
  assert.deepEqual(splitDowntime(null), { amount: null, unitMinutes: 1 });
  assert.deepEqual(splitDowntime(''), { amount: null, unitMinutes: 1 });
  assert.deepEqual(splitDowntime(-30), { amount: null, unitMinutes: 1 });
});

test('combines an amount and unit back into minutes', () => {
  assert.equal(combineDowntime('3', '60'), 180);
  assert.equal(combineDowntime('2', '1440'), 2880);
  assert.equal(combineDowntime('', '60'), '');
  assert.equal(combineDowntime('   ', '60'), '');
});

test('rejects a downtime that is negative or not whole minutes', () => {
  assert.throws(() => combineDowntime('-1', '60'), /zero or greater/);
  assert.throws(() => combineDowntime('abc', '60'), /zero or greater/);
  assert.throws(() => combineDowntime('1.5', '1'), /whole number of minutes/);
});

test('reads stored minutes back as days, hours and minutes', () => {
  assert.equal(formatDowntime(0), '0 minutes');
  assert.equal(formatDowntime(1), '1 minute');
  assert.equal(formatDowntime(90), '1 hour 30 minutes');
  assert.equal(formatDowntime(1440), '1 day');
  assert.equal(formatDowntime(2941), '2 days 1 hour 1 minute');
});

test('leaves an unusable downtime value as it was stored', () => {
  assert.equal(formatDowntime('n/a'), 'n/a');
  assert.equal(formatDowntime(-5), '-5');
});

test('creates a patch holding only the values that were filled in', () => {
  const patch = buildServiceRecordPatch(valuesFrom(requiredValues));
  assert.deepEqual(patch, {
    date_service_performed: '2026-05-01',
    service_type_code: 'repair',
  });
});

test('creates a patch with typed values for numeric and relation fields', () => {
  const patch = buildServiceRecordPatch(valuesFrom(storedRecord));
  assert.equal(patch.vendor_id, 5);
  assert.equal(patch.performed_by_staff_id, 4);
  assert.equal(patch.downtime_minutes, 120);
  assert.equal(patch.cost_of_service, 250);
});

test('requires the service date and service type', () => {
  assert.throws(
    () => buildServiceRecordPatch({ ...valuesFrom(requiredValues), date_service_performed: '' }),
    /Service date is required/
  );
  assert.throws(
    () => buildServiceRecordPatch({ ...valuesFrom(requiredValues), service_type_code: '  ' }),
    /Service type is required/
  );
});

test('rejects a service report link that is not https', () => {
  const values = valuesFrom(requiredValues, { link_to_full_service_report: 'http://example.org/r.pdf' });
  assert.throws(() => buildServiceRecordPatch(values), /must be an https URL/);
  assert.throws(
    () => buildServiceRecordPatch(valuesFrom(requiredValues, { link_to_full_service_report: 'example.org' })),
    /must be an https URL/
  );
});

test('rejects values longer than the database allows', () => {
  const values = valuesFrom(requiredValues, { work_order_id: 'W'.repeat(101) });
  assert.throws(() => buildServiceRecordPatch(values), /100 characters or fewer/);
});

test('rejects a negative cost of service', () => {
  const values = valuesFrom(requiredValues, { cost_of_service: '-5' });
  assert.throws(() => buildServiceRecordPatch(values), /must be 0 or greater/);
});

test('edits send only the fields that changed', () => {
  const patch = buildServiceRecordPatch(
    valuesFrom(storedRecord, { notes_brief_resolution: 'Replaced the lens and recalibrated.' }),
    storedRecord
  );
  assert.deepEqual(patch, { notes_brief_resolution: 'Replaced the lens and recalibrated.' });
});

test('edits send an empty patch when nothing changed', () => {
  assert.deepEqual(buildServiceRecordPatch(valuesFrom(storedRecord), storedRecord), {});
});

test('edits send null when a field is cleared', () => {
  const patch = buildServiceRecordPatch(valuesFrom(storedRecord, { work_order_id: '' }), storedRecord);
  assert.deepEqual(patch, { work_order_id: null });
});

test('a service date below the floor is rejected', () => {
  assert.throws(
    () => buildServiceRecordPatch(valuesFrom(storedRecord, { date_service_performed: '1298-02-21' })),
    /Service date must be on or after 1 January 1900/
  );
  assert.throws(
    () => buildServiceRecordPatch(valuesFrom(storedRecord, { date_service_performed: '0112-02-21' })),
    /Service date must be on or after 1 January 1900/
  );
});

test('the floor date itself is accepted', () => {
  const patch = buildServiceRecordPatch(valuesFrom(storedRecord, { date_service_performed: '1900-01-01' }));
  assert.equal(patch.date_service_performed, '1900-01-01');
});

test('a future service date is rejected', () => {
  const tomorrow = new Date(Date.now() + 86400000).toLocaleDateString('en-CA');
  assert.throws(
    () => buildServiceRecordPatch(valuesFrom(storedRecord, { date_service_performed: tomorrow })),
    /Service date cannot be in the future/
  );
});

test('today is accepted', () => {
  const today = new Date().toLocaleDateString('en-CA');
  const patch = buildServiceRecordPatch(valuesFrom(storedRecord, { date_service_performed: today }));
  assert.equal(patch.date_service_performed, today);
});
