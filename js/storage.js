const FIELDS_KEY = 'nau_inventory_fields';
const ITEMS_KEY = 'nau_inventory_items';
const THEME_KEY = 'nau_inventory_theme';

const emptyCategoryMap = () => ({ equipment: [], consumable: [], accessory: [] });

function readJSON(key, fallback) {
  const raw = localStorage.getItem(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    // Corrupt/hand-edited localStorage shouldn't crash the page. Fall back
    // to a safe default and let the user re-enter data.
    return fallback;
  }
}

function writeJSON(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

export function getFields() {
  return readJSON(FIELDS_KEY, emptyCategoryMap());
}

export function setFields(fields) {
  writeJSON(FIELDS_KEY, fields);
}

export function getItems() {
  return readJSON(ITEMS_KEY, emptyCategoryMap());
}

export function setItems(items) {
  writeJSON(ITEMS_KEY, items);
}

export function getTheme() {
  return localStorage.getItem(THEME_KEY);
}

export function setTheme(theme) {
  localStorage.setItem(THEME_KEY, theme);
}
