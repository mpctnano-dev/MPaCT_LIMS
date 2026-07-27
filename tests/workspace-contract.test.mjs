import assert from 'node:assert/strict';
import test from 'node:test';

import { recordId, validateWorkspace } from '../js/workspace-contract.js';

function workspacePayload(overrides = {}) {
  return {
    contract_version: 2,
    profile: { id: 'user-1', role: 'admin' },
    capabilities: {
      inventory_write: true,
      fields_manage: true,
      access_manage: true,
      financial_read: true,
    },
    field_definitions: [],
    equipment: [{ equipment_id: 1, equipment_name: 'Microscope' }],
    accessories: [{ accessory_id: 2, accessory_name: 'Stage' }],
    consumables: [{ consumable_id: 3, name: 'Probe' }],
    service_types: [{ service_type_code: 'repair', label: 'Repair', is_active: true }],
    staff: [],
    vendors: [],
    ...overrides,
  };
}

test('normalizes a valid workspace response', () => {
  const workspace = validateWorkspace(workspacePayload());

  assert.equal(workspace.contractVersion, 2);
  assert.deepEqual(workspace.profile, {
    id: 'user-1',
    email: '',
    role: 'admin',
    firstName: '',
    lastName: '',
    department: '',
    availability: 'free',
    isActive: true,
  });
  assert.deepEqual(workspace.capabilities, {
    inventoryWrite: true,
    fieldsManage: true,
    accessManage: true,
    financialRead: true,
  });
  assert.equal(workspace.records.equipment.length, 1);
  assert.equal(workspace.records.accessory.length, 1);
  assert.equal(workspace.records.consumable.length, 1);
});

test('normalizes extended profile fields from the workspace payload', () => {
  const workspace = validateWorkspace(workspacePayload({
    profile: {
      id: 'user-2',
      email: 'lab@nau.edu',
      role: 'editor',
      first_name: 'Ada',
      last_name: 'Lovelace',
      department: 'MPaCT',
      availability: 'busy',
      is_active: true,
    },
  }));

  assert.deepEqual(workspace.profile, {
    id: 'user-2',
    email: 'lab@nau.edu',
    role: 'editor',
    firstName: 'Ada',
    lastName: 'Lovelace',
    department: 'MPaCT',
    availability: 'busy',
    isActive: true,
  });
});

test('rejects an unsupported contract version', () => {
  assert.throws(
    () => validateWorkspace(workspacePayload({ contract_version: 3 })),
    /contract is not supported/
  );
});

test('rejects an unknown inventory role', () => {
  assert.throws(
    () => validateWorkspace(workspacePayload({ profile: { id: 'user-1', role: 'owner' } })),
    /profile returned by the database is invalid/
  );
});

test('rejects duplicate record identifiers', () => {
  assert.throws(
    () => validateWorkspace(workspacePayload({
      equipment: [
        { equipment_id: 1, equipment_name: 'Microscope' },
        { equipment_id: 1, equipment_name: 'Profiler' },
      ],
    })),
    /duplicate equipment ID/
  );
});

test('rejects a missing required record collection', () => {
  const payload = workspacePayload();
  delete payload.consumables;

  assert.throws(
    () => validateWorkspace(payload),
    /workspace consumables returned by the database is invalid/
  );
});

test('reads category-specific record identifiers', () => {
  assert.equal(recordId('equipment', { equipment_id: 9 }), '9');
  assert.equal(recordId('accessory', { accessory_id: 8 }), '8');
  assert.equal(recordId('consumable', { consumable_id: 7 }), '7');
  assert.equal(recordId('equipment', {}), '');
});
