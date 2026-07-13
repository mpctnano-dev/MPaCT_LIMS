import {
  createFieldDefinition,
  getFields,
  reorderFieldDefinitions,
  updateFieldDefinition,
} from './storage.js';

const ADDABLE_KINDS = ['text', 'number', 'date'];

export function getFieldsForCategory(category) {
  return getFields()[category] ?? [];
}

export async function addField(category, { label, kind, options }) {
  if (!ADDABLE_KINDS.includes(kind)) {
    throw new Error(`Field kind "${kind}" is not allowed for staff-added fields`);
  }

  const categoryFields = getFieldsForCategory(category);
  const key = toFieldKey(label);
  if (!key) throw new Error('Field label must include at least one letter or number');
  if (label.trim().length > 80) throw new Error('Field label must be 80 characters or fewer');

  const normalizedLabel = label.trim().toLocaleLowerCase();
  if (categoryFields.some((field) => field.label.toLocaleLowerCase() === normalizedLabel)) {
    throw new Error(`A field named "${label.trim()}" already exists in this category`);
  }
  if (categoryFields.some((field) => field.key === key)) {
    throw new Error('A similar field name already exists in this category');
  }

  return createFieldDefinition(category, {
    key,
    label,
    kind,
    showOnHome: false,
    position: (categoryFields.length + 1) * 10,
    options,
  });
}

export function setFieldShowOnHome(category, fieldId, showOnHome) {
  return updateFieldDefinition(category, fieldId, { showOnHome });
}

export function setFieldWidth(category, fieldId, width) {
  return updateFieldDefinition(category, fieldId, { width });
}

export async function reorderFields(category, orderedFieldIds) {
  const fields = getFieldsForCategory(category);
  const missingIds = fields
    .filter((field) => !orderedFieldIds.includes(field.id))
    .map((field) => field.id);
  await reorderFieldDefinitions(category, [...orderedFieldIds, ...missingIds]);
}

function toFieldKey(label) {
  return label
    .normalize('NFKD')
    .trim()
    .replace(/[^a-zA-Z0-9 ]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .map((word, index) => (
      index === 0
        ? word.toLowerCase()
        : word[0].toUpperCase() + word.slice(1).toLowerCase()
    ))
    .join('')
    .slice(0, 63);
}
