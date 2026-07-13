import { supabase } from './supabase-client.js';
import {
  consumableFromRow,
  definitionFromRow,
  detailsFromViewRow,
  equipmentFromRow,
  equipmentToRow,
  fieldToInsert,
} from './supabase-mappers.js';

const THEME_KEY = 'nau_inventory_theme';
const EQUIPMENT_COLUMNS = [
  'equipment_id',
  'equipment_photo',
  'equipment_name',
  'equipment_description',
  'asset_tag',
  'status',
  'current_physical_location',
  'equipment_type',
  'manufacturer',
  'model',
  'serial_number',
  'custom_fields',
].join(',');
const FIELD_COLUMNS =
  'id,entity_type,field_key,label,data_type,storage_kind,column_name,show_on_home,display_order,width_px,options,is_system';

const emptyCategoryMap = () => ({ equipment: [], consumable: [], accessory: [] });

let fields = emptyCategoryMap();
let items = emptyCategoryMap();
let currentProfile = null;

function databaseError(error, action) {
  const message = error?.message || 'Unknown database error';
  return new Error(`${action}: ${message}`, { cause: error });
}

export async function getSession() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw databaseError(error, 'Unable to read the current session');
  return data.session;
}

export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw databaseError(error, 'Sign-in failed');
  return data.session;
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw databaseError(error, 'Sign-out failed');
  clearInventoryCache();
}

export async function loadInventory() {
  const session = await getSession();
  if (!session) {
    clearInventoryCache();
    return null;
  }

  const [profileResult, fieldResult, equipmentResult, detailResult, consumableResult] = await Promise.all([
    supabase.from('profiles').select('id,role').eq('id', session.user.id).single(),
    supabase
      .from('inventory_field_definitions')
      .select(FIELD_COLUMNS)
      .eq('entity_type', 'equipment')
      .order('display_order')
      .order('created_at'),
    supabase.from('equipment').select(EQUIPMENT_COLUMNS).order('equipment_name'),
    supabase.from('lims_mvp_fields').select('*'),
    supabase.from('consumables').select('consumable_id,name,description').order('name'),
  ]);

  if (profileResult.error) throw databaseError(profileResult.error, 'Unable to load your inventory role');
  if (fieldResult.error) throw databaseError(fieldResult.error, 'Unable to load field definitions');
  if (equipmentResult.error) throw databaseError(equipmentResult.error, 'Unable to load equipment');

  // The view (security_invoker) and consumables reads are optional enrichment:
  // until read policies exist on the joined tables, they may come back
  // permission-denied. Degrade to equipment-only rather than failing the whole
  // load — detail tabs then show "Not recorded yet." and Consumables is empty.
  if (detailResult.error) console.warn('lims_mvp_fields unavailable:', detailResult.error.message);
  if (consumableResult.error) console.warn('consumables unavailable:', consumableResult.error.message);

  currentProfile = profileResult.data;
  fields = emptyCategoryMap();
  fields.equipment = fieldResult.data.map(definitionFromRow);

  const detailsById = new Map(
    (detailResult.data ?? []).map((row) => [String(row.equipment_id), detailsFromViewRow(row)])
  );
  items = emptyCategoryMap();
  items.equipment = equipmentResult.data.map((row) => {
    const item = equipmentFromRow(row, fields.equipment);
    item.details = detailsById.get(item.id) ?? null;
    return item;
  });
  items.consumable = (consumableResult.data ?? []).map(consumableFromRow);
  return currentProfile;
}

export function getFields() {
  return fields;
}

export function getItems() {
  return items;
}

export async function createFieldDefinition(category, input) {
  const { data, error } = await supabase
    .from('inventory_field_definitions')
    .insert(fieldToInsert(category, input, currentProfile?.id))
    .select(FIELD_COLUMNS)
    .single();

  if (error) throw databaseError(error, 'Unable to create the field');
  const field = definitionFromRow(data);
  fields[category] = [...fields[category], field];
  return field;
}

export async function updateFieldDefinition(category, fieldId, changes) {
  const databaseChanges = {};
  if ('label' in changes) databaseChanges.label = changes.label;
  if ('showOnHome' in changes) databaseChanges.show_on_home = changes.showOnHome;
  if ('position' in changes) databaseChanges.display_order = changes.position;
  if ('width' in changes) databaseChanges.width_px = changes.width;
  if ('options' in changes) databaseChanges.options = changes.options;

  const { data, error } = await supabase
    .from('inventory_field_definitions')
    .update(databaseChanges)
    .eq('id', fieldId)
    .select(FIELD_COLUMNS)
    .single();

  if (error) throw databaseError(error, 'Unable to update the field');
  const updated = definitionFromRow(data);
  fields[category] = fields[category].map((field) => (field.id === fieldId ? updated : field));
  return updated;
}

export async function reorderFieldDefinitions(category, orderedFieldIds) {
  try {
    await Promise.all(
      orderedFieldIds.map((fieldId, index) =>
        updateFieldDefinition(category, fieldId, { position: (index + 1) * 10 })
      )
    );
  } catch (error) {
    await loadInventory();
    throw error;
  }
}

export async function saveEquipment({ id, values }) {
  const row = equipmentToRow(values, fields.equipment);
  const query = id
    ? supabase.from('equipment').update(row).eq('equipment_id', id)
    : supabase.from('equipment').insert(row);
  const { data, error } = await query.select(EQUIPMENT_COLUMNS).single();

  if (error) throw databaseError(error, id ? 'Unable to update equipment' : 'Unable to create equipment');
  const saved = equipmentFromRow(data, fields.equipment);
  items.equipment = id
    ? items.equipment.map((item) => (item.id === String(id) ? saved : item))
    : [...items.equipment, saved].sort((a, b) => a.values.name.localeCompare(b.values.name));
  return saved;
}

export async function deleteEquipment(id) {
  const { error } = await supabase
    .from('equipment')
    .delete()
    .eq('equipment_id', id);

  if (error) throw databaseError(error, 'Unable to delete equipment');
  items.equipment = items.equipment.filter((item) => item.id !== String(id));
}

export async function listInventoryUsers() {
  return invokeUserManagement({ action: 'list' });
}

export async function inviteInventoryUser(email, role) {
  return invokeUserManagement({ action: 'invite', email, role });
}

export async function setInventoryUserRole(userId, role) {
  return invokeUserManagement({ action: 'set-role', userId, role });
}

async function invokeUserManagement(body) {
  const { data, error } = await supabase.functions.invoke('manage-inventory-users', { body });
  if (error) throw databaseError(error, 'Unable to manage inventory access');
  if (data?.error) throw new Error(data.error);
  return data;
}

export function setCachedItemRowHeight(category, id, rowHeight) {
  items[category] = items[category].map((item) =>
    item.id === id ? { ...item, rowHeight } : item
  );
}

export function getTheme() {
  return localStorage.getItem(THEME_KEY);
}

export function setTheme(theme) {
  localStorage.setItem(THEME_KEY, theme);
}

function clearInventoryCache() {
  currentProfile = null;
  fields = emptyCategoryMap();
  items = emptyCategoryMap();
}
