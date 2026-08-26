export const VERSION_FIELDS = Object.freeze([
  { path: 'version_label', label: 'Version', type: 'text', required: true, maxLength: 100 },
  { path: 'adopted_on', label: 'Put into service', type: 'date', required: true },
  { path: 'is_current', label: 'Present version', type: 'boolean' },
  { path: 'release_date', label: 'Vendor release date', type: 'date' },
  { path: 'retired_on', label: 'Retired', type: 'date' },
  { path: 'notes', label: 'Notes', type: 'textarea', maxLength: 2000 },
]);

export function buildSoftwareVersionPatch(rawValues) {
  const patch = {};
  for (const definition of VERSION_FIELDS) {
    if (definition.type === 'boolean') {
      patch[definition.path] = rawValues[definition.path] === 'true';
      continue;
    }

    const raw = rawValues[definition.path];
    const value = typeof raw === 'string' ? raw.trim() : raw;
    if (value == null || value === '') {
      if (definition.required) throw new Error(`${definition.label} is required.`);
      patch[definition.path] = null;
      continue;
    }

    if (definition.type === 'date') {
      const today = new Date().toLocaleDateString('en-CA');
      if (value > today) throw new Error(`${definition.label} cannot be in the future.`);
      patch[definition.path] = value;
      continue;
    }
    if (definition.maxLength && String(value).length > definition.maxLength) {
      throw new Error(`${definition.label} must be ${definition.maxLength} characters or fewer.`);
    }
    patch[definition.path] = String(value);
  }

  if (patch.retired_on && patch.retired_on < patch.adopted_on) {
    throw new Error('Retired date cannot be before the date it was put into service.');
  }
  if (patch.release_date && patch.release_date > patch.adopted_on) {
    throw new Error('Vendor release date cannot be after the date it was put into service.');
  }
  if (patch.is_current && patch.retired_on) {
    throw new Error('A retired version cannot also be the present version.');
  }
  return patch;
}
