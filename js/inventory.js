import { initTheme, toggleTheme } from './theme.js';
import { sectionIcon } from './record-icons.js';
import {
  createFieldRow,
  createStatusBadge,
  displayText,
  element,
  hasValue,
  humanize,
  inferredType,
  renderFieldValue,
  slug,
} from './record-fields.js';
import { attachServiceHistory } from './service-history.js';
import { attachPurchaseHistory } from './purchase-history.js';
import { attachVersionHistory } from './version-history.js';
import {
  archiveInventoryRecord,
  getRecord,
  getRecords,
  getSession,
  getWorkspace,
  loadInventory,
  recordPhotoUrl,
  removeRecordPhoto,
  saveInventoryRecord,
  signIn,
  signOut,
  subscribeToAuthChanges,
  updateOwnProfile,
  uploadRecordPhoto,
} from './storage.js';
import {
  PHOTO_ACCEPT_ATTRIBUTE,
  compressRecordPhoto,
} from './record-photo.js';
import {
  buildInventoryPatch,
  fieldValueForInput,
  getEditorSections,
} from './inventory-editor.js';
import { recordId } from './workspace-contract.js';
import {
  availabilityLabel,
  formatProfileName,
  normalizeAvailability,
  profileInitials,
} from './profile.js';
import {
  CATEGORY_ORDER,
  DOCUMENT_FIELDS,
  MAINTENANCE_SECTION_TITLE,
  SOFTWARE_VERSION_SECTION_TITLE,
  getCategorySchema,
  getVisibleSections,
  readPath,
  filterRecords,
  distinctValues,
} from './workspace-schema.js';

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
  filters: { location: '', status: '' },
  activeRecord: null,
  recordHistory: [],
  lastFocusedElement: null,
  recordMode: 'view',
  editorSections: [],
  editingSection: null,
  saving: false,
  photoProcessing: false,
  pendingPhoto: null,
  pendingPhotoUrl: null,
};

const authScreen = document.getElementById('auth-screen');
const inventoryApp = document.getElementById('inventory-app');
const signInForm = document.getElementById('sign-in-form');
const signInError = document.getElementById('sign-in-error');
const signOutButton = document.getElementById('sign-out-btn');
const accountMenu = document.getElementById('account-menu');
const accountButton = document.getElementById('account-button');
const accountPopover = document.getElementById('account-popover');
const accountAvatar = document.getElementById('account-avatar');
const accountAvatarLarge = document.getElementById('account-avatar-large');
const accountDisplayName = document.getElementById('account-display-name');
const accountEmail = document.getElementById('account-email');
const accountRole = document.getElementById('account-role');
const accountPresence = document.getElementById('account-presence');
const accountPresenceLarge = document.getElementById('account-presence-large');
const accountAvailabilityField = document.getElementById('account-availability-field');
const availabilitySelect = document.getElementById('availability-select');
const availabilityStatus = document.getElementById('availability-status');
const openAccessAdmin = document.getElementById('open-access-admin');
const openAppointmentManager = document.getElementById('open-appointment-manager');
const themeToggle = document.getElementById('theme-toggle');
const workspaceLoading = document.getElementById('workspace-loading');
const workspaceError = document.getElementById('workspace-error');
const workspaceSummary = document.getElementById('workspace-summary');
const categoryHeading = document.getElementById('category-heading');
const searchInput = document.getElementById('inventory-search');
const locationFilter = document.getElementById('filter-location');
const locationFilterLabel = document.querySelector('label[for="filter-location"]');
const statusFilter = document.getElementById('filter-status');
const filterToggle = document.getElementById('filter-toggle');
const filterPopover = document.getElementById('filter-popover');
const filterCount = document.getElementById('filter-count');
const activeFilters = document.getElementById('active-filters');
const resultCount = document.getElementById('result-count');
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

const ACCOUNT_MENU_CLOSE_DELAY_MS = 160;
let accountMenuPinned = false;
let accountMenuCloseTimer = null;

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
  if (accountPopover.hidden) {
    accountMenuPinned = true;
    openAccountPopover();
    return;
  }
  if (!accountMenuPinned) {
    accountMenuPinned = true;
    return;
  }
  closeAccountPopover();
});

accountMenu?.addEventListener('pointerenter', (event) => {
  if (event.pointerType !== 'mouse') return;
  cancelAccountMenuClose();
  if (accountPopover.hidden) openAccountPopover();
});

accountMenu?.addEventListener('pointerleave', (event) => {
  if (event.pointerType === 'mouse') scheduleAccountMenuClose();
});

accountMenu?.addEventListener('focusin', () => {
  cancelAccountMenuClose();
  if (accountPopover.hidden) openAccountPopover();
});

accountMenu?.addEventListener('focusout', (event) => {
  if (accountMenu?.contains(event.relatedTarget)) return;
  scheduleAccountMenuClose();
});

availabilitySelect?.addEventListener('change', async () => {
  const next = normalizeAvailability(availabilitySelect.value);
  const current = normalizeAvailability(getWorkspace()?.profile?.availability);
  if (next === current) return;

  if (availabilityStatus) {
    availabilityStatus.textContent = '';
    availabilityStatus.hidden = true;
  }
  if (accountAvailabilityField) accountAvailabilityField.dataset.saving = 'true';
  availabilitySelect.disabled = true;
  try {
    await updateOwnProfile({ availability: next });
    if (availabilityStatus) {
      availabilityStatus.textContent = `${availabilityLabel(next)} availability saved.`;
      availabilityStatus.dataset.state = 'success';
      availabilityStatus.hidden = false;
    }
    syncAccountIdentity();
  } catch (error) {
    availabilitySelect.value = current;
    if (availabilityStatus) {
      availabilityStatus.textContent = error.message;
      availabilityStatus.dataset.state = 'error';
      availabilityStatus.hidden = false;
    }
  } finally {
    availabilitySelect.disabled = false;
    if (accountAvailabilityField) delete accountAvailabilityField.dataset.saving;
  }
});

document.addEventListener('click', (event) => {
  if (accountPopover.hidden || event.target.closest('#account-menu')) return;
  closeAccountPopover();
});

document.querySelectorAll('.category-tab').forEach((tab) => {
  tab.addEventListener('click', () => switchCategory(tab.dataset.category));
});

searchInput.addEventListener('input', () => {
  state.query = searchInput.value.trim().toLocaleLowerCase();
  renderRecordList();
});

locationFilter.addEventListener('change', () => {
  state.filters.location = locationFilter.value;
  renderRecordList();
});

statusFilter.addEventListener('change', () => {
  state.filters.status = statusFilter.value;
  renderRecordList();
});

function clearAllFilters() {
  state.filters = { location: '', status: '' };
  locationFilter.value = '';
  statusFilter.value = '';
  renderRecordList();
}

function setFilterPopover(open, { focusToggle = false } = {}) {
  filterPopover.hidden = !open;
  filterToggle.setAttribute('aria-expanded', String(open));
  if (open) {
    locationFilter.focus();
  } else if (focusToggle) {
    filterToggle.focus();
  }
}

filterToggle.addEventListener('click', () => setFilterPopover(filterPopover.hidden));

filterPopover.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') setFilterPopover(false, { focusToggle: true });
});

// Light-dismiss: a click anywhere outside the filter cluster closes the popover.
document.addEventListener('click', (event) => {
  if (!filterPopover.hidden && !event.target.closest('.filter-cluster')) {
    setFilterPopover(false);
  }
});

refreshInventoryButton.addEventListener('click', refreshWorkspace);
addRecordButton.addEventListener('click', () => openCreateRecord(state.category));

recordClose.addEventListener('click', requestRecordClose);
recordBack.addEventListener('click', async () => {
  if (!await discardActiveSectionEdit({
    title: 'Leave this item?',
    message: 'Unsaved changes in this section will be discarded.',
    confirmLabel: 'Leave and discard',
  })) return;
  const previous = state.recordHistory.pop();
  // Nothing to go back to: the arrow doubles as the dialog's close control.
  if (!previous) { requestRecordClose(); return; }
  showRecord(previous.category, previous.id, { pushCurrent: false });
});

recordDialog.addEventListener('close', () => {
  clearPendingRecordPhoto();
  state.activeRecord = null;
  state.recordHistory = [];
  state.recordMode = 'view';
  state.editorSections = [];
  state.editingSection = null;
  state.saving = false;
  state.photoProcessing = false;
  recordContent.replaceChildren();
  if (state.lastFocusedElement?.isConnected) state.lastFocusedElement.focus();
  state.lastFocusedElement = null;
});

recordDialog.addEventListener('cancel', (event) => {
  if (event.target !== recordDialog) return;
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
  state.filters = { location: '', status: '' };
  syncCategoryTabs();
  syncWriteControls();
  renderRecordList();
  searchInput.focus();
}

function syncFilterOptions() {
  const schema = getCategorySchema(state.category);
  const records = getRecords(state.category);
  locationFilterLabel.textContent = schema.locationFilterLabel ?? 'Location';
  locationFilter.options[0].textContent = schema.locationFilterAllLabel ?? 'All locations';
  fillFilterSelect(locationFilter, distinctValues(records, schema.locationPath), state.filters.location);
  fillFilterSelect(statusFilter, distinctValues(records, schema.statusPath), state.filters.status);
}

function fillFilterSelect(select, values, selected) {
  const placeholder = select.options[0];
  select.replaceChildren(placeholder);
  for (const value of values) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    select.append(option);
  }
  // A previously chosen value may no longer exist after a data refresh; fall back to "All".
  select.value = values.includes(selected) ? selected : '';
  if (select.value !== selected) {
    if (select === locationFilter) state.filters.location = select.value;
    if (select === statusFilter) state.filters.status = select.value;
  }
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
  syncFilterOptions();
}

function syncWorkspaceSummary() {
  const total = CATEGORY_ORDER.reduce((sum, category) => sum + getRecords(category).length, 0);
  const loadedTime = state.loadedAt?.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const role = getWorkspace()?.profile.role;
  const access = role
    ? `${role.charAt(0).toUpperCase()}${role.slice(1)}`
    : (getWorkspace()?.capabilities.inventoryWrite ? 'Can edit' : 'Read only');
  workspaceSummary.textContent = `${total} active items · loaded ${loadedTime} · ${access}`;
}

function syncWriteControls() {
  const canWrite = getWorkspace()?.capabilities.inventoryWrite === true;
  addRecordButton.hidden = !canWrite;
  if (canWrite) {
    const label = `Add ${getCategorySchema(state.category).singular.toLocaleLowerCase()}`;
    addRecordButton.textContent = label;
    addRecordButton.setAttribute('aria-label', label);
    addRecordButton.title = label;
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
    const message = element('p', 'record-list-empty', hasActiveFilters()
      ? `No ${schema.plural.toLocaleLowerCase()} match these filters.`
      : `No ${schema.plural.toLocaleLowerCase()} are available.`);
    content.append(message);
  } else {
    records.forEach((record) => {
      content.append(createRecordCard(state.category, record, schema));
    });
  }
  recordList.replaceChildren(content);

  const total = getRecords(state.category).length;
  const scope = records.length === total
    ? `${records.length} ${records.length === 1 ? 'item' : 'items'}`
    : `${records.length} of ${total} items`;
  document.querySelector('.ledger-label').textContent = scope;
  resultCount.textContent = hasActiveFilters() ? `Showing ${scope}` : scope;
  resultCount.hidden = false;
  syncFilterActiveState();
}

function syncFilterActiveState() {
  locationFilter.classList.toggle('is-active', Boolean(state.filters.location));
  statusFilter.classList.toggle('is-active', Boolean(state.filters.status));
  const activeCount = [state.filters.location, state.filters.status].filter(Boolean).length;
  filterCount.textContent = String(activeCount);
  filterCount.hidden = activeCount === 0;
  renderActiveFilters();
}

function renderActiveFilters() {
  const chips = [];
  if (state.filters.location) {
    chips.push([
      'location',
      getCategorySchema(state.category).locationFilterLabel ?? 'Location',
      state.filters.location,
      locationFilter,
    ]);
  }
  if (state.filters.status) chips.push(['status', 'Availability', state.filters.status, statusFilter]);

  if (chips.length === 0) {
    activeFilters.replaceChildren();
    activeFilters.hidden = true;
    return;
  }

  const nodes = chips.map(([key, label, value, select]) => {
    const chip = element('span', 'filter-chip');
    chip.append(element('span', 'filter-chip-label', `${label}: ${value}`));
    const remove = element('button', 'filter-chip-remove', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove ${label} filter: ${value}`);
    remove.addEventListener('click', () => {
      state.filters[key] = '';
      select.value = '';
      renderRecordList();
    });
    chip.append(remove);
    return chip;
  });

  const clearAll = element('button', 'filter-clear', 'Clear all');
  clearAll.type = 'button';
  clearAll.addEventListener('click', clearAllFilters);
  nodes.push(clearAll);

  activeFilters.replaceChildren(...nodes);
  activeFilters.hidden = false;
}

function filteredRecords() {
  return filterRecords(
    getRecords(state.category),
    { query: state.query, location: state.filters.location, status: state.filters.status },
    getCategorySchema(state.category),
  );
}

function hasActiveFilters() {
  return Boolean(state.query || state.filters.location || state.filters.status);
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
    renderFieldValue(value, readPath(record, column.path), column.type);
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
  state.editingSection = null;
  renderRecord(category, record);
  if (!recordDialog.open) recordDialog.showModal();
  recordContent.scrollTop = 0;
  requestAnimationFrame(() => recordClose.focus());
}

function renderRecord(category, record) {
  const schema = getCategorySchema(category);
  const editorSections = getEditorSections(category, getWorkspace(), record);
  const editableByTitle = new Map(editorSections.map((section) => [section.title, section]));
  const documentEditor = scopeEditorSection(editableByTitle.get('Document links'), 'Documents');
  const consumableEditor = scopeEditorSection(
    editableByTitle.get('Related inventory'),
    'Linked consumables',
    ['consumable_ids']
  );
  const accessoryEditor = scopeEditorSection(
    editableByTitle.get('Related inventory'),
    'Linked accessories',
    ['accessory_ids']
  );
  const equipmentEditor = scopeEditorSection(
    editableByTitle.get('Related inventory'),
    'Linked equipment',
    ['equipment_ids']
  );
  state.editingSection = null;
  recordContext.textContent = schema.singular;

  const fragment = document.createDocumentFragment();
  fragment.append(createRecordHeader(category, record, schema));

  const sectionNodes = getVisibleSections(category, getWorkspace().capabilities).map((section, index) => (
    createRecordSection(
      section.title,
      section.fields,
      record,
      `base-${index}`,
      editableByTitle.get(section.title) ?? null,
      category,
      record
    )
  ));

  const vendorSection = createVendorSection(category, record);
  if (vendorSection) sectionNodes.push(vendorSection);
  sectionNodes.push(createCustomFieldsSection(
    category,
    record,
    editableByTitle.get('Custom fields') ?? null
  ));

  if (category === 'equipment') {
    attachServiceHistory(
      sectionNodes.find((node) => node.dataset.sectionTitle === MAINTENANCE_SECTION_TITLE),
      record
    );
    sectionNodes.push(createCollectionSection(
      'Documents',
      record.documents,
      DOCUMENT_FIELDS,
      'document_type',
      'No documents have been added.',
      {
        editorSectionDefinition: documentEditor,
        category,
        record,
        actionLabel: 'Add or edit',
      }
    ));
    sectionNodes.push(createRelationshipSection(
      'Linked consumables',
      'consumable',
      record.consumables,
      { editorSectionDefinition: consumableEditor, category, record }
    ));
    sectionNodes.push(createRelationshipSection(
      'Linked accessories',
      'accessory',
      record.accessories,
      { editorSectionDefinition: accessoryEditor, category, record }
    ));
    sectionNodes.push(createRelationshipSection(
      'Linked software',
      'software',
      record.software
    ));
  } else if (category === 'consumable') {
    attachPurchaseHistory(
      sectionNodes.find((node) => node.dataset.sectionTitle === 'Cost and sourcing'),
      record,
      { confirmAction }
    );
    sectionNodes.push(createRelationshipSection(
      'Linked equipment',
      'equipment',
      record.equipment,
      { editorSectionDefinition: equipmentEditor, category, record }
    ));
  } else if (category === 'accessory') {
    if (record.equipment_id != null) {
      sectionNodes.push(createRelationshipSection('Linked equipment', 'equipment', [{
        equipment_id: record.equipment_id,
        equipment_name: record.equipment_name,
      }]));
    }
  } else if (category === 'software') {
    attachVersionHistory(
      sectionNodes.find((node) => node.dataset.sectionTitle === SOFTWARE_VERSION_SECTION_TITLE),
      record,
      { confirmAction }
    );
    sectionNodes.push(createRelationshipSection(
      'Linked equipment',
      'equipment',
      record.equipment,
      { editorSectionDefinition: equipmentEditor, category, record }
    ));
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

function scopeEditorSection(sectionDefinition, title, fieldPaths = null) {
  if (!sectionDefinition) return null;
  const includedPaths = fieldPaths ? new Set(fieldPaths) : null;
  const fields = includedPaths
    ? sectionDefinition.fields.filter((field) => includedPaths.has(field.path))
    : sectionDefinition.fields;
  if (fields.length === 0) return null;
  return {
    title,
    fields,
  };
}

function createRecordHeader(category, record, schema) {
  const header = element('header', 'record-masthead');
  const copy = element('div', 'record-masthead-copy');
  copy.append(element('p', 'record-eyebrow', schema.singular));

  const title = element('h2', 'record-title', displayText(readPath(record, schema.namePath)));
  title.id = 'record-title';
  copy.append(title);

  const status = readPath(record, schema.statusPath);
  const approval = schema.approvalPath ? readPath(record, schema.approvalPath) : null;
  if (hasValue(status) || hasValue(approval)) {
    const summary = element('div', 'record-summary-line');
    if (hasValue(status)) summary.append(createStatusBadge(status));
    if (hasValue(approval)) summary.append(createStatusBadge(approval));
    copy.append(summary);
  }
  header.append(copy);

  if (schema.photoPath) header.append(createRecordPhoto(category, record, schema));
  return header;
}

function createRecordPhoto(category, record, schema) {
  const figure = element('figure', 'record-photo');
  const frame = element('div', 'record-photo-frame');
  const path = readPath(record, schema.photoPath);

  if (path) {
    const image = element('img', 'record-photo-image');
    image.alt = `Photo of ${displayText(readPath(record, schema.namePath))}`;
    image.decoding = 'async';
    image.addEventListener('error', () => {
      if (image.isConnected) {
        frame.replaceChildren(element('p', 'record-photo-empty', 'Photo unavailable.'));
      }
    }, { once: true });
    // The bucket is private, so the source is a signed URL that has to be
    // fetched. The frame is sized by CSS rather than by the image, so the
    // masthead does not reflow when the URL arrives.
    recordPhotoUrl(path).then((url) => {
      if (!image.isConnected) return;
      if (url) image.src = url;
      else frame.replaceChildren(element('p', 'record-photo-empty', 'Photo unavailable.'));
    });
    frame.append(image);
  } else {
    frame.append(element('p', 'record-photo-empty', 'No photo yet'));
  }
  figure.append(frame);

  if (getWorkspace().capabilities.inventoryWrite) {
    figure.append(createRecordPhotoControls(category, record, schema, path));
  }
  return figure;
}

function createRecordPhotoControls(category, record, schema, path) {
  const controls = element('figcaption', 'record-photo-controls');

  const input = document.createElement('input');
  input.type = 'file';
  input.id = 'record-photo-input';
  input.className = 'record-photo-input';
  input.accept = PHOTO_ACCEPT_ATTRIBUTE;
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    // Cleared before the upload so that reselecting the same file after a
    // failure still fires a change event.
    input.value = '';
    if (file) applyRecordPhoto(category, record, schema, file);
  });

  const chooser = element('label', 'record-photo-action', path ? 'Replace photo' : 'Add photo');
  chooser.setAttribute('for', input.id);
  // The input precedes its label so a focus ring can be drawn on the label
  // while the clipped input holds focus.
  controls.append(input, chooser);

  if (path) {
    const remove = element('button', 'record-photo-action record-photo-remove', 'Remove');
    remove.type = 'button';
    remove.addEventListener('click', () => removeRecordPhotoWithConfirmation(category, record, schema));
    controls.append(remove);
  }
  return controls;
}

async function removeRecordPhotoWithConfirmation(category, record, schema) {
  const confirmed = await confirmAction({
    title: 'Remove this photo?',
    message: 'The image is deleted from storage. Uploading a replacement is the only way to restore it.',
    confirmLabel: 'Remove',
    danger: true,
  });
  if (confirmed) applyRecordPhoto(category, record, schema, null);
}

async function applyRecordPhoto(category, record, schema, file) {
  if (state.saving) return;
  const id = recordId(category, record);
  const previousPath = readPath(record, schema.photoPath);
  let uploadedPath = null;

  state.saving = true;
  try {
    if (file) {
      showToast('Optimizing photo…');
      const { blob, extension } = await compressRecordPhoto(file);
      uploadedPath = await uploadRecordPhoto(category, id, blob, extension);
    }
    const savedRecord = await saveInventoryRecord(category, {
      id,
      expectedUpdatedAt: record.updated_at,
      patch: { [schema.photoPath]: uploadedPath },
    });
    if (previousPath) removeRecordPhoto(previousPath);
    renderRecord(category, savedRecord);
    showToast(file ? 'Photo saved.' : 'Photo removed.');
  } catch (error) {
    // The record still points at the previous photo, so an upload that got as
    // far as the bucket is now unreachable.
    if (uploadedPath) removeRecordPhoto(uploadedPath);
    showToast(error.message);
  } finally {
    state.saving = false;
  }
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
  clearPendingRecordPhoto();
  state.lastFocusedElement = addRecordButton;
  state.recordHistory = [];
  state.activeRecord = { category, id: null };
  state.recordMode = 'create';
  state.editorSections = getEditorSections(category, getWorkspace(), {});
  renderCreateRecord(category);
  recordDialog.showModal();
  recordContent.scrollTop = 0;
  focusFirstEditorField();
}

function renderCreateRecord(category) {
  const schema = getCategorySchema(category);
  recordContext.textContent = `New ${schema.singular.toLocaleLowerCase()}`;

  const form = element('form', 'record-editor');
  form.id = 'record-editor';
  form.addEventListener('submit', submitRecordEditor);

  const masthead = element('header', 'record-masthead editor-masthead');
  const copy = element('div', 'record-masthead-copy');
  copy.append(element('p', 'record-eyebrow', `Add ${schema.singular}`));
  const title = element(
    'h2',
    'record-title',
    `New ${schema.singular.toLocaleLowerCase()}`
  );
  title.id = 'record-title';
  copy.append(title);
  masthead.append(copy);
  if (schema.photoPath) masthead.append(createPendingRecordPhoto(category, schema));
  form.append(masthead);

  const sectionNodes = state.editorSections.map((section, index) => (
    createEditorSection(section, {}, index)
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
  const saveButton = element('button', 'btn btn-primary', `Add ${schema.singular.toLocaleLowerCase()}`);
  saveButton.type = 'submit';
  actions.append(cancelButton, saveButton);
  footer.append(actions);
  form.append(footer);
  recordContent.replaceChildren(form);
}

function createPendingRecordPhoto(category, schema) {
  const figure = element('figure', 'record-photo pending-record-photo');
  const frame = element('div', 'record-photo-frame');

  if (state.pendingPhotoUrl) {
    const image = element('img', 'record-photo-image');
    image.alt = `New ${schema.singular.toLocaleLowerCase()} photo preview`;
    image.src = state.pendingPhotoUrl;
    frame.append(image);
  } else {
    frame.append(element('p', 'record-photo-empty', 'No photo yet'));
  }
  figure.append(frame);

  const controls = element('figcaption', 'record-photo-controls');
  const input = document.createElement('input');
  input.type = 'file';
  input.id = `new-${category}-photo-input`;
  input.className = 'record-photo-input';
  input.accept = PHOTO_ACCEPT_ATTRIBUTE;
  input.disabled = state.photoProcessing;
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (file) await stagePendingRecordPhoto(file);
  });

  const chooser = element(
    'label',
    'record-photo-action',
    state.photoProcessing
      ? 'Optimizing…'
      : state.pendingPhoto
        ? 'Replace photo'
        : 'Add photo'
  );
  chooser.setAttribute('for', input.id);
  controls.append(input, chooser);

  if (state.pendingPhoto && !state.photoProcessing) {
    const remove = element('button', 'record-photo-action record-photo-remove', 'Remove');
    remove.type = 'button';
    remove.addEventListener('click', () => {
      clearPendingRecordPhoto();
      replacePendingRecordPhoto(category, schema, { focusChooser: true });
    });
    controls.append(remove);
  }

  figure.append(controls);
  return figure;
}

async function stagePendingRecordPhoto(file) {
  if (state.photoProcessing || state.recordMode !== 'create') return;
  const category = state.activeRecord?.category;
  const schema = getCategorySchema(category);
  state.photoProcessing = true;
  replacePendingRecordPhoto(category, schema);

  try {
    const photo = await compressRecordPhoto(file);
    clearPendingRecordPhoto();
    state.pendingPhoto = photo;
    state.pendingPhotoUrl = URL.createObjectURL(photo.blob);
    showToast('Photo optimized and ready to save.');
  } catch (error) {
    showToast(error.message);
  } finally {
    state.photoProcessing = false;
    replacePendingRecordPhoto(category, schema, { focusChooser: true });
  }
}

function replacePendingRecordPhoto(category, schema, { focusChooser = false } = {}) {
  const current = recordContent.querySelector('.pending-record-photo');
  if (!current) return;
  const replacement = createPendingRecordPhoto(category, schema);
  current.replaceWith(replacement);
  if (focusChooser) replacement.querySelector('.record-photo-action')?.focus();
}

function clearPendingRecordPhoto() {
  if (state.pendingPhotoUrl) URL.revokeObjectURL(state.pendingPhotoUrl);
  state.pendingPhoto = null;
  state.pendingPhotoUrl = null;
}

function createEditorSection(sectionDefinition, record, index) {
  const section = element('section', 'record-section editor-section');
  section.id = `record-section-edit-${slug(sectionDefinition.title)}-${index}`;
  section.dataset.sectionTitle = sectionDefinition.title;
  const header = element('div', 'record-section-header');
  const heading = element('h3', 'record-section-title');
  const chip = element('span', 'section-icon-chip');
  chip.append(sectionIcon(sectionDefinition.title));
  heading.append(chip, element('span', 'record-section-label', sectionDefinition.title));
  header.append(heading);
  section.append(header);
  section.append(createInlineEditorFields(sectionDefinition, record, `full-${index}`));
  return section;
}

function createInlineEditorFields(sectionDefinition, record, idPrefix) {
  if (sectionDefinition.fields.every(isRelationshipField)) {
    const relationships = element('div', 'inline-relationship-fields');
    for (const fieldDefinition of sectionDefinition.fields) {
      relationships.append(createRelationshipField(fieldDefinition, record));
    }
    return relationships;
  }

  const list = element('div', 'field-list inline-field-list');
  for (const fieldDefinition of sectionDefinition.fields) {
    const row = element('div', 'field-row inline-field-row');
    if (['textarea', 'text-list'].includes(fieldDefinition.type)) row.classList.add('inline-field-wide');
    const inputId = `editor-${idPrefix}-${slug(fieldDefinition.path)}`;
    const label = element('label', 'field-label', fieldDefinition.label);
    label.htmlFor = inputId;
    const value = element('div', 'field-value inline-field-value');
    appendEditorControl(value, fieldDefinition, record, inputId);
    row.append(label, value);
    list.append(row);
  }
  return list;
}

function appendEditorControl(container, fieldDefinition, record, inputId) {
  const input = createEditorInput(fieldDefinition, record);
  input.id = inputId;
  input.name = fieldDefinition.path;
  if (fieldDefinition.required) input.required = true;
  if (fieldDefinition.maxLength) input.maxLength = fieldDefinition.maxLength;
  container.append(input);
  if (!fieldDefinition.help) return;

  const help = element('p', 'editor-help', fieldDefinition.help);
  help.id = `${inputId}-help`;
  input.setAttribute('aria-describedby', help.id);
  container.append(help);
}

function createEditorInput(fieldDefinition, record) {
  const currentValue = fieldValueForInput(fieldDefinition, record);
  if (fieldDefinition.type === 'textarea') {
    const textarea = document.createElement('textarea');
    textarea.rows = 4;
    textarea.value = currentValue;
    return textarea;
  }

  if (['boolean', 'select', 'status', 'staff', 'vendor', 'equipment'].includes(fieldDefinition.type)) {
    const select = document.createElement('select');
    select.append(new Option('Not provided', ''));
    if (fieldDefinition.type === 'boolean') {
      select.append(new Option('Yes', 'true'), new Option('No', 'false'));
    } else {
      for (const option of fieldDefinition.options ?? []) {
        const value = typeof option === 'string' ? option : option.value;
        const label = typeof option === 'string' ? option : option.selectLabel ?? option.label;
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
    const minimum = fieldDefinition.min === undefined ? 0 : fieldDefinition.min;
    if (minimum != null) input.min = String(minimum);
  }
  if (fieldDefinition.type === 'url') input.placeholder = 'https://';
  return input;
}

function createRelationshipField(fieldDefinition, record) {
  const fieldset = element('fieldset', 'editor-field editor-field-wide relationship-field');
  fieldset.append(element('legend', 'editor-label', fieldDefinition.label));
  const selected = new Set((fieldValueForInput(fieldDefinition, record) || []).map(String));
  const searchId = `relationship-search-${slug(fieldDefinition.path)}`;
  const searchLabel = element('label', 'relationship-search-label', `Search ${fieldDefinition.label.toLocaleLowerCase()}`);
  searchLabel.htmlFor = searchId;
  const search = document.createElement('input');
  search.id = searchId;
  search.type = 'search';
  search.className = 'relationship-search';
  search.autocomplete = 'off';
  search.placeholder = 'Search name, ID, model, status, or location';

  const resultStatus = element('p', 'relationship-result-status');
  resultStatus.setAttribute('aria-live', 'polite');
  const noMatches = element('p', 'section-empty relationship-no-matches', 'No matching inventory items.');
  noMatches.hidden = true;
  const list = element('div', 'relationship-options');
  if (!fieldDefinition.options?.length) {
    list.append(element('p', 'section-empty', 'No inventory items are available to link.'));
    search.disabled = true;
  } else {
    for (const option of fieldDefinition.options) {
      const row = element('label', 'relationship-option');
      row.dataset.searchText = option.searchText ?? `${option.label} ${option.note ?? ''}`.toLocaleLowerCase();
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.name = fieldDefinition.path;
      checkbox.value = option.value;
      checkbox.checked = selected.has(String(option.value));
      checkbox.disabled = option.disabled === true;
      row.append(checkbox, element('span', 'relationship-option-name', option.label));
      if (option.note) row.append(element('small', null, option.note));
      list.append(row);
    }
    list.append(noMatches);
  }

  const updateStatus = () => {
    const options = [...list.querySelectorAll('.relationship-option')];
    const visible = options.filter((option) => !option.hidden).length;
    const checked = options.filter((option) => option.querySelector('input')?.checked).length;
    resultStatus.textContent = `${checked} selected · ${visible} of ${options.length} shown`;
    noMatches.hidden = visible !== 0;
  };
  search.addEventListener('input', () => {
    const queryTokens = search.value
      .trim()
      .toLocaleLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    for (const option of list.querySelectorAll('.relationship-option')) {
      const optionTokens = option.dataset.searchText.split(/\s+/);
      option.hidden = queryTokens.length > 0 && !queryTokens.every((queryToken) => (
        optionTokens.some((optionToken) => optionToken.startsWith(queryToken))
      ));
    }
    updateStatus();
  });
  list.addEventListener('change', updateStatus);
  updateStatus();

  const tools = element('div', 'relationship-tools');
  tools.append(searchLabel, search, resultStatus);
  fieldset.append(tools, list);
  return fieldset;
}

async function submitRecordEditor(event) {
  event.preventDefault();
  if (state.saving || state.photoProcessing) return;
  const form = event.currentTarget;
  const status = form.querySelector('#editor-status');
  const saveButton = form.querySelector('button[type="submit"]');
  status.textContent = '';

  try {
    const category = state.activeRecord.category;
    const patch = buildInventoryPatch(
      category,
      {},
      state.editorSections,
      collectEditorValues(form),
      { creating: true }
    );

    state.saving = true;
    saveButton.disabled = true;
    status.textContent = 'Saving changes…';
    let savedRecord = await saveInventoryRecord(category, {
      id: null,
      expectedUpdatedAt: null,
      patch,
    });
    let photoError = null;
    let uploadedPath = null;
    if (state.pendingPhoto) {
      try {
        status.textContent = 'Saving optimized photo…';
        uploadedPath = await uploadRecordPhoto(
          category,
          recordId(category, savedRecord),
          state.pendingPhoto.blob,
          state.pendingPhoto.extension
        );
        savedRecord = await saveInventoryRecord(category, {
          id: recordId(category, savedRecord),
          expectedUpdatedAt: savedRecord.updated_at,
          patch: { [getCategorySchema(category).photoPath]: uploadedPath },
        });
      } catch (error) {
        if (uploadedPath) removeRecordPhoto(uploadedPath);
        photoError = error;
      }
    }
    clearPendingRecordPhoto();
    state.activeRecord = { category, id: recordId(category, savedRecord) };
    state.recordMode = 'view';
    state.editorSections = [];
    syncCategoryTabs();
    syncWorkspaceSummary();
    renderRecordList();
    renderRecord(category, savedRecord);
    recordBack.hidden = state.recordHistory.length === 0;
    recordContent.scrollTop = 0;
    showToast(photoError
      ? `${getCategorySchema(category).singular} added, but the photo could not be saved: ${photoError.message}`
      : `${getCategorySchema(category).singular} added.`);
  } catch (error) {
    status.textContent = error.message;
    status.focus();
  } finally {
    state.saving = false;
    if (saveButton.isConnected) saveButton.disabled = false;
  }
}

function collectEditorValues(form) {
  return collectFieldValues(form, state.editorSections);
}

function collectSectionValues(fieldsContainer, sectionDefinition) {
  return collectFieldValues(fieldsContainer, [sectionDefinition]);
}

function collectFieldValues(container, sections) {
  const controls = [...container.querySelectorAll('[name]')];
  return Object.fromEntries(sections.flatMap((section) => section.fields.map((fieldDefinition) => {
    const matchingControls = controls.filter((control) => (
      control.name === fieldDefinition.path && !control.disabled
    ));
    const value = isRelationshipField(fieldDefinition)
      ? matchingControls.filter((control) => control.checked).map((control) => control.value)
      : matchingControls[0]?.value ?? '';
    return [fieldDefinition.path, value];
  })));
}

async function cancelRecordEditor() {
  if (state.saving || state.photoProcessing) return;
  if (editorHasChanges() && !await confirmAction({
    title: 'Discard unsaved changes?',
    message: 'The values in this form have not been sent to the database.',
    confirmLabel: 'Discard changes',
    danger: true,
  })) return;

  recordDialog.close();
}

async function requestRecordClose() {
  if (state.saving || state.photoProcessing) return;
  if (!await discardActiveSectionEdit({
    title: 'Close without saving?',
    message: 'Unsaved changes in this section will be discarded.',
    confirmLabel: 'Close and discard',
  })) return;
  if (state.recordMode === 'create' && editorHasChanges()) {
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
  if (state.pendingPhoto) return true;
  try {
    const patch = buildInventoryPatch(
      state.activeRecord.category,
      {},
      state.editorSections,
      collectEditorValues(form),
      { creating: true }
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

async function startSectionEdit(section, definition, category, record, editButton) {
  if (state.saving || state.editingSection?.node === section) return;
  if (!await discardActiveSectionEdit({
    title: state.editingSection
      ? `Discard unsaved changes to ${state.editingSection.title}?`
      : 'Discard unsaved changes?',
    message: 'The values in this section have not been sent to the database.',
    confirmLabel: 'Discard changes',
  })) return;

  const readBody = section.querySelector('.record-section-body');
  if (!readBody) return;

  const form = element('form', 'record-section-body section-edit-form');
  form.id = readBody.id;
  const fields = createInlineEditorFields(definition, record, `inline-${slug(definition.title)}`);
  form.append(fields);

  const status = element('p', 'section-edit-status');
  status.setAttribute('role', 'alert');
  status.tabIndex = -1;

  const actions = element('div', 'section-edit-actions');
  const refreshButton = element('button', 'btn btn-secondary section-refresh-button', 'Refresh record');
  refreshButton.type = 'button';
  refreshButton.hidden = true;
  const cancelButton = element('button', 'btn btn-secondary', 'Cancel');
  cancelButton.type = 'button';
  const saveButton = element('button', 'btn btn-primary', 'Save section');
  saveButton.type = 'submit';
  actions.append(refreshButton, cancelButton, saveButton);
  form.append(status, actions);

  const editingSection = {
    title: definition.title,
    definition,
    category,
    record,
    node: section,
    readBody,
    form,
    fields,
    editButton,
    status,
    refreshButton,
    saveButton,
  };
  state.editingSection = editingSection;
  editButton.setAttribute('aria-expanded', 'true');
  readBody.replaceWith(form);

  form.addEventListener('submit', saveSectionEdit);
  cancelButton.addEventListener('click', cancelSectionEdit);
  refreshButton.addEventListener('click', refreshSectionRecord);
  requestAnimationFrame(() => fields.querySelector('input, select, textarea')?.focus());
}

async function saveSectionEdit(event) {
  event.preventDefault();
  const editingSection = state.editingSection;
  if (!editingSection || event.currentTarget !== editingSection.form || state.saving) return;

  editingSection.status.textContent = '';
  editingSection.refreshButton.hidden = true;
  try {
    const patch = buildInventoryPatch(
      editingSection.category,
      editingSection.record,
      [editingSection.definition],
      collectSectionValues(editingSection.fields, editingSection.definition),
      { creating: false }
    );
    if (Object.keys(patch).length === 0) {
      stopSectionEdit({ focusEditButton: true });
      showToast('No changes to save.');
      return;
    }

    state.saving = true;
    editingSection.saveButton.disabled = true;
    editingSection.status.textContent = 'Saving changes…';
    const savedRecord = await saveInventoryRecord(editingSection.category, {
      id: recordId(editingSection.category, editingSection.record),
      expectedUpdatedAt: editingSection.record.updated_at,
      patch,
    });
    const savedTitle = editingSection.title;
    state.activeRecord = {
      category: editingSection.category,
      id: String(recordId(editingSection.category, savedRecord)),
    };
    syncCategoryTabs();
    syncWorkspaceSummary();
    renderRecordList();
    renderRecord(editingSection.category, savedRecord);
    recordBack.hidden = state.recordHistory.length === 0;
    focusSectionEditButton(savedTitle);
    showToast(`${savedTitle} saved.`);
  } catch (error) {
    editingSection.status.textContent = error.message;
    editingSection.status.focus();
    editingSection.refreshButton.hidden = !['PT409', '40001'].includes(error.code);
    showToast(error.message);
  } finally {
    state.saving = false;
    if (editingSection.saveButton.isConnected) editingSection.saveButton.disabled = false;
  }
}

async function cancelSectionEdit() {
  if (state.saving || !state.editingSection) return;
  if (sectionEditHasChanges() && !await confirmAction({
    title: `Discard unsaved changes to ${state.editingSection.title}?`,
    message: 'The values in this section have not been sent to the database.',
    confirmLabel: 'Discard changes',
    danger: true,
  })) return;
  stopSectionEdit({ focusEditButton: true });
}

async function refreshSectionRecord() {
  const editingSection = state.editingSection;
  if (!editingSection || state.saving) return;
  const confirmed = await confirmAction({
    title: 'Refresh this item?',
    message: 'The latest database values will replace this section draft.',
    confirmLabel: 'Refresh and discard',
    danger: true,
  });
  if (!confirmed) return;

  editingSection.refreshButton.disabled = true;
  editingSection.status.textContent = 'Refreshing item…';
  try {
    await loadInventory();
    state.loadedAt = new Date();
    syncAccountIdentity();
    syncCategoryTabs();
    syncWorkspaceSummary();
    syncWriteControls();
    renderRecordList();
    const refreshedRecord = getRecord(editingSection.category, state.activeRecord.id);
    if (!refreshedRecord) {
      recordDialog.close();
      showToast('This item is no longer in the active inventory.');
      return;
    }
    renderRecord(editingSection.category, refreshedRecord);
    focusSectionEditButton(editingSection.title);
    showToast('Item refreshed.');
  } catch (error) {
    editingSection.status.textContent = error.message;
    editingSection.status.focus();
  } finally {
    if (editingSection.refreshButton.isConnected) editingSection.refreshButton.disabled = false;
  }
}

async function discardActiveSectionEdit({ title, message, confirmLabel }) {
  if (!state.editingSection) return true;
  if (!sectionEditHasChanges()) {
    stopSectionEdit();
    return true;
  }
  const discard = await confirmAction({
    title,
    message,
    confirmLabel,
    danger: true,
  });
  if (discard) stopSectionEdit();
  return discard;
}

function sectionEditHasChanges() {
  const editingSection = state.editingSection;
  if (!editingSection) return false;
  try {
    const patch = buildInventoryPatch(
      editingSection.category,
      editingSection.record,
      [editingSection.definition],
      collectSectionValues(editingSection.fields, editingSection.definition),
      { creating: false }
    );
    return Object.keys(patch).length > 0;
  } catch {
    return true;
  }
}

function stopSectionEdit({ focusEditButton = false } = {}) {
  const editingSection = state.editingSection;
  if (!editingSection) return;
  editingSection.editButton.setAttribute('aria-expanded', 'false');
  editingSection.form.replaceWith(editingSection.readBody);
  state.editingSection = null;
  if (focusEditButton) requestAnimationFrame(() => editingSection.editButton.focus());
}

function focusSectionEditButton(title) {
  requestAnimationFrame(() => {
    const section = [...recordContent.querySelectorAll('.record-section')]
      .find((candidate) => candidate.dataset.sectionTitle === title);
    section?.querySelector('.section-edit-button')?.focus();
  });
}

function createRecordSection(
  title,
  fields,
  source,
  suffix,
  editorSectionDefinition = null,
  category = null,
  record = null
) {
  const section = element('section', 'record-section');
  section.id = `record-section-${slug(title)}-${suffix}`;
  section.dataset.sectionTitle = title;
  section.append(createRecordSectionHeader(
    section,
    title,
    editorSectionDefinition,
    category,
    record
  ));

  const body = element('div', 'record-section-body');
  body.id = `${section.id}-body`;
  const list = element('dl', 'field-list');
  // Photos are hidden from the UI for now; the image column stays in the schema
  // and database so it can return under the Overview section later.
  for (const field of fields) {
    if (field.type === 'image') continue;
    list.append(createFieldRow(field, readPath(source, field.path)));
  }
  body.append(list);
  section.append(body);
  return section;
}

function createRecordSectionHeader(
  section,
  title,
  editorSectionDefinition,
  category,
  record,
  { actionLabel = 'Edit', count = null } = {}
) {
  const header = element('div', 'record-section-header');
  const heading = element('h3', 'record-section-title');
  const chip = element('span', 'section-icon-chip');
  chip.append(sectionIcon(title));
  heading.append(chip, element('span', 'record-section-label', title));
  if (count != null) heading.append(element('span', 'section-count', String(count)));
  header.append(heading);
  if (!editorSectionDefinition || !getWorkspace().capabilities.inventoryWrite) return header;

  const editButton = element('button', 'section-edit-button', actionLabel);
  editButton.type = 'button';
  editButton.setAttribute('aria-expanded', 'false');
  editButton.setAttribute('aria-controls', `${section.id}-body`);
  editButton.addEventListener('click', () => (
    startSectionEdit(section, editorSectionDefinition, category, record, editButton)
  ));
  header.append(editButton);
  return header;
}

function createCustomFieldsSection(category, record, editorSectionDefinition = null) {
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
  section.append(createRecordSectionHeader(
    section,
    'Custom fields',
    editorSectionDefinition,
    category,
    record
  ));
  const body = element('div', 'record-section-body');
  body.id = `${section.id}-body`;
  const visibleFields = fields.filter((field) => field.type !== 'image');
  if (visibleFields.length === 0) {
    body.append(element('p', 'section-empty', 'No custom fields are defined.'));
  } else {
    const list = element('dl', 'field-list');
    for (const field of visibleFields) list.append(createFieldRow(field, values[field.path]));
    body.append(list);
  }
  section.append(body);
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

function createCollectionSection(
  title,
  records,
  fields,
  headingPath,
  emptyMessage,
  {
    editorSectionDefinition = null,
    category = null,
    record: parentRecord = null,
    actionLabel = 'Edit',
  } = {}
) {
  const section = element('section', 'record-section');
  section.id = `record-section-${slug(title)}`;
  section.dataset.sectionTitle = title;
  section.append(createRecordSectionHeader(
    section,
    title,
    editorSectionDefinition,
    category,
    parentRecord,
    { actionLabel, count: records?.length ?? 0 }
  ));

  const body = element('div', 'record-section-body');
  body.id = `${section.id}-body`;

  if (!records?.length) {
    body.append(element('p', 'section-empty', emptyMessage));
    section.append(body);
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
  body.append(collection);
  section.append(body);
  return section;
}

function createRelationshipSection(
  title,
  targetCategory,
  relatedRecords,
  { editorSectionDefinition = null, category = null, record = null } = {}
) {
  const section = element('section', 'record-section');
  section.id = `record-section-${slug(title)}`;
  section.dataset.sectionTitle = title;
  section.append(createRecordSectionHeader(
    section,
    title,
    editorSectionDefinition,
    category,
    record,
    { actionLabel: 'Add or edit', count: relatedRecords?.length ?? 0 }
  ));

  const body = element('div', 'record-section-body');
  body.id = `${section.id}-body`;

  if (!relatedRecords?.length) {
    body.append(element('p', 'section-empty', `No ${title.toLocaleLowerCase()} have been added.`));
    section.append(body);
    return section;
  }

  const collection = element('div', 'related-list');
  for (const related of relatedRecords) {
    const id = recordId(targetCategory, related);
    const fullRecord = getRecord(targetCategory, id);
    const schema = getCategorySchema(targetCategory);
    const name = displayText(readPath(fullRecord ?? related, schema.namePath), `${schema.singular} ${id}`);

    const tile = element('button', 'related-tile');
    tile.type = 'button';
    tile.disabled = !fullRecord;
    if (fullRecord) tile.addEventListener('click', () => showRecord(targetCategory, id));

    const info = element('span', 'related-tile-info');
    info.append(element('span', 'related-tile-name', name));
    const status = readPath(fullRecord ?? related, schema.statusPath);
    if (hasValue(status)) info.append(createStatusBadge(status));
    tile.append(createRelatedThumb(fullRecord ?? related, schema), info);
    collection.append(tile);
  }
  body.append(collection);
  section.append(body);
  return section;
}

function createRelatedThumb(record, schema) {
  const thumb = element('span', 'related-thumb');
  thumb.setAttribute('aria-hidden', 'true');
  if (!schema.photoPath) {
    thumb.append(createThumbPlaceholder());
    return thumb;
  }
  const path = readPath(record, schema.photoPath);
  if (!path) {
    thumb.append(createThumbPlaceholder());
    return thumb;
  }

  const image = element('img', 'related-thumb-image');
  image.alt = '';
  image.loading = 'lazy';
  image.decoding = 'async';
  const showPlaceholder = () => {
    if (image.isConnected) thumb.replaceChildren(createThumbPlaceholder());
  };
  image.addEventListener('error', showPlaceholder, { once: true });
  thumb.append(image);

  // A related item can disappear while its signed URL is being created.
  // Avoid writing the result into a tile that no longer represents the record.
  recordPhotoUrl(path).then((url) => {
    if (!image.isConnected) return;
    if (url) image.src = url;
    else showPlaceholder();
  });
  return thumb;
}

function createThumbPlaceholder() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.innerHTML = '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>';
  return svg;
}

function createSectionNavigation(sections) {
  const navigation = element('nav', 'record-index');
  navigation.setAttribute('aria-label', 'Detail sections');
  navigation.append(element('p', 'record-index-label', 'On this item'));
  const list = document.createElement('ol');

  for (const section of sections) {
    const item = document.createElement('li');
    const link = element('a', null);
    link.append(sectionIcon(section.dataset.sectionTitle));
    link.append(element('span', 'record-index-text', section.dataset.sectionTitle));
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


function syncAccountIdentity() {
  const profile = getWorkspace()?.profile;
  const email = profile?.email || state.email;
  const displayName = formatProfileName(profile, email);
  const initials = profileInitials(profile, email);
  const availability = normalizeAvailability(profile?.availability);
  const role = profile?.role;

  if (accountAvatar) accountAvatar.textContent = initials;
  if (accountAvatarLarge) accountAvatarLarge.textContent = initials;
  if (accountDisplayName) accountDisplayName.textContent = displayName;
  if (accountEmail) accountEmail.textContent = email;
  if (accountRole) {
    accountRole.textContent = role
      ? `${role.charAt(0).toUpperCase()}${role.slice(1)} access`
      : '';
  }

  setPresenceDot(accountPresence, availability);
  setPresenceDot(accountPresenceLarge, availability);
  if (availabilitySelect && document.activeElement !== availabilitySelect) {
    availabilitySelect.value = availability;
  }

  if (accountButton) {
    accountButton.title = `${displayName} · ${availabilityLabel(availability)}`;
    accountButton.setAttribute(
      'aria-label',
      accountPopover?.hidden === false
        ? 'Close account menu'
        : `Open account menu for ${displayName}, ${availabilityLabel(availability)}`
    );
  }

  if (openAccessAdmin) {
    openAccessAdmin.hidden = getWorkspace()?.capabilities.accessManage !== true;
  }
  if (openAppointmentManager) {
    openAppointmentManager.hidden = role !== 'admin';
  }
}

function setPresenceDot(node, availability) {
  if (!node) return;
  const value = normalizeAvailability(availability);
  node.dataset.availability = value;
  node.title = availabilityLabel(value);
}

function openAccountPopover() {
  cancelAccountMenuClose();
  syncAccountIdentity();
  accountPopover.hidden = false;
  accountButton.setAttribute('aria-expanded', 'true');
  accountButton.setAttribute('aria-label', 'Close account menu');
}

function closeAccountPopover({ restoreFocus = false } = {}) {
  cancelAccountMenuClose();
  accountMenuPinned = false;
  accountPopover.hidden = true;
  accountButton.setAttribute('aria-expanded', 'false');
  syncAccountIdentity();
  if (restoreFocus && !accountButton.hidden) accountButton.focus();
}

function scheduleAccountMenuClose() {
  if (accountMenuPinned) return;
  cancelAccountMenuClose();
  accountMenuCloseTimer = window.setTimeout(() => {
    if (!accountMenuPinned) closeAccountPopover();
  }, ACCOUNT_MENU_CLOSE_DELAY_MS);
}

function cancelAccountMenuClose() {
  if (accountMenuCloseTimer === null) return;
  window.clearTimeout(accountMenuCloseTimer);
  accountMenuCloseTimer = null;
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
