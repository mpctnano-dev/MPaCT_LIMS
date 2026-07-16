import { initTheme, toggleTheme } from './theme.js';
import {
  archiveInventoryRecord,
  getRecord,
  getRecords,
  getSession,
  getWorkspace,
  loadInventory,
  saveInventoryRecord,
  signIn,
  signOut,
  subscribeToAuthChanges,
} from './storage.js';
import {
  buildInventoryPatch,
  fieldValueForInput,
  getEditorSections,
} from './inventory-editor.js';
import { recordId } from './workspace-contract.js';
import {
  CATEGORY_ORDER,
  DOCUMENT_FIELDS,
  SERVICE_LOG_FIELDS,
  getCategorySchema,
  readPath,
} from './workspace-schema.js';

const currencyFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const timestampFormatter = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

const customTypeMap = Object.freeze({
  boolean: 'boolean',
  date: 'date',
  image: 'image',
  number: 'number',
  status: 'status',
  text: 'text',
});

const state = {
  category: 'equipment',
  email: '',
  loadedAt: null,
  query: '',
  activeRecord: null,
  recordHistory: [],
  lastFocusedElement: null,
  recordMode: 'view',
  editorSections: [],
  saving: false,
};

const authScreen = document.getElementById('auth-screen');
const inventoryApp = document.getElementById('inventory-app');
const signInForm = document.getElementById('sign-in-form');
const signInError = document.getElementById('sign-in-error');
const signOutButton = document.getElementById('sign-out-btn');
const accountButton = document.getElementById('account-button');
const accountPopover = document.getElementById('account-popover');
const accountAvatar = document.getElementById('account-avatar');
const accountAvatarLarge = document.getElementById('account-avatar-large');
const accountEmail = document.getElementById('account-email');
const accountRole = document.getElementById('account-role');
const accountMode = document.getElementById('account-mode');
const themeToggle = document.getElementById('theme-toggle');
const workspaceLoading = document.getElementById('workspace-loading');
const workspaceError = document.getElementById('workspace-error');
const workspaceSummary = document.getElementById('workspace-summary');
const categoryHeading = document.getElementById('category-heading');
const searchInput = document.getElementById('inventory-search');
const refreshInventoryButton = document.getElementById('refresh-inventory');
const addRecordButton = document.getElementById('add-record');
const recordList = document.getElementById('record-list');
const recordDialog = document.getElementById('record-dialog');
const recordContent = document.getElementById('record-content');
const recordContext = document.getElementById('record-context');
const recordBack = document.getElementById('record-back');
const recordClose = document.getElementById('record-close');
const confirmDialog = document.getElementById('confirm-dialog');
const confirmForm = document.getElementById('confirm-form');
const confirmTitle = document.getElementById('confirm-title');
const confirmMessage = document.getElementById('confirm-message');
const confirmCancel = document.getElementById('confirm-cancel');
const confirmSubmit = document.getElementById('confirm-submit');

syncThemeButton(initTheme());

themeToggle.addEventListener('click', () => {
  syncThemeButton(toggleTheme());
});

signInForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  signInError.hidden = true;
  const submitButton = signInForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;

  try {
    const formData = new FormData(signInForm);
    const session = await signIn(formData.get('email'), formData.get('password'));
    await showWorkspace(session);
  } catch (error) {
    signInError.textContent = error.message;
    signInError.hidden = false;
  } finally {
    submitButton.disabled = false;
  }
});

signOutButton.addEventListener('click', async () => {
  signOutButton.disabled = true;
  closeAccountPopover();
  try {
    await signOut();
    showSignIn({ resetForm: true });
  } catch (error) {
    showToast(error.message);
  } finally {
    signOutButton.disabled = false;
  }
});

accountButton.addEventListener('click', () => {
  if (accountPopover.hidden) openAccountPopover();
  else closeAccountPopover();
});

document.addEventListener('click', (event) => {
  if (accountPopover.hidden || event.target.closest('.header-actions')) return;
  closeAccountPopover();
});

document.querySelectorAll('.category-tab').forEach((tab) => {
  tab.addEventListener('click', () => switchCategory(tab.dataset.category));
});

searchInput.addEventListener('input', () => {
  state.query = searchInput.value.trim().toLocaleLowerCase();
  renderRecordList();
});

refreshInventoryButton.addEventListener('click', refreshWorkspace);
addRecordButton.addEventListener('click', () => openCreateRecord(state.category));

recordClose.addEventListener('click', requestRecordClose);
recordBack.addEventListener('click', () => {
  const previous = state.recordHistory.pop();
  if (!previous) return;
  showRecord(previous.category, previous.id, { pushCurrent: false });
});

recordDialog.addEventListener('close', () => {
  state.activeRecord = null;
  state.recordHistory = [];
  state.recordMode = 'view';
  state.editorSections = [];
  state.saving = false;
  recordContent.replaceChildren();
  if (state.lastFocusedElement?.isConnected) state.lastFocusedElement.focus();
  state.lastFocusedElement = null;
});

recordDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  requestRecordClose();
});

let recordIndexScrollQueued = false;
recordContent.addEventListener('scroll', () => {
  if (recordIndexScrollQueued) return;
  recordIndexScrollQueued = true;
  requestAnimationFrame(() => {
    recordIndexScrollQueued = false;
    updateRecordIndexHighlight();
  });
}, { passive: true });

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !accountPopover.hidden) closeAccountPopover({ restoreFocus: true });
});

subscribeToAuthChanges((event) => {
  if (event === 'SIGNED_OUT') showSignIn({ resetForm: true });
});

async function showWorkspace(session) {
  if (!session) {
    showSignIn();
    return;
  }

  state.email = session.user.email ?? '';
  authScreen.hidden = true;
  inventoryApp.hidden = false;
  accountButton.hidden = false;
  workspaceLoading.hidden = false;
  workspaceError.hidden = true;
  recordList.hidden = true;
  syncAccountIdentity();

  try {
    const workspace = await loadInventory();
    if (!workspace) {
      showSignIn();
      return;
    }

    state.loadedAt = new Date();
    state.category = 'equipment';
    state.query = '';
    searchInput.value = '';
    syncAccountIdentity();
    syncCategoryTabs();
    syncWorkspaceSummary();
    syncWriteControls();
    renderRecordList();
    workspaceLoading.hidden = true;
    recordList.hidden = false;
  } catch (error) {
    workspaceLoading.hidden = true;
    workspaceError.textContent = error.message;
    workspaceError.hidden = false;
  }
}

function showSignIn({ resetForm = false } = {}) {
  if (recordDialog.open) recordDialog.close();
  closeAccountPopover();
  state.email = '';
  state.loadedAt = null;
  authScreen.hidden = false;
  inventoryApp.hidden = true;
  accountButton.hidden = true;
  if (resetForm) signInForm.reset();
}

function switchCategory(category) {
  if (!CATEGORY_ORDER.includes(category)) return;
  state.category = category;
  state.query = '';
  searchInput.value = '';
  syncCategoryTabs();
  syncWriteControls();
  renderRecordList();
  searchInput.focus();
}

function syncCategoryTabs() {
  for (const category of CATEGORY_ORDER) {
    const tab = document.querySelector(`.category-tab[data-category="${category}"]`);
    const active = category === state.category;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
    document.querySelector(`[data-count="${category}"]`).textContent = String(getRecords(category).length);
  }
  categoryHeading.textContent = getCategorySchema(state.category).plural;
}

function syncWorkspaceSummary() {
  const total = CATEGORY_ORDER.reduce((sum, category) => sum + getRecords(category).length, 0);
  const loadedTime = state.loadedAt?.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const access = getWorkspace()?.capabilities.inventoryWrite ? 'administrator' : 'read only';
  workspaceSummary.textContent = `${total} active items · loaded ${loadedTime} · ${access}`;
}

function syncWriteControls() {
  const canWrite = getWorkspace()?.capabilities.inventoryWrite === true;
  addRecordButton.hidden = !canWrite;
  if (canWrite) {
    const label = `Add ${getCategorySchema(state.category).singular.toLocaleLowerCase()}`;
    addRecordButton.textContent = label;
    addRecordButton.setAttribute('aria-label', label);
  }
}

async function refreshWorkspace() {
  refreshInventoryButton.disabled = true;
  workspaceError.hidden = true;
  try {
    await loadInventory();
    state.loadedAt = new Date();
    syncAccountIdentity();
    syncCategoryTabs();
    syncWorkspaceSummary();
    syncWriteControls();
    renderRecordList();
    showToast('Inventory refreshed.');
  } catch (error) {
    workspaceError.textContent = error.message;
    workspaceError.hidden = false;
  } finally {
    refreshInventoryButton.disabled = false;
  }
}

function renderRecordList() {
  const schema = getCategorySchema(state.category);
  const records = filteredRecords();
  const content = document.createDocumentFragment();

  if (records.length === 0) {
    const message = element('p', 'record-list-empty', state.query
      ? `No ${schema.plural.toLocaleLowerCase()} match this search.`
      : `No ${schema.plural.toLocaleLowerCase()} are available.`);
    content.append(message);
  } else {
    records.forEach((record) => {
      content.append(createRecordCard(state.category, record, schema));
    });
  }
  recordList.replaceChildren(content);

  const scope = records.length === getRecords(state.category).length
    ? `${records.length} ${records.length === 1 ? 'item' : 'items'}`
    : `${records.length} of ${getRecords(state.category).length} items`;
  document.querySelector('.ledger-label').textContent = scope;
}

function filteredRecords() {
  const records = getRecords(state.category);
  if (!state.query) return records;
  return records.filter((record) => JSON.stringify(record).toLocaleLowerCase().includes(state.query));
}

function createRecordCard(category, record, schema) {
  const card = element('article', 'inventory-card');
  card.setAttribute('role', 'listitem');
  const id = recordId(category, record);
  const name = displayText(readPath(record, schema.namePath));

  const heading = element('header', 'inventory-card-heading');
  const identity = element('div', 'inventory-card-identity');
  identity.append(element('h3', 'inventory-card-title', name));
  heading.append(identity);

  const status = readPath(record, schema.statusPath);
  if (hasValue(status)) heading.append(createStatusBadge(status));
  card.append(heading);

  const fields = element('dl', 'inventory-card-fields');
  const summaryColumns = schema.columns.filter((column) => !column.primary && column.type !== 'status');
  for (const column of summaryColumns) {
    const field = element('div', 'inventory-card-field');
    field.append(element('dt', 'inventory-card-label', column.label));
    const value = element('dd', 'inventory-card-value');
    renderFieldValue(value, readPath(record, column.path), column.type, { compact: true });
    field.append(value);
    fields.append(field);
  }
  card.append(fields);

  const action = element('button', 'inventory-card-open', 'View details');
  action.type = 'button';
  action.setAttribute('aria-label', `Open ${name}`);
  action.addEventListener('click', () => showRecord(category, id, {
    trigger: action,
    pushCurrent: false,
  }));
  card.append(action);
  return card;
}

function showRecord(category, id, { trigger = null, pushCurrent = true } = {}) {
  const record = getRecord(category, id);
  if (!record) return;

  if (!recordDialog.open) {
    state.lastFocusedElement = trigger ?? document.activeElement;
    state.recordHistory = [];
  } else if (pushCurrent && state.activeRecord) {
    state.recordHistory.push(state.activeRecord);
  }

  state.activeRecord = { category, id: String(id) };
  state.recordMode = 'view';
  state.editorSections = [];
  renderRecord(category, record);
  recordBack.hidden = state.recordHistory.length === 0;
  if (!recordDialog.open) recordDialog.showModal();
  recordContent.scrollTop = 0;
  requestAnimationFrame(() => recordClose.focus());
}

function renderRecord(category, record) {
  const schema = getCategorySchema(category);
  recordContext.textContent = schema.singular;

  const fragment = document.createDocumentFragment();
  fragment.append(createRecordHeader(category, record, schema));

  const sectionNodes = schema.sections.map((section, index) => (
    createRecordSection(section.title, section.fields, record, `base-${index}`)
  ));

  const vendorSection = createVendorSection(category, record);
  if (vendorSection) sectionNodes.push(vendorSection);
  sectionNodes.push(createCustomFieldsSection(category, record));

  if (category === 'equipment') {
    sectionNodes.push(createCollectionSection(
      'Documents',
      record.documents,
      DOCUMENT_FIELDS,
      'document_type',
      'No documents have been added.'
    ));
    sectionNodes.push(createCollectionSection(
      'Service history',
      record.service_logs,
      SERVICE_LOG_FIELDS,
      'work_order_id',
      'No service history has been added.'
    ));
    sectionNodes.push(createRelationshipSection('Linked consumables', 'consumable', record.consumables));
    sectionNodes.push(createRelationshipSection('Linked accessories', 'accessory', record.accessories));
  } else if (category === 'consumable') {
    sectionNodes.push(createRelationshipSection('Linked equipment', 'equipment', record.equipment));
  } else if (record.equipment_id != null) {
    sectionNodes.push(createRelationshipSection('Linked equipment', 'equipment', [{
      equipment_id: record.equipment_id,
      equipment_name: record.equipment_name,
    }]));
  }

  if (getWorkspace().capabilities.inventoryWrite) {
    sectionNodes.push(createRecordActionsSection(category, record, schema));
  }

  const layout = element('div', 'record-layout');
  layout.append(createSectionNavigation(sectionNodes));
  const sections = element('div', 'record-sections');
  sections.append(...sectionNodes);
  layout.append(sections);
  fragment.append(layout);
  recordContent.replaceChildren(fragment);
}

function createRecordHeader(category, record, schema) {
  const header = element('header', 'record-masthead');
  const copy = element('div', 'record-masthead-copy');
  copy.append(element('p', 'record-eyebrow', schema.singular));

  const title = element('h2', 'record-title', displayText(readPath(record, schema.namePath)));
  title.id = 'record-title';
  copy.append(title);

  const status = readPath(record, schema.statusPath);
  if (hasValue(status)) {
    const summary = element('div', 'record-summary-line');
    summary.append(createStatusBadge(status));
    copy.append(summary);
  }
  if (getWorkspace().capabilities.inventoryWrite) {
    const actions = element('div', 'record-masthead-actions');
    const editButton = element('button', 'btn btn-primary', 'Edit');
    editButton.type = 'button';
    editButton.addEventListener('click', () => openRecordEditor(category, record));
    actions.append(editButton);
    copy.append(actions);
  }
  header.append(copy);

  const photoUrl = safeImageUrl(readPath(record, schema.photoPath));
  if (photoUrl) {
    const image = document.createElement('img');
    image.className = 'record-photo';
    image.src = photoUrl;
    image.alt = `${displayText(readPath(record, schema.namePath))} photo`;
    header.append(image);
  }
  return header;
}

function createRecordActionsSection(category, record, schema) {
  const section = element('section', 'record-section record-actions-section');
  section.id = 'record-section-record-actions';
  section.dataset.sectionTitle = 'Actions';
  section.append(element('h3', 'record-section-title', 'Actions'));
  section.append(element(
    'p',
    'record-actions-copy',
    `Archive this ${schema.singular.toLocaleLowerCase()} when it should no longer appear in the active register.`
  ));
  const archiveButton = element('button', 'btn btn-danger-outline', `Archive ${schema.singular.toLocaleLowerCase()}`);
  archiveButton.type = 'button';
  archiveButton.addEventListener('click', () => archiveRecord(category, record, schema));
  section.append(archiveButton);
  return section;
}

function openCreateRecord(category) {
  if (!getWorkspace()?.capabilities.inventoryWrite) return;
  state.lastFocusedElement = addRecordButton;
  state.recordHistory = [];
  state.activeRecord = { category, id: null };
  state.recordMode = 'create';
  state.editorSections = getEditorSections(category, getWorkspace(), {});
  recordBack.hidden = true;
  renderRecordEditor(category, {});
  recordDialog.showModal();
  recordContent.scrollTop = 0;
  focusFirstEditorField();
}

function openRecordEditor(category, record) {
  if (!getWorkspace()?.capabilities.inventoryWrite) return;
  state.recordMode = 'edit';
  state.editorSections = getEditorSections(category, getWorkspace(), record);
  recordBack.hidden = true;
  renderRecordEditor(category, record);
  recordContent.scrollTop = 0;
  focusFirstEditorField();
}

function renderRecordEditor(category, record) {
  const schema = getCategorySchema(category);
  const creating = state.recordMode === 'create';
  recordContext.textContent = creating ? `New ${schema.singular.toLocaleLowerCase()}` : `Edit ${schema.singular.toLocaleLowerCase()}`;

  const form = element('form', 'record-editor');
  form.id = 'record-editor';
  form.addEventListener('submit', submitRecordEditor);

  const masthead = element('header', 'record-masthead editor-masthead');
  const copy = element('div', 'record-masthead-copy');
  copy.append(element('p', 'record-eyebrow', creating ? `Add ${schema.singular}` : `Edit ${schema.singular}`));
  const title = element(
    'h2',
    'record-title',
    creating ? `New ${schema.singular.toLocaleLowerCase()}` : displayText(readPath(record, schema.namePath))
  );
  title.id = 'record-title';
  copy.append(title);
  copy.append(element(
    'p',
    'editor-intro',
    creating
      ? 'Enter the known information now. Optional fields can be completed later.'
      : 'Changes are kept on this page until you save.'
  ));
  masthead.append(copy);
  form.append(masthead);

  const sectionNodes = state.editorSections.map((section, index) => (
    createEditorSection(section, record, index)
  ));
  const layout = element('div', 'record-layout editor-layout');
  layout.append(createSectionNavigation(sectionNodes));
  const sections = element('div', 'record-sections');
  sections.append(...sectionNodes);
  layout.append(sections);
  form.append(layout);

  const footer = element('footer', 'editor-footer');
  const status = element('p', 'editor-status');
  status.id = 'editor-status';
  status.setAttribute('role', 'alert');
  status.tabIndex = -1;
  footer.append(status);
  const actions = element('div', 'editor-actions');
  const cancelButton = element('button', 'btn btn-secondary', 'Cancel');
  cancelButton.type = 'button';
  cancelButton.addEventListener('click', cancelRecordEditor);
  const saveButton = element('button', 'btn btn-primary', creating ? `Add ${schema.singular.toLocaleLowerCase()}` : 'Save changes');
  saveButton.type = 'submit';
  actions.append(cancelButton, saveButton);
  footer.append(actions);
  form.append(footer);
  recordContent.replaceChildren(form);
}

function createEditorSection(sectionDefinition, record, index) {
  const section = element('section', 'record-section editor-section');
  section.id = `record-section-edit-${slug(sectionDefinition.title)}-${index}`;
  section.dataset.sectionTitle = sectionDefinition.title;
  section.append(element('h3', 'record-section-title', sectionDefinition.title));
  const grid = element('div', 'editor-grid');
  for (const fieldDefinition of sectionDefinition.fields) {
    grid.append(createEditorField(fieldDefinition, record, index));
  }
  section.append(grid);
  return section;
}

function createEditorField(fieldDefinition, record, sectionIndex) {
  if (isRelationshipField(fieldDefinition)) {
    return createRelationshipField(fieldDefinition, record);
  }

  const wrapper = element('div', `editor-field editor-field-${fieldDefinition.type}`);
  if (['textarea', 'text-list'].includes(fieldDefinition.type)) wrapper.classList.add('editor-field-wide');
  const inputId = `editor-${sectionIndex}-${slug(fieldDefinition.path)}`;
  const label = element('label', 'editor-label', fieldDefinition.label);
  label.htmlFor = inputId;
  wrapper.append(label);

  const input = createEditorInput(fieldDefinition, record);
  input.id = inputId;
  input.name = fieldDefinition.path;
  if (fieldDefinition.required) input.required = true;
  if (fieldDefinition.maxLength) input.maxLength = fieldDefinition.maxLength;
  if (fieldDefinition.help) {
    const help = element('p', 'editor-help', fieldDefinition.help);
    help.id = `${inputId}-help`;
    input.setAttribute('aria-describedby', help.id);
    wrapper.append(input, help);
  } else {
    wrapper.append(input);
  }
  return wrapper;
}

function createEditorInput(fieldDefinition, record) {
  const currentValue = fieldValueForInput(fieldDefinition, record);
  if (fieldDefinition.type === 'textarea') {
    const textarea = document.createElement('textarea');
    textarea.rows = 4;
    textarea.value = currentValue;
    return textarea;
  }

  if (['boolean', 'status', 'staff', 'vendor', 'equipment'].includes(fieldDefinition.type)) {
    const select = document.createElement('select');
    select.append(new Option('Not provided', ''));
    if (fieldDefinition.type === 'boolean') {
      select.append(new Option('Yes', 'true'), new Option('No', 'false'));
    } else {
      for (const option of fieldDefinition.options ?? []) {
        const value = typeof option === 'string' ? option : option.value;
        const label = typeof option === 'string' ? option : option.label;
        select.append(new Option(label, value));
      }
    }
    select.value = String(currentValue);
    return select;
  }

  const input = document.createElement('input');
  input.type = fieldDefinition.type === 'text-list' ? 'text' : fieldDefinition.type;
  input.value = currentValue;
  if (fieldDefinition.type === 'number') {
    input.step = fieldDefinition.step ?? 'any';
    input.inputMode = 'decimal';
  }
  if (fieldDefinition.type === 'url') input.placeholder = 'https://';
  return input;
}

function createRelationshipField(fieldDefinition, record) {
  const fieldset = element('fieldset', 'editor-field editor-field-wide relationship-field');
  fieldset.append(element('legend', 'editor-label', fieldDefinition.label));
  const selected = new Set((fieldValueForInput(fieldDefinition, record) || []).map(String));
  const list = element('div', 'relationship-options');
  if (!fieldDefinition.options?.length) {
    list.append(element('p', 'section-empty', 'No inventory items are available to link.'));
  } else {
    for (const option of fieldDefinition.options) {
      const row = element('label', 'relationship-option');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.name = fieldDefinition.path;
      checkbox.value = option.value;
      checkbox.checked = selected.has(String(option.value));
      checkbox.disabled = option.disabled === true;
      row.append(checkbox, element('span', null, option.label));
      if (option.note) row.append(element('small', null, option.note));
      list.append(row);
    }
  }
  fieldset.append(list);
  return fieldset;
}

async function submitRecordEditor(event) {
  event.preventDefault();
  if (state.saving) return;
  const form = event.currentTarget;
  const status = form.querySelector('#editor-status');
  const saveButton = form.querySelector('button[type="submit"]');
  status.textContent = '';

  try {
    const category = state.activeRecord.category;
    const creating = state.recordMode === 'create';
    const record = creating ? {} : getRecord(category, state.activeRecord.id);
    const patch = buildInventoryPatch(
      category,
      record,
      state.editorSections,
      collectEditorValues(form),
      { creating }
    );
    if (!creating && Object.keys(patch).length === 0) {
      state.recordMode = 'view';
      renderRecord(category, record);
      recordBack.hidden = state.recordHistory.length === 0;
      showToast('No changes to save.');
      return;
    }

    state.saving = true;
    saveButton.disabled = true;
    status.textContent = 'Saving changes…';
    const savedRecord = await saveInventoryRecord(category, {
      id: creating ? null : recordId(category, record),
      expectedUpdatedAt: creating ? null : record.updated_at,
      patch,
    });
    state.activeRecord = { category, id: recordId(category, savedRecord) };
    state.recordMode = 'view';
    state.editorSections = [];
    syncCategoryTabs();
    syncWorkspaceSummary();
    renderRecordList();
    renderRecord(category, savedRecord);
    recordBack.hidden = state.recordHistory.length === 0;
    recordContent.scrollTop = 0;
    showToast(creating ? `${getCategorySchema(category).singular} added.` : 'Changes saved.');
  } catch (error) {
    status.textContent = error.message;
    status.focus();
  } finally {
    state.saving = false;
    if (saveButton.isConnected) saveButton.disabled = false;
  }
}

function collectEditorValues(form) {
  const formData = new FormData(form);
  return Object.fromEntries(state.editorSections.flatMap((section) => section.fields.map((fieldDefinition) => [
    fieldDefinition.path,
    isRelationshipField(fieldDefinition)
      ? formData.getAll(fieldDefinition.path)
      : formData.get(fieldDefinition.path) ?? '',
  ])));
}

async function cancelRecordEditor() {
  if (state.saving) return;
  if (editorHasChanges() && !await confirmAction({
    title: 'Discard unsaved changes?',
    message: 'The values in this form have not been sent to the database.',
    confirmLabel: 'Discard changes',
    danger: true,
  })) return;

  if (state.recordMode === 'create') {
    recordDialog.close();
    return;
  }
  const { category, id } = state.activeRecord;
  const record = getRecord(category, id);
  state.recordMode = 'view';
  state.editorSections = [];
  renderRecord(category, record);
  recordBack.hidden = state.recordHistory.length === 0;
  recordContent.scrollTop = 0;
}

async function requestRecordClose() {
  if (state.saving) return;
  if (state.recordMode !== 'view' && editorHasChanges()) {
    const discard = await confirmAction({
      title: 'Close without saving?',
      message: 'The values in this form have not been sent to the database.',
      confirmLabel: 'Close and discard',
      danger: true,
    });
    if (!discard) return;
  }
  recordDialog.close();
}

function editorHasChanges() {
  const form = document.getElementById('record-editor');
  if (!form || !state.activeRecord) return false;
  try {
    const creating = state.recordMode === 'create';
    const record = creating ? {} : getRecord(state.activeRecord.category, state.activeRecord.id);
    const patch = buildInventoryPatch(
      state.activeRecord.category,
      record,
      state.editorSections,
      collectEditorValues(form),
      { creating }
    );
    return Object.keys(patch).length > 0;
  } catch {
    return true;
  }
}

async function archiveRecord(category, record, schema) {
  const confirmed = await confirmAction({
    title: `Archive this ${schema.singular.toLocaleLowerCase()}?`,
    message: 'It will be removed from the active inventory and preserved in the database audit history.',
    confirmLabel: 'Archive',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await archiveInventoryRecord(category, recordId(category, record), record.updated_at);
    recordDialog.close();
    syncCategoryTabs();
    syncWorkspaceSummary();
    renderRecordList();
    showToast(`${schema.singular} archived.`);
  } catch (error) {
    showToast(error.message);
  }
}

function confirmAction({ title, message, confirmLabel, danger = false }) {
  confirmTitle.textContent = title;
  confirmMessage.textContent = message;
  confirmSubmit.textContent = confirmLabel;
  confirmSubmit.classList.toggle('btn-danger', danger);
  confirmSubmit.classList.toggle('btn-primary', !danger);
  confirmDialog.showModal();

  return new Promise((resolve) => {
    const finish = (confirmed) => {
      confirmForm.removeEventListener('submit', onSubmit);
      confirmCancel.removeEventListener('click', onCancel);
      confirmDialog.removeEventListener('cancel', onCancel);
      if (confirmDialog.open) confirmDialog.close();
      resolve(confirmed);
    };
    const onSubmit = (event) => {
      event.preventDefault();
      finish(true);
    };
    const onCancel = (event) => {
      event.preventDefault();
      finish(false);
    };
    confirmForm.addEventListener('submit', onSubmit);
    confirmCancel.addEventListener('click', onCancel);
    confirmDialog.addEventListener('cancel', onCancel);
    requestAnimationFrame(() => confirmCancel.focus());
  });
}

function isRelationshipField(fieldDefinition) {
  return ['equipment-list', 'consumable-list', 'accessory-list'].includes(fieldDefinition.type);
}

function focusFirstEditorField() {
  requestAnimationFrame(() => document.querySelector('#record-editor input, #record-editor select, #record-editor textarea')?.focus());
}

function createRecordSection(title, fields, source, suffix) {
  const section = element('section', 'record-section');
  section.id = `record-section-${slug(title)}-${suffix}`;
  section.dataset.sectionTitle = title;
  section.append(element('h3', 'record-section-title', title));

  const list = element('dl', 'field-list');
  for (const field of fields) list.append(createFieldRow(field, readPath(source, field.path)));
  section.append(list);
  return section;
}

function createFieldRow(field, value) {
  const row = element('div', 'field-row');
  row.append(element('dt', 'field-label', field.label));
  const detail = element('dd', `field-value field-${field.type}`);
  renderFieldValue(detail, value, field.type);
  row.append(detail);
  return row;
}

function createCustomFieldsSection(category, record) {
  const workspace = getWorkspace();
  const definitions = workspace.fieldDefinitions
    .filter((definition) => definition.entity_type === category && definition.storage_kind === 'jsonb')
    .sort((left, right) => left.display_order - right.display_order);
  const values = record.custom_fields ?? {};
  const knownKeys = new Set(definitions.map((definition) => definition.field_key));
  const fields = definitions.map((definition) => ({
    label: definition.label,
    path: definition.field_key,
    type: customTypeMap[definition.data_type] ?? 'text',
  }));

  for (const key of Object.keys(values).filter((key) => !knownKeys.has(key)).sort()) {
    fields.push({ label: humanize(key), path: key, type: inferredType(values[key]) });
  }

  const section = element('section', 'record-section');
  section.id = `record-section-custom-${category}`;
  section.dataset.sectionTitle = 'Custom fields';
  section.append(element('h3', 'record-section-title', 'Custom fields'));
  if (fields.length === 0) {
    section.append(element('p', 'section-empty', 'No custom fields are defined.'));
  } else {
    const list = element('dl', 'field-list');
    for (const field of fields) list.append(createFieldRow(field, values[field.path]));
    section.append(list);
  }
  return section;
}

function createVendorSection(category, record) {
  const vendorId = category === 'equipment'
    ? record.financial?.primary_vendor_id
    : record.vendor_id;
  if (vendorId == null) return null;

  const vendor = getWorkspace().vendors.find((candidate) => String(candidate.vendor_id) === String(vendorId));
  if (!vendor) return null;

  const fields = [
    { label: 'Vendor ID', path: 'vendor_id', type: 'id' },
    { label: 'Vendor name', path: 'name', type: 'text' },
    { label: 'Support phone', path: 'support_phone', type: 'phone' },
    { label: 'Support email', path: 'support_email', type: 'email' },
  ];
  return createRecordSection('Vendor contact', fields, vendor, `vendor-${vendorId}`);
}

function createCollectionSection(title, records, fields, headingPath, emptyMessage) {
  const section = element('section', 'record-section');
  section.id = `record-section-${slug(title)}`;
  section.dataset.sectionTitle = title;
  const heading = element('h3', 'record-section-title', title);
  heading.append(element('span', 'section-count', String(records?.length ?? 0)));
  section.append(heading);

  if (!records?.length) {
    section.append(element('p', 'section-empty', emptyMessage));
    return section;
  }

  const collection = element('div', 'record-collection');
  records.forEach((record, index) => {
    const entry = element('article', 'collection-entry');
    entry.append(element('h4', 'collection-title', displayText(readPath(record, headingPath), `Entry ${index + 1}`)));
    const list = element('dl', 'field-list compact');
    for (const field of fields) list.append(createFieldRow(field, readPath(record, field.path)));
    entry.append(list);
    collection.append(entry);
  });
  section.append(collection);
  return section;
}

function createRelationshipSection(title, targetCategory, relatedRecords) {
  const section = element('section', 'record-section');
  section.id = `record-section-${slug(title)}`;
  section.dataset.sectionTitle = title;
  const heading = element('h3', 'record-section-title', title);
  heading.append(element('span', 'section-count', String(relatedRecords?.length ?? 0)));
  section.append(heading);

  if (!relatedRecords?.length) {
    section.append(element('p', 'section-empty', `No ${title.toLocaleLowerCase()} have been added.`));
    return section;
  }

  const collection = element('div', 'related-list');
  for (const related of relatedRecords) {
    const id = recordId(targetCategory, related);
    const fullRecord = getRecord(targetCategory, id);
    const schema = getCategorySchema(targetCategory);
    const name = displayText(readPath(related, schema.namePath), `${schema.singular} ${id}`);
    const entry = element('article', 'related-entry');
    const button = element('button', 'related-record', name);
    button.type = 'button';
    button.disabled = !fullRecord;
    if (fullRecord) button.addEventListener('click', () => showRecord(targetCategory, id));
    entry.append(button);

    const metadata = relationshipMetadata(targetCategory, related);
    if (metadata.length) {
      const list = element('dl', 'related-metadata');
      for (const [label, value, type] of metadata) {
        list.append(createFieldRow({ label, type }, value));
      }
      entry.append(list);
    }
    collection.append(entry);
  }
  section.append(collection);
  return section;
}

function relationshipMetadata(category, record) {
  if (category === 'consumable') {
    return [
      ['Status', record.status, 'status'],
      ['Quantity on hand', record.quantity_on_hand, 'number'],
      ['Unit of measure', record.unit_of_measure, 'text'],
      ['Relationship notes', record.notes, 'longtext'],
    ];
  }
  if (category === 'accessory') {
    return [
      ['Asset tag', record.asset_tag, 'id'],
      ['Status', record.status, 'status'],
    ];
  }
  return [
    ['Asset tag', record.asset_tag, 'id'],
    ['Relationship notes', record.notes, 'longtext'],
  ];
}

function createSectionNavigation(sections) {
  const navigation = element('nav', 'record-index');
  navigation.setAttribute('aria-label', 'Detail sections');
  navigation.append(element('p', 'record-index-label', 'On this item'));
  const list = document.createElement('ol');

  for (const section of sections) {
    const item = document.createElement('li');
    const link = element('a', null, section.dataset.sectionTitle);
    link.href = `#${section.id}`;
    link.addEventListener('click', (event) => {
      event.preventDefault();
      section.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'start',
      });
    });
    item.append(link);
    list.append(item);
  }
  navigation.append(list);
  // The nav isn't in the document yet; highlight once it is.
  requestAnimationFrame(updateRecordIndexHighlight);
  return navigation;
}

function updateRecordIndexHighlight() {
  const navigation = recordContent.querySelector('.record-index');
  if (!navigation) return;
  const sections = recordContent.querySelectorAll('.record-section');
  if (sections.length === 0) return;

  // Current section: the last one whose top has crossed a third of the
  // viewport. A short final section may never reach that line, so scrolling
  // to the end always hands it the highlight.
  const fold = recordContent.getBoundingClientRect().top + recordContent.clientHeight / 3;
  let currentId = sections[0].id;
  for (const section of sections) {
    if (section.getBoundingClientRect().top <= fold) currentId = section.id;
  }
  if (recordContent.scrollTop + recordContent.clientHeight >= recordContent.scrollHeight - 4) {
    currentId = sections[sections.length - 1].id;
  }

  const previousActive = navigation.querySelector('a.active');
  let currentLink = null;
  for (const link of navigation.querySelectorAll('a')) {
    const active = link.getAttribute('href') === `#${currentId}`;
    link.classList.toggle('active', active);
    if (active) {
      link.setAttribute('aria-current', 'true');
      currentLink = link;
    } else {
      link.removeAttribute('aria-current');
    }
  }

  // On narrow screens the index is a horizontal strip; slide it so the
  // active link stays in view. Rect-based so only the strip scrolls.
  if (currentLink && currentLink !== previousActive) {
    const list = currentLink.closest('ol');
    if (list.scrollWidth > list.clientWidth) {
      const listRect = list.getBoundingClientRect();
      const linkRect = currentLink.getBoundingClientRect();
      list.scrollBy({
        left: (linkRect.left + linkRect.width / 2) - (listRect.left + listRect.width / 2),
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
    }
  }
}

function renderFieldValue(container, value, type, { compact = false } = {}) {
  if (!hasValue(value)) {
    container.append(element('span', 'unrecorded', 'Not provided'));
    return;
  }

  if (type === 'status') {
    container.append(createStatusBadge(value));
    return;
  }

  if (type === 'boolean') {
    container.textContent = value === true ? 'Yes' : 'No';
    return;
  }

  if (type === 'currency') {
    const number = Number(value);
    container.textContent = Number.isFinite(number) ? currencyFormatter.format(number) : String(value);
    return;
  }

  if (type === 'timestamp') {
    const date = new Date(value);
    container.textContent = Number.isNaN(date.valueOf()) ? String(value) : timestampFormatter.format(date);
    return;
  }

  if (type === 'json') {
    container.textContent = Array.isArray(value) ? value.join(', ') : JSON.stringify(value);
    return;
  }

  if (type === 'url') {
    const url = safeExternalUrl(value);
    if (url) container.append(externalLink(url, String(value)));
    else container.textContent = String(value);
    return;
  }

  if (type === 'image') {
    const imageUrl = safeImageUrl(value);
    if (!imageUrl) {
      container.textContent = String(value);
      return;
    }
    const image = document.createElement('img');
    image.className = 'field-image';
    image.src = imageUrl;
    image.alt = '';
    image.loading = 'lazy';
    container.append(image);
    if (imageUrl.startsWith('http')) container.append(externalLink(imageUrl, 'Open original'));
    return;
  }

  if (type === 'email') {
    const link = element('a', 'field-link', String(value));
    link.href = `mailto:${String(value).replace(/[\r\n]/g, '')}`;
    container.append(link);
    return;
  }

  container.textContent = String(value);
}

function createStatusBadge(status) {
  const badge = element('span', 'status-badge', String(status));
  badge.dataset.tone = statusTone(status);
  return badge;
}

function statusTone(status) {
  const normalized = String(status).toLocaleLowerCase();
  if (normalized.includes('operational') || normalized.includes('available')) return 'positive';
  if (normalized.includes('in use')) return 'active';
  if (normalized.includes('ordered') || normalized.includes('procurement')) return 'pending';
  if (normalized.includes('low') || normalized.includes('out') || normalized.includes('stored')) return 'attention';
  return 'neutral';
}

function safeExternalUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function safeImageUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const source = value.trim();
  if (source.startsWith('assets/') || source.startsWith('./assets/')) return source;
  const external = safeExternalUrl(source);
  return external?.startsWith('https://') ? external : null;
}

function externalLink(url, label) {
  const link = element('a', 'field-link', label);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function displayText(value, fallback = 'Unnamed record') {
  return hasValue(value) ? String(value) : fallback;
}

function hasValue(value) {
  return value !== null && value !== undefined && value !== '';
}

function inferredType(value) {
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  if (value != null && typeof value === 'object') return 'json';
  return 'text';
}

function humanize(value) {
  return String(value)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/^./, (letter) => letter.toUpperCase());
}

function slug(value) {
  return String(value).toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

function element(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function accountInitials(email) {
  const localPart = email.split('@')[0] ?? '';
  const parts = localPart.split(/[._-]+/).filter(Boolean);
  const initials = parts.slice(0, 2).map((part) => part.charAt(0)).join('');
  return (initials || localPart.charAt(0) || '?').toUpperCase();
}

function syncAccountIdentity() {
  const initials = accountInitials(state.email);
  accountAvatar.textContent = initials;
  accountAvatarLarge.textContent = initials;
  accountEmail.textContent = state.email;
  const role = getWorkspace()?.profile.role;
  accountRole.textContent = role ? `${role.charAt(0).toUpperCase()}${role.slice(1)} access` : '';
  accountMode.textContent = getWorkspace()?.capabilities.inventoryWrite
    ? 'You can add, edit, and archive active inventory items.'
    : 'You have read-only access to the active inventory.';
}

function openAccountPopover() {
  accountPopover.hidden = false;
  accountButton.setAttribute('aria-expanded', 'true');
  accountButton.setAttribute('aria-label', 'Close account menu');
}

function closeAccountPopover({ restoreFocus = false } = {}) {
  accountPopover.hidden = true;
  accountButton.setAttribute('aria-expanded', 'false');
  accountButton.setAttribute('aria-label', 'Open account menu');
  if (restoreFocus && !accountButton.hidden) accountButton.focus();
}

function syncThemeButton(theme) {
  const dark = theme === 'dark';
  const label = dark ? 'Switch to light theme' : 'Switch to dark theme';
  themeToggle.setAttribute('aria-label', label);
  themeToggle.title = label;
}

let toastTimer = null;
function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3000);
}

try {
  const session = await getSession();
  if (session) await showWorkspace(session);
  else showSignIn();
} catch (error) {
  showSignIn();
  signInError.textContent = error.message;
  signInError.hidden = false;
}
