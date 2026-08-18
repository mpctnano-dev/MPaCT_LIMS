import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  buildInventoryPatch,
  getEditorSections,
} from '../js/inventory-editor.js';
import {
  CATEGORY_ORDER,
  getCategorySchema,
} from '../js/workspace-schema.js';
import { validateWorkspace } from '../js/workspace-contract.js';

const migrationsDir = new URL('../supabase/migrations/', import.meta.url);
const softwareMigrationFiles = (await readdir(migrationsDir))
  .filter((name) => name.endsWith('.sql') && name.includes('software'))
  .sort();
const migration = (
  await Promise.all(softwareMigrationFiles.map((name) => (
    readFile(new URL(name, migrationsDir), 'utf8')
  )))
).join('\n');
const inventoryHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const inventoryJs = await readFile(new URL('../js/inventory.js', import.meta.url), 'utf8');
const storage = await readFile(new URL('../js/storage.js', import.meta.url), 'utf8');

const workspace = {
  fieldDefinitions: [{
    entity_type: 'software',
    field_key: 'status',
    storage_kind: 'fixed',
    column_name: 'status',
    options: [{ value: 'Active' }, { value: 'Inactive' }, { value: 'Expired' }],
  }],
  capabilities: {
    financialRead: true,
  },
  vendors: [{ vendor_id: 7, name: 'Test Vendor' }],
  staff: [],
  records: {
    equipment: [{ equipment_id: 11, equipment_name: 'Test equipment' }],
    accessory: [{ accessory_id: 12, accessory_name: 'Test accessory' }],
    consumable: [{ consumable_id: 13, name: 'Test consumable' }],
    software: [],
  },
};

test('software is a peer inventory category with a compact register', () => {
  assert.deepEqual(CATEGORY_ORDER, ['equipment', 'accessory', 'consumable', 'software']);
  const schema = getCategorySchema('software');
  assert.equal(schema.namePath, 'software_name');
  assert.equal(schema.photoPath, 'software_photo');
  assert.equal(schema.locationPath, 'license_term');
  assert.deepEqual(schema.columns.map((column) => column.path), [
    'software_name',
    'status',
    'it_approval_status',
    'seat_count',
    'license_term',
  ]);
  assert.match(inventoryHtml, /data-category="software"/);
  assert.match(inventoryHtml, /data-count="software"/);
});

test('software editor contains seats, IT approval, and equipment-only links', () => {
  const sections = getEditorSections('software', workspace, {});
  const paths = sections.flatMap((section) => section.fields.map((field) => field.path));
  assert.deepEqual(paths, [
    'software_name',
    'status',
    'it_approval_status',
    'description',
    'vendor_id',
    'license_term',
    'seat_count',
    'purchase_order',
    'price',
    'equipment_ids',
  ]);
});

test('software IT approval uses its own status options', () => {
  const sections = getEditorSections('software', {
    ...workspace,
    fieldDefinitions: [
      ...workspace.fieldDefinitions,
      {
        entity_type: 'software',
        field_key: 'it_approval_status',
        storage_kind: 'fixed',
        column_name: 'it_approval_status',
        options: [
          { value: 'Not submitted' },
          { value: 'Under review' },
          { value: 'Approved' },
          { value: 'Denied' },
        ],
      },
    ],
  }, {});
  const fields = sections.flatMap((section) => section.fields);
  const approval = fields.find((field) => field.path === 'it_approval_status');
  const status = fields.find((field) => field.path === 'status');
  assert.deepEqual(approval.options, [
    'Not submitted',
    'Under review',
    'Approved',
    'Denied',
  ]);
  assert.ok(status.options.includes('Active'));
  assert.ok(!status.options.includes('Approved'));
});

test('software financial fields follow the existing financial-read capability', () => {
  const sections = getEditorSections('software', {
    ...workspace,
    capabilities: { financialRead: false },
  }, {});
  const paths = sections.flatMap((section) => section.fields.map((field) => field.path));
  assert.ok(paths.includes('license_term'));
  assert.ok(!paths.includes('vendor_id'));
  assert.ok(!paths.includes('purchase_order'));
  assert.ok(!paths.includes('price'));
});

test('software form values become a typed database patch', () => {
  const sections = getEditorSections('software', workspace, {});
  const patch = buildInventoryPatch('software', {}, sections, {
    software_name: 'Test Software License',
    status: 'Active',
    it_approval_status: 'Under review',
    description: 'Test record for validating software inventory.',
    vendor_id: '7',
    license_term: 'Annual',
    seat_count: '5',
    purchase_order: 'TEST-PO-001',
    price: '100.00',
    equipment_ids: ['11'],
  }, { creating: true });

  assert.deepEqual(patch, {
    software_name: 'Test Software License',
    status: 'Active',
    it_approval_status: 'Under review',
    description: 'Test record for validating software inventory.',
    vendor_id: 7,
    license_term: 'Annual',
    seat_count: 5,
    purchase_order: 'TEST-PO-001',
    price: 100,
    equipment_ids: [11],
  });
});

test('workspace contract requires and accepts canonical software records', () => {
  const validated = validateWorkspace({
    contract_version: 2,
    profile: { id: '00000000-0000-4000-8000-000000000001', role: 'admin' },
    capabilities: { inventory_write: true, financial_read: true },
    field_definitions: [],
    service_types: [],
    equipment: [],
    accessories: [],
    consumables: [],
    software: [{
      software_id: 1,
      software_name: 'Test Software License',
      updated_at: '2026-08-17T00:00:00Z',
    }],
    staff: [],
    vendors: [],
  });
  assert.equal(validated.records.software[0].software_name, 'Test Software License');
});

test('software persistence is protected by RLS and versioned write functions', () => {
  assert.match(migration, /create table public\.software_inventory/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /create view public\.inventory_software_records_v1/);
  assert.match(migration, /create or replace function public\.save_software_record_v1/);
  assert.match(migration, /create or replace function public\.archive_software_record_v1/);
  assert.match(migration, /'software', coalesce/);
  assert.match(migration, /'Test Software License'/);
  assert.match(storage, /software: 'save_software_record_v1'/);
  assert.match(storage, /software: 'archive_software_record_v1'/);
});

test('software photos, seats, and IT approval are first-class columns', () => {
  assert.match(migration, /add column if not exists software_photo/);
  assert.match(migration, /add column if not exists it_approval_status/);
  assert.match(migration, /add column if not exists seat_count/);
  assert.match(migration, /s\.software_photo/);
  assert.match(migration, /s\.it_approval_status/);
  assert.match(migration, /s\.seat_count/);
  assert.match(migration, /'software_photo'/);
  assert.match(migration, /'it_approval_status'/);
  assert.match(migration, /'seat_count'/);
  assert.match(getCategorySchema('software').sections[0].fields.map((field) => field.path).join(','), /software_photo/);
});

test('software links only to equipment', () => {
  assert.match(migration, /drop table if exists public\.software_accessory_links/i);
  assert.match(migration, /drop table if exists public\.software_consumable_links/i);
  assert.equal([...inventoryJs.matchAll(/'Linked software'/g)].length, 1);
  assert.match(storage, /savedRecord\.equipment/);
  assert.doesNotMatch(storage, /\['accessory', 'accessories'\]/);
  assert.doesNotMatch(storage, /\['consumable', 'consumables'\]/);
});
