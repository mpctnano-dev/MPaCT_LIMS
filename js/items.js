import { deleteEquipment, getItems, saveEquipment, setCachedItemRowHeight } from './storage.js';

export function getItemsForCategory(category) {
  return getItems()[category] ?? [];
}

export function getItem(category, id) {
  return getItemsForCategory(category).find((item) => item.id === String(id));
}

export function setItemRowHeight(category, id, rowHeight) {
  setCachedItemRowHeight(category, id, rowHeight);
}

export async function saveItem(category, { id, values, links = [] }) {
  if (category !== 'equipment') {
    throw new Error(`${category} persistence is not available in Phase 1`);
  }
  if (links.length > 0) {
    throw new Error('Cross-category links are not available in Phase 1');
  }
  return saveEquipment({ id, values });
}

export async function deleteItem(category, id) {
  if (category !== 'equipment') {
    throw new Error(`${category} persistence is not available in Phase 1`);
  }
  return deleteEquipment(id);
}
