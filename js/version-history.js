import {
  deleteSoftwareVersion,
  getWorkspace,
  loadSoftwareVersionHistory,
  saveSoftwareVersion,
  updateSoftwareVersion,
} from './storage.js';
import { element } from './record-fields.js';
import { VERSION_FIELDS, buildSoftwareVersionPatch } from './version-history-model.js';

export function attachVersionHistory(section, record, { confirmAction } = {}) {
  const workspace = getWorkspace();
  if (!section || !record?.software_id || !workspace) return;

  const history = {
    softwareId: record.software_id,
    record,
    records: [],
    cursor: null,
    count: null,
    loaded: false,
    loading: false,
    node: element('div', 'record-history'),
    toggle: element('button', 'record-history-toggle'),
    panel: element('div', 'record-history-panel'),
    status: element('p', 'section-edit-status'),
    body: element('div', 'record-history-body'),
    addButton: element('button', 'section-edit-button', 'Add version'),
    moreButton: element('button', 'btn btn-secondary record-history-more', 'Load older versions'),
    confirmAction,
    openForm: null,
  };

  const panelId = `version-history-${record.software_id}`;
  history.toggle.type = 'button';
  history.toggle.setAttribute('aria-expanded', 'false');
  history.toggle.setAttribute('aria-controls', panelId);
  history.toggle.append(
    element('span', 'record-history-title', 'Versions'),
    element('span', 'record-history-summary', 'Every version recorded for this software'),
    element('span', 'record-history-chevron')
  );
  history.panel.id = panelId;
  history.panel.hidden = true;
  history.status.setAttribute('role', 'alert');
  history.status.tabIndex = -1;
  history.addButton.type = 'button';
  history.addButton.hidden = !workspace.capabilities.inventoryWrite;
  history.addButton.addEventListener('click', () => openVersionForm(history, null));
  history.moreButton.type = 'button';
  history.moreButton.hidden = true;
  history.moreButton.addEventListener('click', () => loadPage(history, history.cursor));
  history.toggle.addEventListener('click', async () => {
    const opening = history.toggle.getAttribute('aria-expanded') !== 'true';
    history.toggle.setAttribute('aria-expanded', String(opening));
    history.panel.hidden = !opening;
    if (opening && !history.loaded) await loadPage(history, null);
  });

  const actions = element('div', 'record-history-actions');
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
    history.body.replaceChildren(element('p', 'section-empty', 'Loading versions…'));
  }

  try {
    const page = await loadSoftwareVersionHistory(history.softwareId, cursor);
    history.records = cursor ? [...history.records, ...(page.records ?? [])] : (page.records ?? []);
    history.cursor = page.next_cursor ?? null;
    history.count = Number(page.version_summary?.version_count ?? history.records.length);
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
  const summary = history.toggle.querySelector('.record-history-summary');
  history.moreButton.hidden = history.cursor == null;

  if (history.records.length === 0) {
    summary.textContent = 'No versions have been recorded.';
    history.body.replaceChildren(element('p', 'section-empty', 'No versions have been recorded.'));
    return;
  }

  const current = history.records.find((version) => version.is_current);
  summary.textContent = [
    `${history.count} ${history.count === 1 ? 'version' : 'versions'}`,
    current ? `Present version ${current.version_label}` : 'No present version set',
  ].join(' · ');

  history.body.replaceChildren(createVersionTable(history));
}

function createVersionTable(history) {
  const canWrite = getWorkspace().capabilities.inventoryWrite;
  const wrapper = element('div', 'record-history-table-wrap');
  const table = element('table', 'record-history-table');
  const caption = element('caption', null, 'Software version history');
  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  const labels = ['Version', 'Standing', 'Put into service', 'Vendor release', 'Retired', 'Recorded by'];
  if (canWrite) labels.push('Actions');
  for (const label of labels) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = label;
    headRow.append(cell);
  }
  head.append(headRow);

  const body = document.createElement('tbody');
  for (const version of history.records) {
    const row = document.createElement('tr');
    row.dataset.softwareVersionId = String(version.software_version_id);
    appendCell(row, version.version_label);
    appendCell(row, standingLabel(version));
    appendCell(row, version.adopted_on);
    appendCell(row, version.release_date ?? 'Not recorded');
    appendCell(row, version.retired_on ?? 'Not retired');
    appendCell(row, version.created_by_name || 'Not recorded');
    if (canWrite) appendActionCell(row, history, version);
    body.append(row);
  }
  table.append(caption, head, body);
  wrapper.append(table);
  return wrapper;
}

function standingLabel(version) {
  if (version.is_current) return 'Present version';
  if (version.retired_on) return 'Retired';
  return 'Superseded';
}

function appendCell(row, value) {
  const cell = document.createElement('td');
  cell.textContent = value;
  row.append(cell);
}

function appendActionCell(row, history, version) {
  const cell = document.createElement('td');
  const actions = element('div', 'record-history-row-actions');
  const editButton = element('button', 'record-history-row-action', 'Edit');
  editButton.type = 'button';
  editButton.setAttribute('aria-label', `Edit version ${version.version_label}`);
  editButton.addEventListener('click', () => openVersionForm(history, version));

  const deleteButton = element(
    'button',
    'record-history-row-action record-history-row-delete',
    'Delete'
  );
  deleteButton.type = 'button';
  deleteButton.setAttribute('aria-label', `Delete version ${version.version_label}`);
  deleteButton.addEventListener('click', () => deleteVersionRecord(history, version, deleteButton));

  actions.append(editButton, deleteButton);
  cell.append(actions);
  row.append(cell);
}

async function deleteVersionRecord(history, version, deleteButton) {
  if (typeof history.confirmAction !== 'function') return;
  const confirmed = await history.confirmAction({
    title: 'Delete this version?',
    message: `Version ${version.version_label} will be removed from this software. The deletion remains in the inventory audit log.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!confirmed) return;

  history.status.textContent = 'Deleting version…';
  deleteButton.disabled = true;
  try {
    await deleteSoftwareVersion(version.software_version_id, version.updated_at);
    closeVersionForm(history);
    await loadPage(history, null);
    history.status.textContent = 'Version deleted.';
    history.addButton.focus();
  } catch (error) {
    history.status.textContent = error.message;
    history.status.focus();
  } finally {
    deleteButton.disabled = false;
  }
}

function openVersionForm(history, version) {
  closeVersionForm(history);
  const form = element('form', 'section-edit-form record-history-form');
  const fields = element('div', 'field-list inline-field-list');
  for (const definition of VERSION_FIELDS) {
    fields.append(createFormRow(definition, history, version));
  }

  const currentHelp = element(
    'p',
    'editor-help record-history-help',
    'Marking this version present releases the version that currently holds it.'
  );
  fields.querySelector('[name="is_current"]')?.closest('.field-row')?.after(currentHelp);

  const status = element('p', 'section-edit-status');
  status.setAttribute('role', 'alert');
  status.tabIndex = -1;
  const actions = element('div', 'section-edit-actions');
  const cancel = element('button', 'btn btn-secondary', 'Cancel');
  cancel.type = 'button';
  const save = element('button', 'btn btn-primary', version ? 'Save changes' : 'Add version');
  save.type = 'submit';
  actions.append(cancel, save);
  form.append(fields, status, actions);

  const clientRequestId = version ? null : crypto.randomUUID();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    status.textContent = '';
    try {
      const patch = buildSoftwareVersionPatch(
        Object.fromEntries(new FormData(form).entries())
      );
      save.disabled = true;
      status.textContent = 'Saving version…';
      if (version) {
        await updateSoftwareVersion(version.software_version_id, version.updated_at, patch);
      } else {
        await saveSoftwareVersion(history.softwareId, clientRequestId, patch);
      }
      closeVersionForm(history);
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
    closeVersionForm(history);
    history.addButton.focus();
  });

  history.panel.querySelector('.record-history-actions').after(form);
  history.openForm = form;
  requestAnimationFrame(() => form.querySelector('input, select, textarea')?.focus());
}

function createFormRow(definition, history, version) {
  const row = element('div', 'field-row inline-field-row');
  if (definition.type === 'textarea') row.classList.add('inline-field-wide');
  const inputId = [
    'software-version',
    history.softwareId,
    version?.software_version_id ?? 'new',
    definition.path,
  ].join('-');
  const label = element('label', 'field-label', definition.label);
  label.htmlFor = inputId;
  const value = element('div', 'field-value inline-field-value');
  value.append(createControl(definition, version, inputId));
  row.append(label, value);
  return row;
}

function createControl(definition, version, inputId) {
  const editing = version != null;
  const currentValue = version?.[definition.path] ?? '';
  let control;
  if (definition.type === 'boolean') {
    control = document.createElement('select');
    control.append(new Option('Yes', 'true'), new Option('No', 'false'));
    control.value = String(editing && Boolean(version.is_current));
  } else if (definition.type === 'textarea') {
    control = document.createElement('textarea');
    control.rows = 3;
    control.value = String(currentValue);
  } else {
    control = document.createElement('input');
    control.type = definition.type;
    if (editing) control.value = String(currentValue);
    if (definition.type === 'date') {
      control.max = new Date().toLocaleDateString('en-CA');
      if (!editing && definition.path === 'adopted_on') control.value = control.max;
    }
  }
  control.id = inputId;
  control.name = definition.path;
  if (definition.required) control.required = true;
  if (definition.maxLength) control.maxLength = definition.maxLength;
  return control;
}

function closeVersionForm(history) {
  history.openForm?.remove();
  history.openForm = null;
}
