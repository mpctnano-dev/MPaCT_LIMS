export const INVENTORY_ROLES = Object.freeze(['admin', 'editor', 'viewer']);

export function canEditInventory(role) {
  return role === 'admin' || role === 'editor';
}

export function canManageUsers(role) {
  return role === 'admin';
}
