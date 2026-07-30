import {
  deleteConsumablePurchase,
  getWorkspace,
  loadConsumablePurchaseHistory,
  saveConsumablePurchase,
  updateConsumablePurchase,
} from './storage.js?v=20260730-source-records-8';
import { element } from './record-fields.js';
import {
  PURCHASE_FIELDS,
  PURCHASE_SOURCE_TYPES,
  buildConsumablePurchasePatch,
} from './purchase-history-model.js?v=20260729-procurement-history-6';

const purchaseSourceLabels = new Map(
  PURCHASE_SOURCE_TYPES.map((option) => [option.value, option.label])
);

export function attachPurchaseHistory(section, record, { confirmAction } = {}) {
  const workspace = getWorkspace();
  if (!section || !record?.consumable_id || !workspace?.capabilities.financialRead) return;

  const history = {
    consumableId: record.consumable_id,
    record,
    records: [],
    cursor: null,
    count: null,
    loaded: false,
    loading: false,
    node: element('div', 'purchase-history'),
    toggle: element('button', 'purchase-history-toggle'),
    panel: element('div', 'purchase-history-panel'),
    status: element('p', 'section-edit-status'),
    body: element('div', 'purchase-history-body'),
    addButton: element('button', 'section-edit-button', 'Add source record'),
    moreButton: element('button', 'btn btn-secondary purchase-history-more', 'Load older records'),
    confirmAction,
    openForm: null,
  };

  const panelId = `purchase-history-${record.consumable_id}`;
  history.toggle.type = 'button';
  history.toggle.setAttribute('aria-expanded', 'false');
  history.toggle.setAttribute('aria-controls', panelId);
  history.toggle.append(
    element('span', 'purchase-history-title', 'Source records'),
    element('span', 'purchase-history-summary', 'Invoices, receipts, purchase orders, and shipment notices'),
    element('span', 'purchase-history-chevron')
  );
  history.panel.id = panelId;
  history.panel.hidden = true;
  history.status.setAttribute('role', 'alert');
  history.status.tabIndex = -1;
  history.addButton.type = 'button';
  history.addButton.textContent = 'Add source';
  history.addButton.hidden = !workspace.capabilities.inventoryWrite;
  history.addButton.addEventListener('click', () => openPurchaseForm(history, null));
  history.moreButton.type = 'button';
  history.moreButton.hidden = true;
  history.moreButton.addEventListener('click', () => loadPage(history, history.cursor));
  history.toggle.addEventListener('click', async () => {
    const opening = history.toggle.getAttribute('aria-expanded') !== 'true';
    history.toggle.setAttribute('aria-expanded', String(opening));
    history.panel.hidden = !opening;
    if (opening && !history.loaded) await loadPage(history, null);
  });

  const actions = element('div', 'purchase-history-actions');
  actions.append(history.addButton);
  history.panel.append(actions, history.status, history.body, history.moreButton);
  history.node.append(history.toggle, history.panel);
  section.querySelector('.record-section-body')?.append(history.node);
}

async function loadPage(history, cursor) {
  if (history.loading) return;
  history.loading = true;
  history.moreButton.disabled = true;
  if (!history.loaded) {
    history.body.replaceChildren(element('p', 'section-empty', 'Loading source records…'));
  }

  try {
    const page = await loadConsumablePurchaseHistory(history.consumableId, cursor);
    history.records = cursor ? [...history.records, ...(page.records ?? [])] : (page.records ?? []);
    history.cursor = page.next_cursor ?? null;
    history.count = Number(page.purchase_count ?? history.records.length);
    history.loaded = true;
    history.status.textContent = '';
    renderHistory(history);
  } catch (error) {
    history.body.replaceChildren();
    history.status.textContent = error.message;
    history.status.focus();
  } finally {
    history.loading = false;
    history.moreButton.disabled = false;
  }
}

function renderHistory(history) {
  const summary = history.toggle.querySelector('.purchase-history-summary');
  history.moreButton.hidden = history.cursor == null;
  summary.textContent = history.count === 1 ? '1 source record' : `${history.count} source records`;

  if (history.records.length === 0) {
    history.body.replaceChildren(element('p', 'section-empty', 'No source records have been added.'));
    return;
  }

  const latest = history.records[0];
  summary.textContent = [
    `${history.count} ${history.count === 1 ? 'record' : 'records'}`,
    `Latest ${sourceTypeLabel(latest.source_document_type).toLocaleLowerCase()} ${latest.document_date}`,
    latest.vendor_name || 'Supplier not recorded',
  ].join(' · ');

  history.body.replaceChildren(createPurchaseTable(history));
}

function createPurchaseTable(history) {
  const canWrite = getWorkspace().capabilities.inventoryWrite;
  const wrapper = element('div', 'purchase-table-wrap');
  const table = element('table', 'purchase-table');
  const caption = element('caption', null, 'Consumable source records');
  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  const labels = ['Date', 'Type', 'Reference', 'Supplier', 'Quantity', 'Unit price', 'Total', 'Owner / funding'];
  if (canWrite) labels.push('Actions');
  for (const label of labels) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = label;
    headRow.append(cell);
  }
  head.append(headRow);

  const body = document.createElement('tbody');
  for (const record of history.records) {
    const row = document.createElement('tr');
    row.dataset.purchaseHistoryId = String(record.purchase_history_id);
    appendCell(row, record.document_date);
    appendCell(row, sourceTypeLabel(record.source_document_type));
    appendCell(
      row,
      record.source_line_number
        ? `${record.source_document_number} · line ${record.source_line_number}`
        : record.source_document_number
    );
    appendCell(row, record.vendor_name || 'Not recorded');
    appendCell(row, `${formatQuantity(record.quantity)} ${record.purchase_uom}`);
    appendCell(row, formatMoney(record.unit_price, record.currency_code));
    appendCell(row, record.total_cost == null ? 'Not recorded' : formatMoney(record.total_cost, record.currency_code));
    appendCell(
      row,
      [record.owner_name, record.funding_source].filter(Boolean).join(' · ') || 'Not recorded'
    );
    if (canWrite) appendActionCell(row, history, record);
    body.append(row);
  }
  table.append(caption, head, body);
  wrapper.append(table);
  return wrapper;
}

function appendCell(row, value) {
  const cell = document.createElement('td');
  cell.textContent = value;
  row.append(cell);
}

function appendActionCell(row, history, record) {
  const cell = document.createElement('td');
  const actions = element('div', 'purchase-row-actions');
  const editButton = element('button', 'purchase-row-action', 'Edit');
  editButton.type = 'button';
  editButton.setAttribute('aria-label', `Edit source ${record.source_document_number}`);
  editButton.addEventListener('click', () => openPurchaseForm(history, record));

  const deleteButton = element('button', 'purchase-row-action purchase-row-delete', 'Delete');
  deleteButton.type = 'button';
  deleteButton.setAttribute('aria-label', `Delete source ${record.source_document_number}`);
  deleteButton.addEventListener('click', () => deletePurchaseRecord(history, record, deleteButton));

  actions.append(editButton, deleteButton);
  cell.append(actions);
  row.append(cell);
}

async function deletePurchaseRecord(history, record, deleteButton) {
  if (typeof history.confirmAction !== 'function') return;
  const confirmed = await history.confirmAction({
    title: 'Delete this source record?',
    message: `Source ${record.source_document_number} will be removed from this consumable. The deletion remains in the inventory audit log.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!confirmed) return;

  history.status.textContent = 'Deleting source record…';
  deleteButton.disabled = true;
  try {
    await deleteConsumablePurchase(record.purchase_history_id, record.updated_at);
    closePurchaseForm(history);
    await loadPage(history, null);
    history.status.textContent = 'Source record deleted.';
    history.addButton.focus();
  } catch (error) {
    history.status.textContent = error.message;
    history.status.focus();
  } finally {
    deleteButton.disabled = false;
  }
}

function openPurchaseForm(history, sourceRecord) {
  closePurchaseForm(history);
  const form = element('form', 'section-edit-form purchase-form');
  const fields = element('div', 'field-list inline-field-list');
  for (const definition of PURCHASE_FIELDS.filter((field) => !field.advanced)) {
    fields.append(createFormRow(definition, history, sourceRecord));
  }

  const priceHelp = element(
    'p',
    'editor-help purchase-total-help',
    'Leave blank if the source document does not show a unit price.'
  );
  fields.querySelector('[name="unit_price"]')?.after(priceHelp);

  const details = element('details', 'purchase-form-details');
  const detailsSummary = element('summary', null, 'Additional document fields');
  const detailFields = element('div', 'field-list inline-field-list purchase-form-detail-fields');
  for (const definition of PURCHASE_FIELDS.filter((field) => field.advanced)) {
    detailFields.append(createFormRow(definition, history, sourceRecord));
  }
  const totalHelp = element(
    'p',
    'editor-help purchase-total-help',
    'Enter subtotal and total exactly as shown on the source document.'
  );
  detailFields.querySelector('[name="total_cost"]')?.after(totalHelp);
  details.append(detailsSummary, detailFields);

  const status = element('p', 'section-edit-status');
  status.setAttribute('role', 'alert');
  status.tabIndex = -1;
  const actions = element('div', 'section-edit-actions');
  const cancel = element('button', 'btn btn-secondary', 'Cancel');
  cancel.type = 'button';
  const save = element('button', 'btn btn-primary', sourceRecord ? 'Save changes' : 'Add source');
  save.type = 'submit';
  actions.append(cancel, save);
  form.append(fields, details, status, actions);

  const clientRequestId = sourceRecord ? null : crypto.randomUUID();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    status.textContent = '';
    try {
      const patch = buildConsumablePurchasePatch(
        Object.fromEntries(new FormData(form).entries())
      );
      save.disabled = true;
      status.textContent = 'Saving source record…';
      if (sourceRecord) {
        await updateConsumablePurchase(
          sourceRecord.purchase_history_id,
          sourceRecord.updated_at,
          patch
        );
      } else {
        await saveConsumablePurchase(history.consumableId, clientRequestId, patch);
      }
      closePurchaseForm(history);
      await loadPage(history, null);
      history.addButton.focus();
    } catch (error) {
      status.textContent = error.message;
      status.focus();
    } finally {
      save.disabled = false;
    }
  });
  cancel.addEventListener('click', () => {
    closePurchaseForm(history);
    history.addButton.focus();
  });

  history.panel.querySelector('.purchase-history-actions').after(form);
  history.openForm = form;
  requestAnimationFrame(() => form.querySelector('input, select, textarea')?.focus());
}

function createFormRow(definition, history, sourceRecord) {
  const row = element('div', 'field-row inline-field-row');
  if (definition.type === 'textarea') row.classList.add('inline-field-wide');
  const inputId = [
    'purchase',
    history.consumableId,
    sourceRecord?.purchase_history_id ?? 'new',
    definition.path,
  ].join('-');
  const label = element('label', 'field-label', definition.label);
  label.htmlFor = inputId;
  const value = element('div', 'field-value inline-field-value');
  value.append(createControl(definition, history, sourceRecord, inputId));
  row.append(label, value);
  return row;
}

function createControl(definition, history, sourceRecord, inputId) {
  const editing = sourceRecord != null;
  const currentValue = definition.path === 'vendor_name_snapshot'
    ? sourceRecord?.vendor_name_snapshot ?? sourceRecord?.vendor_name ?? ''
    : sourceRecord?.[definition.path] ?? '';
  let control;
  if (definition.type === 'vendor') {
    control = document.createElement('select');
    control.append(new Option('Not provided', ''));
    for (const vendor of getWorkspace().vendors) {
      control.append(new Option(vendor.name, String(vendor.vendor_id)));
    }
    control.value = String(editing ? currentValue : (history.record.vendor_id ?? ''));
  } else if (definition.type === 'staff') {
    control = document.createElement('select');
    control.append(new Option('Not provided', ''));
    for (const member of getWorkspace().staff) {
      control.append(new Option(member.name, String(member.staff_id)));
    }
    control.value = String(editing ? currentValue : (history.record.custodian_id ?? ''));
  } else if (definition.type === 'select') {
    control = document.createElement('select');
    for (const option of definition.options) {
      control.append(new Option(option.label, option.value));
    }
    if (editing) control.value = String(currentValue);
  } else if (definition.type === 'textarea') {
    control = document.createElement('textarea');
    control.rows = 3;
    control.value = String(currentValue);
  } else {
    control = document.createElement('input');
    control.type = definition.type === 'currency' ? 'text' : definition.type;
    if (editing) control.value = String(currentValue);
    if (definition.type === 'date') {
      control.max = new Date().toLocaleDateString('en-CA');
      if (!editing && definition.path === 'document_date') control.value = control.max;
    }
    if (definition.type === 'number') {
      control.min = ['quantity', 'stock_quantity_per_purchase_uom'].includes(definition.path)
        ? '0.001'
        : '0';
      control.step = definition.step;
      control.inputMode = 'decimal';
    }
    if (!editing && definition.path === 'purchase_uom') {
      control.value = history.record.unit_of_measure ?? '';
    }
    if (!editing && definition.path === 'vendor_name_snapshot') {
      control.value = history.record.vendor_name || history.record.seller || '';
    }
    if (!editing && definition.path === 'funding_source') {
      control.value = history.record.funding_source ?? '';
    }
    if (definition.type === 'currency') {
      if (!editing) control.value = 'USD';
      control.autocapitalize = 'characters';
      control.pattern = '[A-Za-z]{3}';
    }
  }
  control.id = inputId;
  control.name = definition.path;
  if (definition.required) control.required = true;
  if (definition.maxLength) control.maxLength = definition.maxLength;
  return control;
}

function closePurchaseForm(history) {
  history.openForm?.remove();
  history.openForm = null;
}

function formatMoney(value, currency) {
  if (value == null || value === '') return 'Not recorded';
  const numericValue = Number(value);
  const currencyCode = currency || 'USD';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currencyCode,
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    }).format(numericValue);
  } catch {
    return `${currencyCode} ${new Intl.NumberFormat(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4,
    }).format(numericValue)}`;
  }
}

function formatQuantity(value) {
  return new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 3,
  }).format(Number(value));
}

function sourceTypeLabel(value) {
  return purchaseSourceLabels.get(value) ?? 'Source record';
}
