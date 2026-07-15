import { initTheme, toggleTheme } from './theme.js';
import {
  getRecord,
  getRecords,
  getSession,
  getWorkspace,
  loadInventory,
  signIn,
  signOut,
  subscribeToAuthChanges,
} from './storage.js';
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
const themeToggle = document.getElementById('theme-toggle');
const workspaceLoading = document.getElementById('workspace-loading');
const workspaceError = document.getElementById('workspace-error');
const workspaceSummary = document.getElementById('workspace-summary');
const categoryHeading = document.getElementById('category-heading');
const searchInput = document.getElementById('inventory-search');
const recordList = document.getElementById('record-list');
const recordDialog = document.getElementById('record-dialog');
const recordContent = document.getElementById('record-content');
const recordContext = document.getElementById('record-context');
const recordBack = document.getElementById('record-back');
const recordClose = document.getElementById('record-close');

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

recordClose.addEventListener('click', () => recordDialog.close());
recordBack.addEventListener('click', () => {
  const previous = state.recordHistory.pop();
  if (!previous) return;
  showRecord(previous.category, previous.id, { pushCurrent: false });
});

recordDialog.addEventListener('close', () => {
  state.activeRecord = null;
  state.recordHistory = [];
  recordContent.replaceChildren();
  if (state.lastFocusedElement?.isConnected) state.lastFocusedElement.focus();
  state.lastFocusedElement = null;
});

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
  workspaceSummary.textContent = `${total} active records across three registers · loaded ${loadedTime} · read only`;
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
    records.forEach((record, index) => {
      content.append(createRecordCard(state.category, record, schema, index));
    });
  }
  recordList.replaceChildren(content);

  const scope = records.length === getRecords(state.category).length
    ? `${records.length} ${records.length === 1 ? 'record' : 'records'}`
    : `${records.length} of ${getRecords(state.category).length} records`;
  document.querySelector('.ledger-label').textContent = scope;
}

function filteredRecords() {
  const records = getRecords(state.category);
  if (!state.query) return records;
  return records.filter((record) => JSON.stringify(record).toLocaleLowerCase().includes(state.query));
}

function createRecordCard(category, record, schema, index) {
  const card = element('article', 'inventory-card');
  card.setAttribute('role', 'listitem');
  const id = recordId(category, record);
  const name = displayText(readPath(record, schema.namePath));

  const heading = element('header', 'inventory-card-heading');
  const identity = element('div', 'inventory-card-identity');
  identity.append(element(
    'p',
    'inventory-card-reference',
    `${schema.singular} ${String(index + 1).padStart(2, '0')} · Record ${id}`
  ));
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

  const action = element('button', 'inventory-card-open', 'View full record');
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
  renderRecord(category, record);
  recordBack.hidden = state.recordHistory.length === 0;
  if (!recordDialog.open) recordDialog.showModal();
  recordContent.scrollTop = 0;
  requestAnimationFrame(() => recordClose.focus());
}

function renderRecord(category, record) {
  const schema = getCategorySchema(category);
  recordContext.textContent = `${schema.singular} · read-only database record`;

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
      'No documents are recorded.'
    ));
    sectionNodes.push(createCollectionSection(
      'Service history',
      record.service_logs,
      SERVICE_LOG_FIELDS,
      'work_order_id',
      'No service logs are recorded.'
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

  const summary = element('div', 'record-summary-line');
  const status = readPath(record, schema.statusPath);
  if (hasValue(status)) summary.append(createStatusBadge(status));
  summary.append(element('span', 'record-id', `Record ${recordId(category, record)}`));
  copy.append(summary);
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
    section.append(element('p', 'section-empty', `No ${title.toLocaleLowerCase()} are recorded.`));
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
      ['Record ID', record.consumable_id, 'id'],
      ['Status', record.status, 'status'],
      ['Quantity on hand', record.quantity_on_hand, 'number'],
      ['Unit of measure', record.unit_of_measure, 'text'],
      ['Relationship notes', record.notes, 'longtext'],
    ];
  }
  if (category === 'accessory') {
    return [
      ['Record ID', record.accessory_id, 'id'],
      ['Asset tag', record.asset_tag, 'id'],
      ['Status', record.status, 'status'],
    ];
  }
  return [
    ['Record ID', record.equipment_id, 'id'],
    ['Asset tag', record.asset_tag, 'id'],
    ['Relationship notes', record.notes, 'longtext'],
  ];
}

function createSectionNavigation(sections) {
  const navigation = element('nav', 'record-index');
  navigation.setAttribute('aria-label', 'Record sections');
  navigation.append(element('p', 'record-index-label', 'On this record'));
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
  return navigation;
}

function renderFieldValue(container, value, type, { compact = false } = {}) {
  if (!hasValue(value)) {
    container.append(element('span', 'unrecorded', compact ? 'Not recorded' : 'Not recorded'));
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
  themeToggle.textContent = dark ? 'Light' : 'Dark';
  themeToggle.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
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
