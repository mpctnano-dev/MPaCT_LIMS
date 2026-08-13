export const PURCHASE_SOURCE_TYPES = Object.freeze([
  { value: 'invoice', label: 'Invoice' },
  { value: 'receipt', label: 'Receipt' },
  { value: 'purchase_order', label: 'Purchase order' },
  { value: 'shipment_notice', label: 'Shipment notice' },
  { value: 'manual', label: 'Manual record' },
]);

export const PURCHASE_FIELDS = Object.freeze([
  {
    path: 'source_document_type',
    label: 'Source type',
    type: 'select',
    options: PURCHASE_SOURCE_TYPES,
    required: true,
  },
  {
    path: 'source_document_number',
    label: 'Document number',
    type: 'text',
    required: true,
    maxLength: 200,
  },
  { path: 'document_date', label: 'Document date', type: 'date', required: true },
  { path: 'vendor_id', label: 'Vendor', type: 'vendor' },
  {
    path: 'vendor_name_snapshot',
    label: 'Vendor name on source',
    type: 'text',
    maxLength: 250,
  },
  { path: 'quantity', label: 'Purchased quantity', type: 'number', required: true, step: '0.001' },
  { path: 'purchase_uom', label: 'Purchase unit', type: 'text', required: true, maxLength: 50 },
  { path: 'unit_price', label: 'Unit price', type: 'number', step: '0.0001' },
  { path: 'currency_code', label: 'Currency', type: 'currency', required: true, maxLength: 3 },
  {
    path: 'source_line_number',
    label: 'Source line',
    type: 'text',
    maxLength: 100,
    advanced: true,
  },
  { path: 'purchased_on', label: 'Purchase date', type: 'date', advanced: true },
  { path: 'received_on', label: 'Received date', type: 'date', advanced: true },
  {
    path: 'stock_quantity_per_purchase_uom',
    label: 'Stock quantity per purchase unit',
    type: 'number',
    step: '0.001',
    advanced: true,
  },
  {
    path: 'stock_uom',
    label: 'Stock unit',
    type: 'text',
    maxLength: 50,
    advanced: true,
  },
  { path: 'line_subtotal', label: 'Line subtotal', type: 'number', step: '0.01', advanced: true },
  { path: 'total_cost', label: 'Recorded total', type: 'number', step: '0.01', advanced: true },
  {
    path: 'purchase_order',
    label: 'Internal purchase order',
    type: 'text',
    maxLength: 100,
    advanced: true,
  },
  {
    path: 'vendor_item_code',
    label: 'Vendor item code',
    type: 'text',
    maxLength: 200,
    advanced: true,
  },
  { path: 'owner_staff_id', label: 'Owner at purchase', type: 'staff', advanced: true },
  {
    path: 'funding_source',
    label: 'Funding source at purchase',
    type: 'text',
    maxLength: 200,
    advanced: true,
  },
  {
    path: 'source_url',
    label: 'Source URL',
    type: 'url',
    maxLength: 2048,
    advanced: true,
  },
  { path: 'notes', label: 'Notes', type: 'textarea', maxLength: 2000, advanced: true },
]);

export function buildConsumablePurchasePatch(rawValues) {
  const patch = {};
  for (const definition of PURCHASE_FIELDS) {
    const raw = rawValues[definition.path];
    const value = typeof raw === 'string' ? raw.trim() : raw;
    if (value == null || value === '') {
      if (definition.required) throw new Error(`${definition.label} is required.`);
      patch[definition.path] = null;
      continue;
    }

    if (definition.type === 'number') {
      const number = Number(value);
      const minimum = definition.path === 'quantity' ? Number.MIN_VALUE : 0;
      if (!Number.isFinite(number) || number < minimum) {
        throw new Error(`${definition.label} must be ${definition.path === 'quantity' ? 'greater than 0' : '0 or greater'}.`);
      }
      patch[definition.path] = number;
      continue;
    }
    if (['vendor', 'staff'].includes(definition.type)) {
      const recordId = Number(value);
      if (!Number.isSafeInteger(recordId) || recordId <= 0) {
        throw new Error(`${definition.label} selection is invalid.`);
      }
      patch[definition.path] = recordId;
      continue;
    }
    if (definition.type === 'select') {
      if (!definition.options.some((option) => option.value === value)) {
        throw new Error(`${definition.label} selection is invalid.`);
      }
      patch[definition.path] = value;
      continue;
    }
    if (definition.type === 'date') {
      const today = new Date().toLocaleDateString('en-CA');
      if (value > today) throw new Error(`${definition.label} cannot be in the future.`);
      patch[definition.path] = value;
      continue;
    }
    if (definition.type === 'currency') {
      const currency = String(value).toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) {
        throw new Error('Currency must be a three-letter code such as USD.');
      }
      patch[definition.path] = currency;
      continue;
    }
    if (definition.type === 'url') {
      let url;
      try {
        url = new URL(String(value));
      } catch {
        throw new Error(`${definition.label} must be an https URL.`);
      }
      if (url.protocol !== 'https:') throw new Error(`${definition.label} must be an https URL.`);
    }
    if (definition.maxLength && String(value).length > definition.maxLength) {
      throw new Error(`${definition.label} must be ${definition.maxLength} characters or fewer.`);
    }
    patch[definition.path] = String(value);
  }

  if (
    patch.received_on
    && patch.purchased_on
    && patch.received_on < patch.purchased_on
  ) {
    throw new Error('Received date cannot be before the purchase date.');
  }
  const hasStockQuantity = patch.stock_quantity_per_purchase_uom != null;
  const hasStockUnit = patch.stock_uom != null;
  if (hasStockQuantity !== hasStockUnit) {
    throw new Error('Stock quantity and stock unit must be provided together.');
  }
  return patch;
}
