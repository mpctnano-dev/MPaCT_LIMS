import {
  getWorkspace,
  loadEquipmentServiceHistory,
  saveEquipmentServiceRecord,
  voidEquipmentServiceRecord,
} from './storage.js?v=20260730-source-records-8';
import {
  SERVICE_RECORD_FIELDS,
  isFieldVisible,
} from './workspace-schema.js';
import {
  DOWNTIME_UNITS,
  SERVICE_DATE_FLOOR,
  SERVICE_RECORD_EDITOR_FIELDS,
  buildServiceRecordPatch,
  combineDowntime,
  splitDowntime,
} from './inventory-editor.js?v=20260729-photo-ui-4';
import { createFieldRow, element, renderFieldValue, slug } from './record-fields.js';

const VOID_FIELDS = Object.freeze([
  { label: 'Voided by', path: 'voided_by_name', type: 'text' },
  { label: 'Voided on', path: 'voided_at', type: 'timestamp' },
  { label: 'Reason for voiding', path: 'void_reason', type: 'longtext' },
]);

const VOID_REASON_MAX_LENGTH = 500;

// The maintenance datasheet above the list shows this same rollup, but it was
// drawn when the record opened. Without repainting these two cells it keeps
// reporting the previous last service until the record is closed and reopened.
const SUMMARY_CELLS = Object.freeze([
  { path: 'service_summary.last_service_date', key: 'last_service_date', type: 'date' },
  { path: 'service_summary.last_service_type_label', key: 'last_service_type_label', type: 'text' },
]);

export function attachServiceHistory(section, record) {
  if (!section || !record?.equipment_id) return;

  const history = {
    section,
    equipmentId: record.equipment_id,
    records: [],
    cursor: null,
    validCount: 0,
    openForm: null,
    node: element('div', 'service-history'),
    count: element('span', 'section-count', '0'),
    status: element('p', 'section-edit-status'),
    entries: element('div', 'service-history-entries'),
    addButton: element('button', 'section-edit-button', 'Add service record'),
    moreButton: element('button', 'btn btn-secondary service-history-more', 'Load older records'),
  };

  history.status.setAttribute('role', 'alert');
  history.status.tabIndex = -1;
  history.addButton.type = 'button';
  history.addButton.hidden = !getWorkspace().capabilities.inventoryWrite;
  history.addButton.addEventListener('click', () => openRecordForm(history, null));
  history.moreButton.type = 'button';
  history.moreButton.hidden = true;
  history.moreButton.addEventListener('click', () => loadPage(history, history.cursor));

  const heading = element('h4', 'record-section-title');
  heading.append(element('span', 'record-section-label', 'Service records'), history.count);
  const header = element('div', 'record-section-header service-history-header');
  header.append(heading, history.addButton);

  history.entries.append(element('p', 'section-empty', 'Loading service records…'));
  history.node.append(header, history.status, history.entries, history.moreButton);
  section.append(history.node);

  loadPage(history, null);
}

async function loadPage(history, cursor) {
  history.moreButton.disabled = true;
  try {
    const page = await loadEquipmentServiceHistory(history.equipmentId, cursor);
    history.records = cursor ? [...history.records, ...(page.records ?? [])] : (page.records ?? []);
    history.cursor = page.next_cursor ?? null;
    history.validCount = Number(page.service_summary?.valid_record_count ?? 0);
    history.status.textContent = '';
    renderEntries(history);
    syncSummaryCells(history, page.service_summary);
  } catch (error) {
    history.entries.replaceChildren();
    history.status.textContent = error.message;
  } finally {
    history.moreButton.disabled = false;
  }
}

function renderEntries(history) {
  const canWrite = getWorkspace().capabilities.inventoryWrite;
  const canVoid = getWorkspace().capabilities.accessManage;

  history.count.textContent = String(history.validCount);
  history.moreButton.hidden = history.cursor == null;

  if (history.records.length === 0) {
    history.entries.replaceChildren(element('p', 'section-empty', 'No service records have been added.'));
    return;
  }

  const collection = element('div', 'record-collection');
  for (const serviceRecord of history.records) {
    collection.append(createEntry(history, serviceRecord, { canWrite, canVoid }));
  }
  history.entries.replaceChildren(collection);
}

function syncSummaryCells(history, summary) {
  for (const cell of SUMMARY_CELLS) {
    const target = history.section.querySelector(`[data-field-path="${cell.path}"] .field-value`);
    if (!target) continue;
    target.textContent = '';
    renderFieldValue(target, summary?.[cell.key], cell.type);
  }
}

// A record carries a dozen fields, so a full history would run pages long if
// every one were laid out. Each collapses to the line a reader scans for date,
// work performed, and provider, then opens on demand.
function createEntry(history, serviceRecord, { canWrite, canVoid }) {
  const entry = element('article', 'collection-entry service-entry');
  entry.dataset.serviceLogId = String(serviceRecord.service_log_id);

  const detailId = `service-detail-${serviceRecord.service_log_id}`;
  const summary = element('button', 'service-entry-summary');
  summary.type = 'button';
  summary.setAttribute('aria-expanded', 'false');
  summary.setAttribute('aria-controls', detailId);
  summary.append(
    element('span', 'service-entry-date', serviceRecord.date_service_performed ?? 'Not provided'),
    element('span', 'service-entry-type', serviceRecord.service_type_label ?? 'Service record')
  );

  const performedBy = serviceRecord.vendor_name ?? serviceRecord.performed_by_staff_name;
  if (performedBy) summary.append(element('span', 'service-entry-who', performedBy));

  if (serviceRecord.is_voided) {
    const badge = element('span', 'status-badge', 'Voided');
    badge.dataset.tone = 'attention';
    summary.append(badge);
  }

  const chevron = element('span', 'service-entry-chevron');
  chevron.setAttribute('aria-hidden', 'true');
  summary.append(chevron);

  const detail = element('div', 'service-entry-detail');
  detail.id = detailId;
  detail.hidden = true;
  summary.addEventListener('click', () => {
    const open = summary.getAttribute('aria-expanded') === 'true';
    summary.setAttribute('aria-expanded', String(!open));
    detail.hidden = open;
  });

  const list = element('dl', 'field-list compact');
  const fields = (serviceRecord.is_voided
    ? [...SERVICE_RECORD_FIELDS, ...VOID_FIELDS]
    : SERVICE_RECORD_FIELDS
  ).filter((field) => (
    isFieldVisible('service', field.path, getWorkspace().capabilities)
  ));
  for (const field of fields) list.append(createFieldRow(field, serviceRecord[field.path]));
  detail.append(list);

  entry.append(summary, detail);
  if (serviceRecord.is_voided || !(canWrite || canVoid)) return entry;

  const actions = element('div', 'collection-entry-actions');
  if (canWrite) {
    const editButton = element('button', 'section-edit-button', 'Edit');
    editButton.type = 'button';
    editButton.addEventListener('click', () => openRecordForm(history, serviceRecord));
    actions.append(editButton);
  }
  if (canVoid) {
    const voidButton = element('button', 'section-edit-button', 'Void');
    voidButton.type = 'button';
    voidButton.addEventListener('click', () => openVoidForm(history, serviceRecord));
    actions.append(voidButton);
  }
  detail.append(actions);
  return entry;
}

function openRecordForm(history, serviceRecord) {
  closeOpenForm(history);

  const form = element('form', 'section-edit-form service-record-form');
  const idPrefix = `service-${serviceRecord ? serviceRecord.service_log_id : 'new'}`;
  const fields = element('div', 'field-list inline-field-list');
  for (const fieldDefinition of SERVICE_RECORD_EDITOR_FIELDS) {
    fields.append(createFormRow(fieldDefinition, serviceRecord, idPrefix));
  }

  const status = element('p', 'section-edit-status');
  status.setAttribute('role', 'alert');
  status.tabIndex = -1;
  const actions = element('div', 'section-edit-actions');
  const cancelButton = element('button', 'btn btn-secondary', 'Cancel');
  cancelButton.type = 'button';
  const saveButton = element('button', 'btn btn-primary', serviceRecord ? 'Save service record' : 'Add service record');
  saveButton.type = 'submit';
  actions.append(cancelButton, saveButton);
  form.append(fields, status, actions);

  // A retry after a timeout has to present the id the first attempt used, or the
  // database treats it as a second service visit and stores the work twice.
  const clientRequestId = crypto.randomUUID();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saveButton.disabled) return;
    status.textContent = '';
    try {
      const patch = buildServiceRecordPatch(collectFormValues(form), serviceRecord);
      if (Object.keys(patch).length === 0) {
        closeOpenForm(history);
        return;
      }
      saveButton.disabled = true;
      status.textContent = 'Saving service record…';
      await saveEquipmentServiceRecord(history.equipmentId, {
        serviceLogId: serviceRecord?.service_log_id ?? null,
        expectedUpdatedAt: serviceRecord?.updated_at ?? null,
        clientRequestId,
        patch,
      });
      closeOpenForm(history);
      await loadPage(history, null);
      history.addButton.focus();
    } catch (error) {
      status.textContent = error.message;
      status.focus();
    } finally {
      saveButton.disabled = false;
    }
  });
  cancelButton.addEventListener('click', () => {
    closeOpenForm(history);
    history.addButton.focus();
  });

  showForm(history, form, serviceRecord);
}

function openVoidForm(history, serviceRecord) {
  closeOpenForm(history);

  const form = element('form', 'section-edit-form service-void-form');
  const inputId = `service-void-${serviceRecord.service_log_id}`;
  const fields = element('div', 'field-list inline-field-list');
  const row = element('div', 'field-row inline-field-row inline-field-wide');
  const label = element('label', 'field-label', 'Reason for voiding');
  label.htmlFor = inputId;
  const reason = document.createElement('textarea');
  reason.id = inputId;
  reason.name = 'void_reason';
  reason.rows = 3;
  reason.required = true;
  reason.maxLength = VOID_REASON_MAX_LENGTH;
  const value = element('div', 'field-value inline-field-value');
  value.append(reason);
  const help = element('p', 'editor-help', 'A voided record stays in the history and stops counting toward the service summary.');
  help.id = `${inputId}-help`;
  reason.setAttribute('aria-describedby', help.id);
  value.append(help);
  row.append(label, value);
  fields.append(row);

  const status = element('p', 'section-edit-status');
  status.setAttribute('role', 'alert');
  status.tabIndex = -1;
  const actions = element('div', 'section-edit-actions');
  const cancelButton = element('button', 'btn btn-secondary', 'Cancel');
  cancelButton.type = 'button';
  const voidButton = element('button', 'btn btn-danger', 'Void service record');
  voidButton.type = 'submit';
  actions.append(cancelButton, voidButton);
  form.append(fields, status, actions);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (voidButton.disabled) return;
    status.textContent = '';
    try {
      voidButton.disabled = true;
      status.textContent = 'Voiding service record…';
      await voidEquipmentServiceRecord(
        serviceRecord.service_log_id,
        serviceRecord.updated_at,
        reason.value.trim()
      );
      closeOpenForm(history);
      await loadPage(history, null);
      history.addButton.focus();
    } catch (error) {
      status.textContent = error.message;
      status.focus();
    } finally {
      voidButton.disabled = false;
    }
  });
  cancelButton.addEventListener('click', () => {
    closeOpenForm(history);
    history.addButton.focus();
  });

  showForm(history, form, serviceRecord);
}

function showForm(history, form, serviceRecord) {
  const anchor = serviceRecord
    ? history.entries.querySelector(`[data-service-log-id="${serviceRecord.service_log_id}"]`)
    : null;
  if (anchor) anchor.after(form);
  else history.entries.before(form);
  history.openForm = form;
  requestAnimationFrame(() => form.querySelector('input, select, textarea')?.focus());
}

function closeOpenForm(history) {
  history.openForm?.remove();
  history.openForm = null;
}

function createFormRow(fieldDefinition, serviceRecord, idPrefix) {
  const inputId = `editor-${idPrefix}-${slug(fieldDefinition.path)}`;
  const row = element('div', 'field-row inline-field-row');
  if (fieldDefinition.type === 'textarea') row.classList.add('inline-field-wide');
  const label = element('label', 'field-label', fieldDefinition.label);
  label.htmlFor = inputId;
  const value = element('div', 'field-value inline-field-value');
  value.append(createFormControl(fieldDefinition, serviceRecord, inputId));
  row.append(label, value);
  return row;
}

function createFormControl(fieldDefinition, serviceRecord, inputId) {
  const currentValue = serviceRecord?.[fieldDefinition.path] ?? '';

  if (fieldDefinition.type === 'downtime') {
    return createDowntimeControl(currentValue, inputId);
  }

  if (fieldDefinition.type === 'textarea') {
    const textarea = document.createElement('textarea');
    textarea.rows = 4;
    textarea.value = currentValue;
    return finishControl(textarea, fieldDefinition, inputId);
  }

  const options = selectOptions(fieldDefinition.type, currentValue);
  if (options) {
    const select = document.createElement('select');
    select.append(new Option('Not provided', ''));
    for (const option of options) select.append(new Option(option.label, option.value));
    select.value = String(currentValue ?? '');
    return finishControl(select, fieldDefinition, inputId);
  }

  const input = document.createElement('input');
  input.type = fieldDefinition.type;
  input.value = currentValue;
  if (fieldDefinition.type === 'date') {
    // Bounds the year the picker will accept: without them a slipped keystroke
    // ("0112" for "2012") is a date the field and the database both take.
    input.min = SERVICE_DATE_FLOOR;
    input.max = new Date().toLocaleDateString('en-CA');
  }
  if (fieldDefinition.type === 'number') {
    input.step = '0.01';
    input.inputMode = 'decimal';
    input.min = '0';
  }
  if (fieldDefinition.type === 'url') input.placeholder = 'https://';
  if (fieldDefinition.maxLength) input.maxLength = fieldDefinition.maxLength;
  return finishControl(input, fieldDefinition, inputId);
}

function finishControl(control, fieldDefinition, inputId) {
  control.id = inputId;
  control.name = fieldDefinition.path;
  if (fieldDefinition.required) control.required = true;
  return control;
}

function createDowntimeControl(currentValue, inputId) {
  const { amount, unitMinutes } = splitDowntime(currentValue);
  const wrapper = element('div', 'downtime-input');

  const amountInput = document.createElement('input');
  amountInput.id = inputId;
  amountInput.name = 'downtime_amount';
  amountInput.type = 'number';
  amountInput.step = 'any';
  amountInput.min = '0';
  amountInput.inputMode = 'decimal';
  amountInput.value = amount == null ? '' : String(amount);

  const unitSelect = document.createElement('select');
  unitSelect.name = 'downtime_unit';
  unitSelect.setAttribute('aria-label', 'Downtime unit');
  for (const unit of DOWNTIME_UNITS) unitSelect.append(new Option(unit.label, String(unit.minutes)));
  unitSelect.value = String(unitMinutes);

  wrapper.append(amountInput, unitSelect);
  return wrapper;
}

function selectOptions(type, currentValue) {
  const workspace = getWorkspace();
  if (type === 'service-type') {
    return workspace.serviceTypes
      .filter((serviceType) => serviceType.is_active !== false || serviceType.service_type_code === currentValue)
      .map((serviceType) => ({ value: serviceType.service_type_code, label: serviceType.label }));
  }
  if (type === 'vendor') {
    return workspace.vendors.map((vendor) => ({ value: String(vendor.vendor_id), label: vendor.name }));
  }
  if (type === 'staff') {
    return workspace.staff.map((member) => ({ value: String(member.staff_id), label: member.name }));
  }
  return null;
}

function collectFormValues(form) {
  const values = {};
  for (const fieldDefinition of SERVICE_RECORD_EDITOR_FIELDS) {
    if (fieldDefinition.type === 'downtime') {
      values[fieldDefinition.path] = combineDowntime(
        form.elements.downtime_amount.value,
        form.elements.downtime_unit.value
      );
      continue;
    }
    values[fieldDefinition.path] = form.elements[fieldDefinition.path].value;
  }
  return values;
}
