import { supabase } from './supabase-client.js';
import {
  recordId,
  validateCanonicalRecord,
  validateWorkspace,
} from './workspace-contract.js';

const SAVE_FUNCTIONS = Object.freeze({
  equipment: 'save_equipment_record_v1',
  accessory: 'save_accessory_record_v1',
  consumable: 'save_consumable_record_v1',
});

const INVENTORY_MUTATION_TIMEOUT_MS = 15_000;
const THEME_KEY = 'nau_inventory_theme';

const PHOTO_BUCKET = 'record-photos';
// The bucket is private, so a photo is reached through a signed URL. An hour
// outlasts any single sitting with a record open, and the URL is reissued on
// the next render.
const PHOTO_URL_TTL_SECONDS = 3600;

let workspace = null;
let recordMaps = emptyRecordMaps();

export async function getSession() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw publicDatabaseError('Unable to read the current session', error);
  return data.session;
}

export async function signIn(email, password) {
  if (typeof email !== 'string' || typeof password !== 'string') {
    throw new Error('Email and password are required.');
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });

  if (error) {
    logDatabaseFailure('sign-in', error);
    throw new Error(error.status === 400 ? 'Email or password is incorrect.' : 'Sign-in is unavailable. Try again.');
  }
  return data.session;
}

export async function signOut() {
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) throw publicDatabaseError('Unable to sign out', error);
  clearInventoryCache();
}

export function subscribeToAuthChanges(callback) {
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    callback(event, session);
  });
  return () => data.subscription.unsubscribe();
}

export async function loadInventory() {
  const session = await getSession();
  if (!session) {
    clearInventoryCache();
    return null;
  }

  const { data, error } = await supabase.rpc('get_inventory_workspace_v1');
  if (error) {
    const detail = String(error.message ?? error.details ?? '');
    if (/access revoked/i.test(detail)) {
      logDatabaseFailure('workspace-load-revoked', error);
      throw new Error('Your inventory access has been revoked. Contact an administrator.');
    }
    throw publicDatabaseError(
      'Unable to load inventory. Confirm that this account has inventory access',
      error
    );
  }

  workspace = validateWorkspace(data);
  recordMaps = buildRecordMaps(workspace.records);
  return workspace;
}

export async function updateOwnProfile({
  firstName = null,
  lastName = null,
  department = null,
  availability = null,
} = {}) {
  const { data, error } = await supabase.rpc('update_own_profile_v1', {
    p_first_name: firstName,
    p_last_name: lastName,
    p_department: department,
    p_availability: availability,
    p_clear_first_name: firstName === '',
    p_clear_last_name: lastName === '',
    p_clear_department: department === '',
  });
  if (error) {
    const detail = String(error.message ?? error.details ?? '');
    if (/access revoked/i.test(detail)) {
      throw new Error('Your inventory access has been revoked. Contact an administrator.');
    }
    throw publicDatabaseError('Unable to save your profile', error);
  }

  if (workspace?.profile && data && typeof data === 'object') {
    workspace.profile = {
      ...workspace.profile,
      email: typeof data.email === 'string' ? data.email : workspace.profile.email,
      role: typeof data.role === 'string' ? data.role : workspace.profile.role,
      firstName: typeof data.first_name === 'string' ? data.first_name : workspace.profile.firstName,
      lastName: typeof data.last_name === 'string' ? data.last_name : workspace.profile.lastName,
      department: typeof data.department === 'string' ? data.department : workspace.profile.department,
      availability: typeof data.availability === 'string' ? data.availability : workspace.profile.availability,
      isActive: data.is_active !== false,
    };
  }
  return data;
}

export async function manageInventoryUsers(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('The access management request is invalid.');
  }

  const { data, error } = await supabase.functions.invoke('manage-inventory-users', { body });
  if (error) {
    logDatabaseFailure('manage-inventory-users', error);
    const message = await edgeFunctionErrorMessage(error, data);
    throw new Error(message);
  }
  if (data?.error) {
    throw new Error(String(data.error));
  }
  return data;
}

async function edgeFunctionErrorMessage(error, data) {
  if (data?.error) return String(data.error);
  try {
    const context = error?.context;
    if (context && typeof context.json === 'function') {
      const payload = await context.json();
      if (payload?.error) return String(payload.error);
    }
  } catch {
    // Fall through to a generic message when the function body is not JSON.
  }
  if (error?.message && !/non-2xx|failed to send/i.test(error.message)) {
    return error.message;
  }
  return 'Unable to manage users. Try again.';
}

export function getWorkspace() {
  return workspace;
}

export function getRecords(category) {
  return workspace?.records[category] ?? [];
}

export function getRecord(category, id) {
  return recordMaps[category]?.get(String(id)) ?? null;
}

export async function saveInventoryRecord(category, {
  id = null,
  expectedUpdatedAt = null,
  patch,
}) {
  const functionName = SAVE_FUNCTIONS[category];
  if (!functionName || patch == null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('The inventory save request is invalid.');
  }

  const data = await executeInventoryMutation(
    supabase.rpc(functionName, {
      p_id: id,
      p_expected_updated_at: expectedUpdatedAt,
      p_patch: patch,
    }),
    `Unable to save this ${category}`,
    { draftPreserved: true }
  );

  const savedRecord = validateCanonicalRecord(category, data);
  acceptCanonicalRecord(category, savedRecord);
  return savedRecord;
}

export async function archiveInventoryRecord(category, id, expectedUpdatedAt) {
  if (!SAVE_FUNCTIONS[category] || !id || !expectedUpdatedAt) {
    throw new Error('The archive request is invalid.');
  }

  const data = await executeInventoryMutation(
    supabase.rpc('archive_inventory_record_v1', {
      p_entity_type: category,
      p_id: id,
      p_expected_updated_at: expectedUpdatedAt,
    }),
    `Unable to archive this ${category}`
  );

  removeCachedRecord(category, id);
  return data;
}

export async function uploadRecordPhoto(category, id, blob, extension) {
  if (!SAVE_FUNCTIONS[category] || !id || !blob) {
    throw new Error('The photo upload request is invalid.');
  }

  // A fresh name per upload rather than a fixed one per record: overwriting in
  // place would leave every browser and CDN holding the previous image under a
  // URL that still looks current.
  const path = `${category}/${id}/${crypto.randomUUID()}.${extension}`;
  const { error } = await supabase.storage
    .from(PHOTO_BUCKET)
    .upload(path, blob, { contentType: blob.type, cacheControl: '3600' });
  if (error) throw publicDatabaseError('Unable to upload this photo', error);
  return path;
}

export async function removeRecordPhoto(path) {
  if (!path) return;
  const { error } = await supabase.storage.from(PHOTO_BUCKET).remove([path]);
  if (error) logDatabaseFailure('Unable to remove a replaced photo', error);
}

export async function recordPhotoUrl(path) {
  if (!path) return null;
  const { data, error } = await supabase.storage
    .from(PHOTO_BUCKET)
    .createSignedUrl(path, PHOTO_URL_TTL_SECONDS);
  if (error) {
    logDatabaseFailure('Unable to read this photo', error);
    return null;
  }
  return data.signedUrl;
}

export async function loadEquipmentServiceHistory(equipmentId, cursor = null) {
  if (!equipmentId) throw new Error('The service history request is invalid.');

  const { data, error } = await supabase
    .rpc('get_equipment_service_history_v1', {
      p_equipment_id: equipmentId,
      p_before_date: cursor?.before_date ?? null,
      p_before_id: cursor?.before_id ?? null,
    })
    .abortSignal(AbortSignal.timeout(INVENTORY_MUTATION_TIMEOUT_MS));
  if (error) throw publicDatabaseError('Unable to load service history', error);

  applyServiceSummary(equipmentId, data?.service_summary);
  return data;
}

export async function saveEquipmentServiceRecord(equipmentId, {
  serviceLogId = null,
  expectedUpdatedAt = null,
  clientRequestId,
  patch,
}) {
  if (!equipmentId || !clientRequestId || patch == null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('The service record save request is invalid.');
  }

  const data = await executeInventoryMutation(
    supabase.rpc('save_equipment_service_record_v1', {
      p_equipment_id: equipmentId,
      p_service_log_id: serviceLogId,
      p_expected_updated_at: expectedUpdatedAt,
      p_client_request_id: clientRequestId,
      p_patch: patch,
    }),
    'Unable to save this service record',
    { draftPreserved: true }
  );

  applyServiceSummary(equipmentId, data?.service_summary);
  return data;
}

export async function voidEquipmentServiceRecord(serviceLogId, expectedUpdatedAt, reason) {
  if (!serviceLogId || !expectedUpdatedAt) throw new Error('The void request is invalid.');

  const data = await executeInventoryMutation(
    supabase.rpc('void_equipment_service_record_v1', {
      p_service_log_id: serviceLogId,
      p_expected_updated_at: expectedUpdatedAt,
      p_reason: reason,
    }),
    'Unable to void this service record'
  );

  applyServiceSummary(data?.service_record?.equipment_id, data?.service_summary);
  return data;
}

export async function loadConsumablePurchaseHistory(consumableId, cursor = null) {
  if (!consumableId) throw new Error('The purchase history request is invalid.');

  const { data, error } = await supabase
    .rpc('get_consumable_purchase_history_v1', {
      p_consumable_id: consumableId,
      p_before_date: cursor?.before_date ?? null,
      p_before_id: cursor?.before_id ?? null,
    })
    .abortSignal(AbortSignal.timeout(INVENTORY_MUTATION_TIMEOUT_MS));
  if (error) throw publicDatabaseError('Unable to load purchase history', error);
  return data;
}

export async function saveConsumablePurchase(consumableId, clientRequestId, record) {
  if (
    !consumableId
    || !clientRequestId
    || record == null
    || typeof record !== 'object'
    || Array.isArray(record)
  ) {
    throw new Error('The purchase save request is invalid.');
  }

  return executeInventoryMutation(
    supabase.rpc('save_consumable_purchase_v1', {
      p_consumable_id: consumableId,
      p_client_request_id: clientRequestId,
      p_record: record,
    }),
    'Unable to save this purchase',
    { draftPreserved: true }
  );
}

export async function updateConsumablePurchase(purchaseHistoryId, expectedUpdatedAt, record) {
  if (
    !purchaseHistoryId
    || !expectedUpdatedAt
    || record == null
    || typeof record !== 'object'
    || Array.isArray(record)
  ) {
    throw new Error('The source record update request is invalid.');
  }

  return executeInventoryMutation(
    supabase.rpc('update_consumable_purchase_v1', {
      p_purchase_history_id: purchaseHistoryId,
      p_expected_updated_at: expectedUpdatedAt,
      p_record: record,
    }),
    'Unable to update this source record',
    { draftPreserved: true }
  );
}

export async function deleteConsumablePurchase(purchaseHistoryId, expectedUpdatedAt) {
  if (!purchaseHistoryId || !expectedUpdatedAt) {
    throw new Error('The source record deletion request is invalid.');
  }

  return executeInventoryMutation(
    supabase.rpc('delete_consumable_purchase_v1', {
      p_purchase_history_id: purchaseHistoryId,
      p_expected_updated_at: expectedUpdatedAt,
    }),
    'Unable to delete this source record'
  );
}

// The equipment record view carries the same rollup, so the cached copy has to
// move with every service write or the maintenance section keeps reporting the
// count and last service date from before the change.
function applyServiceSummary(equipmentId, summary) {
  if (!equipmentId || summary == null || typeof summary !== 'object') return;
  const record = getRecord('equipment', equipmentId);
  if (record) record.service_summary = summary;
}

export function getTheme() {
  return localStorage.getItem(THEME_KEY);
}

export function setTheme(theme) {
  localStorage.setItem(THEME_KEY, theme);
}

function buildRecordMaps(records) {
  return Object.fromEntries(
    Object.entries(records).map(([category, rows]) => [
      category,
      new Map(rows.map((record) => [recordId(category, record), record])),
    ])
  );
}

function acceptCanonicalRecord(category, savedRecord) {
  if (!workspace) throw new Error('Inventory must be loaded before items can be saved.');
  const id = recordId(category, savedRecord);
  const current = recordMaps[category].get(id) ?? null;
  const rows = workspace.records[category];
  const index = rows.findIndex((record) => recordId(category, record) === id);
  if (index === -1) rows.push(savedRecord);
  else rows[index] = savedRecord;
  rows.sort((left, right) => recordName(category, left).localeCompare(recordName(category, right)));
  recordMaps[category].set(id, savedRecord);
  reconcileCachedRelationships(category, current, savedRecord);
}

function removeCachedRecord(category, id) {
  if (!workspace) return;
  const normalizedId = String(id);
  workspace.records[category] = workspace.records[category]
    .filter((record) => recordId(category, record) !== normalizedId);
  recordMaps[category].delete(normalizedId);

  if (category === 'equipment') {
    for (const accessory of workspace.records.accessory) {
      if (String(accessory.equipment_id) === normalizedId) {
        accessory.equipment_id = null;
        accessory.equipment_name = null;
      }
    }
    for (const consumable of workspace.records.consumable) {
      consumable.equipment = (consumable.equipment ?? [])
        .filter((item) => String(item.equipment_id) !== normalizedId);
    }
  } else if (category === 'accessory') {
    for (const equipment of workspace.records.equipment) {
      equipment.accessories = (equipment.accessories ?? [])
        .filter((item) => String(item.accessory_id) !== normalizedId);
    }
  } else {
    for (const equipment of workspace.records.equipment) {
      equipment.consumables = (equipment.consumables ?? [])
        .filter((item) => String(item.consumable_id) !== normalizedId);
    }
  }
}

function reconcileCachedRelationships(category, previous, savedRecord) {
  if (category === 'equipment') reconcileEquipmentRelationships(previous, savedRecord);
  if (category === 'accessory') reconcileAccessoryRelationships(savedRecord);
  if (category === 'consumable') reconcileConsumableRelationships(savedRecord);
}

function reconcileEquipmentRelationships(previous, savedRecord) {
  const equipmentId = String(savedRecord.equipment_id);
  const accessoryIds = new Set((savedRecord.accessories ?? []).map((item) => String(item.accessory_id)));
  for (const accessory of workspace.records.accessory) {
    const accessoryId = String(accessory.accessory_id);
    if (accessoryIds.has(accessoryId)) {
      accessory.equipment_id = savedRecord.equipment_id;
      accessory.equipment_name = savedRecord.equipment_name;
    } else if (String(accessory.equipment_id) === equipmentId) {
      accessory.equipment_id = null;
      accessory.equipment_name = null;
    }
  }

  const consumableLinks = new Map((savedRecord.consumables ?? [])
    .map((item) => [String(item.consumable_id), item]));
  for (const consumable of workspace.records.consumable) {
    const link = consumableLinks.get(String(consumable.consumable_id));
    const otherEquipment = (consumable.equipment ?? [])
      .filter((item) => String(item.equipment_id) !== equipmentId);
    if (link) {
      otherEquipment.push({
        equipment_id: savedRecord.equipment_id,
        equipment_name: savedRecord.equipment_name,
        asset_tag: savedRecord.asset_tag,
        notes: link.notes ?? null,
      });
    }
    consumable.equipment = otherEquipment;
  }

  if (previous?.equipment_name !== savedRecord.equipment_name || previous?.asset_tag !== savedRecord.asset_tag) {
    for (const accessory of workspace.records.accessory) {
      if (String(accessory.equipment_id) === equipmentId) accessory.equipment_name = savedRecord.equipment_name;
    }
  }
}

function reconcileAccessoryRelationships(savedRecord) {
  const accessoryId = String(savedRecord.accessory_id);
  for (const equipment of workspace.records.equipment) {
    const remaining = (equipment.accessories ?? [])
      .filter((item) => String(item.accessory_id) !== accessoryId);
    if (String(savedRecord.equipment_id) === String(equipment.equipment_id)) {
      remaining.push({
        accessory_id: savedRecord.accessory_id,
        accessory_name: savedRecord.accessory_name,
        status: savedRecord.status,
        asset_tag: savedRecord.asset_tag,
      });
    }
    equipment.accessories = remaining;
  }
}

function reconcileConsumableRelationships(savedRecord) {
  const consumableId = String(savedRecord.consumable_id);
  const equipmentLinks = new Map((savedRecord.equipment ?? [])
    .map((item) => [String(item.equipment_id), item]));
  for (const equipment of workspace.records.equipment) {
    const remaining = (equipment.consumables ?? [])
      .filter((item) => String(item.consumable_id) !== consumableId);
    const link = equipmentLinks.get(String(equipment.equipment_id));
    if (link) {
      remaining.push({
        consumable_id: savedRecord.consumable_id,
        name: savedRecord.name,
        status: savedRecord.status,
        quantity_on_hand: savedRecord.quantity_on_hand,
        unit_of_measure: savedRecord.unit_of_measure,
        notes: link.notes ?? null,
      });
    }
    equipment.consumables = remaining;
  }
}

function recordName(category, record) {
  const key = category === 'equipment'
    ? 'equipment_name'
    : category === 'accessory' ? 'accessory_name' : 'name';
  return String(record[key] ?? '');
}

function emptyRecordMaps() {
  return { equipment: new Map(), accessory: new Map(), consumable: new Map() };
}

function clearInventoryCache() {
  workspace = null;
  recordMaps = emptyRecordMaps();
}

function publicDatabaseError(action, error) {
  logDatabaseFailure(action, error);
  return new Error(`${action}. Try again.`);
}

async function executeInventoryMutation(query, action, options) {
  try {
    const { data, error } = await query
      .abortSignal(AbortSignal.timeout(INVENTORY_MUTATION_TIMEOUT_MS));
    if (error) throw inventoryMutationError(action, error, options);
    return data;
  } catch (error) {
    if (error?.name === 'InventoryMutationError') throw error;
    throw inventoryMutationError(action, error, options);
  }
}

function inventoryMutationError(action, error, { draftPreserved = false } = {}) {
  logDatabaseFailure(action, error);
  let message;
  if (isRequestTimeout(error)) {
    const guidance = draftPreserved ? 'Your draft is still here. Try again.' : 'Try again.';
    message = `${action} timed out. ${guidance}`;
  } else {
    const detail = String(error?.message ?? error?.details ?? '');
    if (/document line has already been recorded/i.test(detail)) {
      message = 'This document line is already recorded for this consumable.';
    } else {
      const sourceRecordMutation = /source record/i.test(action);
      const sourceConflictMessage = draftPreserved
        ? 'This source record changed after you opened it. Your draft is still here. Reload the records before saving again.'
        : 'This source record changed after you opened it. Reload the records and try again.';
      const sourceSerializationMessage = draftPreserved
        ? 'This source record changed while it was being saved. Your draft is still here. Reload the records and try again.'
        : 'This source record changed while it was being deleted. Reload the records and try again.';
      const messages = {
        'PT409': sourceRecordMutation
          ? sourceConflictMessage
          : 'This item changed after you opened it. Your draft is still here. Refresh the inventory before saving again.',
        '40001': sourceRecordMutation
          ? sourceSerializationMessage
          : 'This item changed after you opened it. Your draft is still here. Refresh the inventory before saving again.',
        '42501': 'Your account no longer has permission to change inventory items.',
        'P0002': sourceRecordMutation
          ? 'This source record is no longer available.'
          : 'This item is no longer in the active inventory.',
        '23503': 'One of the selected related items is no longer available.',
        '23505': 'One of the selected accessories is assigned to different equipment.',
        '55000': 'This item is already archived and cannot be changed.',
      };
      // 22023 is only raised by our own write functions, and the text they raise
      // names the rule that was broken. Anything else gets the generic message.
      message = error?.code === '22023' && typeof error.message === 'string' && error.message.trim()
        ? error.message
        : messages[error?.code] ?? `${action}. Check the values and try again.`;
    }
  }
  const mutationError = new Error(message);
  mutationError.name = 'InventoryMutationError';
  mutationError.code = error?.code ?? null;
  return mutationError;
}

function isRequestTimeout(error) {
  return [error?.name, error?.message, error?.details]
    .filter(Boolean)
    .some((value) => /abort|timeout/i.test(String(value)));
}

function logDatabaseFailure(action, error) {
  console.error(action, {
    code: error?.code ?? null,
    status: error?.status ?? null,
  });
}
