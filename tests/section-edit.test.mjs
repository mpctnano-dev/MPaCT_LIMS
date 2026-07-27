import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildInventoryPatch,
  getEditorSections,
} from '../js/inventory-editor.js';

const workspace = {
  capabilities: { financialRead: true },
  fieldDefinitions: [],
  records: {
    equipment: [],
    accessory: [],
    consumable: [],
  },
  staff: [],
  vendors: [],
};

function valuesFor(section, record) {
  return Object.fromEntries(section.fields.map((field) => [
    field.path,
    field.path.split('.').reduce((value, key) => value?.[key], record) ?? '',
  ]));
}

test('section edit builds a patch for that section only', () => {
  const record = {
    equipment_name: 'Microscope',
    status: 'Operational',
    current_physical_location: 'Room 120',
  };
  const sections = getEditorSections('equipment', workspace, record);
  const identification = sections.find((section) => section.title === 'Overview');
  const values = valuesFor(identification, record);
  values.status = 'Out of service';

  assert.deepEqual(
    buildInventoryPatch('equipment', record, [identification], values),
    { status: 'Out of service' }
  );
});

test('unchanged section edit builds an empty patch', () => {
  const record = { name: 'Probe', status: 'Available' };
  const sections = getEditorSections('consumable', workspace, record);
  const identification = sections.find((section) => section.title === 'Overview');

  assert.deepEqual(
    buildInventoryPatch('consumable', record, [identification], valuesFor(identification, record)),
    {}
  );
});

test('section edit ignores values from another section', () => {
  const record = {
    accessory_name: 'Stage',
    status: 'Available',
    current_physical_location: 'Room 120',
  };
  const sections = getEditorSections('accessory', workspace, record);
  const identification = sections.find((section) => section.title === 'Overview');
  const values = valuesFor(identification, record);
  values.current_physical_location = 'Room 140';

  assert.deepEqual(
    buildInventoryPatch('accessory', record, [identification], values),
    {}
  );
});

test('linked consumables can be edited without replacing accessory links', () => {
  const record = {
    equipment_name: 'Microscope',
    consumables: [],
    accessories: [{ accessory_id: 2 }],
  };
  const relatedInventory = getEditorSections('equipment', workspace, record)
    .find((section) => section.title === 'Related inventory');
  const linkedConsumables = {
    title: 'Linked consumables',
    fields: relatedInventory.fields.filter((field) => field.path === 'consumable_ids'),
  };

  assert.deepEqual(
    buildInventoryPatch('equipment', record, [linkedConsumables], { consumable_ids: ['3'] }),
    { consumable_ids: [3] }
  );
});
