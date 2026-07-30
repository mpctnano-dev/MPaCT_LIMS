import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildInventoryPatch,
  getEditorSections,
} from '../js/inventory-editor.js';

const workspace = {
  capabilities: { financialRead: true },
  fieldDefinitions: [
    {
      entity_type: 'equipment',
      storage_kind: 'fixed',
      column_name: 'status',
      options: [{ value: 'Operational' }, { value: 'Out of Service' }],
    },
    {
      entity_type: 'equipment',
      storage_kind: 'jsonb',
      field_key: 'laserClass',
      label: 'Laser class',
      data_type: 'text',
      display_order: 10,
    },
  ],
  records: {
    equipment: [{ equipment_id: 1, equipment_name: 'Microscope', status: 'Operational' }],
    accessory: [{ accessory_id: 2, accessory_name: 'Stage' }],
    consumable: [{ consumable_id: 3, name: 'Probe' }],
  },
  staff: [{ staff_id: 4, name: 'A. Researcher' }],
  vendors: [{ vendor_id: 5, name: 'Vendor' }],
};

test('editor schemas do not expose duplicate field paths', () => {
  for (const category of ['equipment', 'accessory', 'consumable']) {
    const paths = getEditorSections(category, workspace)
      .flatMap((section) => section.fields.map((field) => field.path));

    assert.equal(new Set(paths).size, paths.length, `${category} contains duplicate fields`);
  }
});

test('financial inputs are absent without financial read access', () => {
  const sections = getEditorSections(
    'equipment',
    { ...workspace, capabilities: { financialRead: false } }
  );

  assert.equal(sections.some((section) => section.title === 'Financial'), false);
});

test('installation type uses the values enforced by the database', () => {
  const field = getEditorSections('equipment', workspace)
    .flatMap((section) => section.fields)
    .find((definition) => definition.path === 'installation_type');

  assert.equal(field.type, 'select');
  assert.deepEqual(field.options, [
    { value: 'vendor', label: 'Vendor' },
    { value: 'self', label: 'Self' },
  ]);
});

function valuesFor(sections, record) {
  return Object.fromEntries(sections.flatMap((section) => section.fields.map((field) => {
    let value = field.path.split('.').reduce((current, part) => current?.[part], record);
    if (field.path === 'consumable_ids') value = (record.consumables ?? []).map((item) => String(item.consumable_id));
    if (field.path === 'accessory_ids') value = (record.accessories ?? []).map((item) => String(item.accessory_id));
    if (field.path.startsWith('documents.')) {
      const type = field.path.split('.')[1];
      value = record.documents?.find((document) => document.document_type === type)?.document_url ?? '';
    }
    if (field.type === 'text-list' && Array.isArray(value)) value = value.join(', ');
    if (field.type === 'boolean' && value != null) value = String(value);
    return [field.path, value ?? ''];
  })));
}

test('unchanged equipment form produces an empty patch', () => {
  const record = {
    equipment_id: 1,
    equipment_name: 'Microscope',
    status: 'Operational',
    ups_requirement: false,
    power_type: ['120V', '208V'],
    financial: { equipment_price: '125.00', primary_vendor_id: 5 },
    custom_fields: { laserClass: 'Class 3B' },
    documents: [{ document_type: 'manual', document_url: 'https://example.invalid/manual' }],
    consumables: [{ consumable_id: 3 }],
    accessories: [{ accessory_id: 2 }],
  };
  const sections = getEditorSections('equipment', workspace, record);
  const values = valuesFor(sections, record);
  values['custom_fields.laserClass'] = 'Class 3B';

  assert.deepEqual(buildInventoryPatch('equipment', record, sections, values), {});
});

test('equipment patch keeps database types and only changed values', () => {
  const record = {
    equipment_name: 'Microscope',
    status: 'Operational',
    ups_requirement: null,
    power_type: ['120V'],
    financial: { equipment_price: '125.00' },
    custom_fields: { laserClass: 'Class 3B' },
    documents: [],
    consumables: [],
    accessories: [],
  };
  const sections = getEditorSections('equipment', workspace, record);
  const values = valuesFor(sections, record);
  values.ups_requirement = 'false';
  values.power_type = '120V, 208V';
  values['financial.equipment_price'] = '250.50';
  values['documents.manual'] = 'https://example.invalid/manual';
  values.consumable_ids = ['3'];
  values['custom_fields.laserClass'] = 'Class 4';

  assert.deepEqual(buildInventoryPatch('equipment', record, sections, values), {
    power_type: ['120V', '208V'],
    ups_requirement: false,
    financial: { equipment_price: 250.5 },
    documents: { manual: 'https://example.invalid/manual' },
    consumable_ids: [3],
    custom_fields: { laserClass: 'Class 4' },
  });
});

test('independent consumable numeric values are not derived', () => {
  const record = {
    name: 'Probe',
    quantity_on_hand: '2.00',
    unit_cost: '5.00',
    total_cost: '17.00',
    custom_fields: {},
    equipment: [],
  };
  const sections = getEditorSections('consumable', workspace, record);
  const values = valuesFor(sections, record);
  values.quantity_on_hand = '3.00';

  assert.deepEqual(buildInventoryPatch('consumable', record, sections, values), {
    quantity_on_hand: 3,
  });
});

test('create omits empty optional values and includes selected relationships', () => {
  const sections = getEditorSections('accessory', workspace, {});
  const values = Object.fromEntries(sections.flatMap((section) => (
    section.fields.map((field) => [field.path, ''])
  )));
  values.accessory_name = 'New stage';
  values.equipment_id = '1';

  assert.deepEqual(buildInventoryPatch('accessory', {}, sections, values, { creating: true }), {
    accessory_name: 'New stage',
    equipment_id: 1,
  });
});

test('an untouched create form produces no patch or discard state', () => {
  const sections = getEditorSections('equipment', workspace, {});
  const values = Object.fromEntries(sections.flatMap((section) => (
    section.fields.map((field) => [field.path, field.type.endsWith('-list') ? [] : ''])
  )));

  assert.deepEqual(
    buildInventoryPatch('equipment', {}, sections, values, { creating: true }),
    {}
  );
});

test('rejects negative quantities and costs', () => {
  const sections = getEditorSections('consumable', workspace, { name: 'Probe' });
  const values = valuesFor(sections, { name: 'Probe' });
  values.quantity_on_hand = '-3';

  assert.throws(
    () => buildInventoryPatch('consumable', { name: 'Probe' }, sections, values),
    /must be 0 or greater/
  );
});

test('allows a zero quantity', () => {
  const record = { name: 'Probe', quantity_on_hand: '5', custom_fields: {}, equipment: [] };
  const sections = getEditorSections('consumable', workspace, record);
  const values = valuesFor(sections, record);
  values.quantity_on_hand = '0';

  assert.deepEqual(buildInventoryPatch('consumable', record, sections, values), { quantity_on_hand: 0 });
});

test('rejects unsupported URL protocols', () => {
  const sections = getEditorSections('consumable', workspace, { name: 'Probe' });
  const values = valuesFor(sections, { name: 'Probe' });
  values.item_link_url = 'javascript:alert(1)';

  assert.throws(
    () => buildInventoryPatch('consumable', { name: 'Probe' }, sections, values),
    /http or https URL/
  );
});

test('duplicate relationship names expose stable identifiers and searchable context', () => {
  const duplicateWorkspace = {
    ...workspace,
    records: {
      ...workspace.records,
      consumable: [
        {
          consumable_id: 31,
          name: 'Thermocouple',
          equipment_asset_id: 'T-01',
          model_part_number: 'T1XS304',
          status: 'In stock',
          storage_location: 'Cabinet A',
        },
        {
          consumable_id: 32,
          name: 'Thermocouple',
          equipment_asset_id: 'K-03',
          model_part_number: 'K1XS316',
          status: 'In use',
          storage_location: 'Cabinet B',
        },
      ],
    },
  };
  const field = getEditorSections('equipment', duplicateWorkspace, {})
    .flatMap((section) => section.fields)
    .find((definition) => definition.path === 'consumable_ids');

  assert.equal(field.options[0].label, 'Thermocouple');
  assert.match(field.options[0].note, /T-01 · T1XS304 · In stock · Cabinet A/);
  assert.match(field.options[0].searchText, /thermocouple t-01 t1xs304 in stock cabinet a/);
  assert.match(field.options[1].note, /K-03 · K1XS316/);
});
