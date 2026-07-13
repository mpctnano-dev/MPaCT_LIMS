import { initTheme, toggleTheme } from './theme.js';
import { getFieldsForCategory, addField, setFieldShowOnHome, reorderFields, setFieldWidth } from './fields.js';
import { deleteItem, getItemsForCategory, getItem, saveItem, setItemRowHeight } from './items.js';
import { canEditInventory, canManageUsers, INVENTORY_ROLES } from './permissions.js';
import {
  getSession,
  inviteInventoryUser,
  listInventoryUsers,
  loadInventory,
  setInventoryUserRole,
  signIn,
  signOut,
} from './storage.js';

const DEFAULT_COLUMN_WIDTH = 168;
const MIN_COLUMN_WIDTH = 64;
const MIN_ROW_HEIGHT = 36;
const themeToggle = document.getElementById('theme-toggle');
syncThemeButton(initTheme());
themeToggle.addEventListener('click', () => {
  syncThemeButton(toggleTheme());
});

const state = {
  currentCategory: 'equipment',
  email: '',
  profile: null,
};

const STATUS_CLASS_BY_VALUE = new Map([
  ['Operational', 'status-badge-operational'],
  ['Stored in Crate', 'status-badge-stored'],
  ['Ordered / In Progress', 'status-badge-ordered'],
  ['Ordered / In Procurement', 'status-badge-ordered'],
]);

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
const workspaceLoading = document.getElementById('workspace-loading');
const workspaceError = document.getElementById('workspace-error');
const workspaceSummary = document.getElementById('workspace-summary');
const addItemButton = document.getElementById('add-item-btn');
const manageAccessButton = document.getElementById('manage-access-btn');
const categoryHeading = document.getElementById('category-heading');
const columnsButton = document.getElementById('columns-btn');
const columnsPopover = document.getElementById('columns-popover');
const tableScroll = document.querySelector('.table-scroll');

function canEdit() {
  return canEditInventory(state.profile?.role);
}

function syncWorkspaceSummary() {
  const count = getItemsForCategory(state.currentCategory).length;
  workspaceSummary.textContent = `${count} ${count === 1 ? 'record' : 'records'} · ${state.profile.role}`;
}

async function showWorkspace(session) {
  authScreen.hidden = true;
  inventoryApp.hidden = false;
  state.email = session.user.email ?? '';
  syncAccountIdentity();
  accountButton.hidden = false;
  workspaceLoading.hidden = false;
  workspaceError.hidden = true;
  tableScroll.hidden = true;

  try {
    state.profile = await loadInventory();
    syncAccountIdentity();
    renderTable('equipment');
    syncWorkspaceSummary();
    addItemButton.hidden = !canEdit();
    columnsButton.hidden = !canEdit();
    manageAccessButton.hidden = !canManageUsers(state.profile.role);
    workspaceLoading.hidden = true;
    tableScroll.hidden = false;
  } catch (error) {
    workspaceLoading.hidden = true;
    workspaceError.textContent = error.message;
    workspaceError.hidden = false;
  }
}

function showSignIn() {
  closeAccountPopover();
  state.email = '';
  state.profile = null;
  authScreen.hidden = false;
  inventoryApp.hidden = true;
  accountButton.hidden = true;
  manageAccessButton.hidden = true;
  signInForm.reset();
}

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
    showSignIn();
  } catch (error) {
    showToast(error.message);
  } finally {
    signOutButton.disabled = false;
  }
});

function accountInitials(email) {
  const name = email.split('@')[0] ?? '';
  const parts = name.split(/[._-]+/).filter(Boolean);
  const initials = parts.slice(0, 2).map((part) => part.charAt(0)).join('');
  return (initials || name.charAt(0) || '?').toUpperCase();
}

function syncAccountIdentity() {
  const initials = accountInitials(state.email);
  accountAvatar.textContent = initials;
  accountAvatarLarge.textContent = initials;
  accountEmail.textContent = state.email;
  accountRole.textContent = state.profile ? roleLabel(state.profile.role) : '';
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

accountButton.addEventListener('click', () => {
  if (accountPopover.hidden) openAccountPopover();
  else closeAccountPopover();
});

document.addEventListener('click', (event) => {
  if (accountPopover.hidden || event.target.closest('.header-actions')) return;
  closeAccountPopover();
});

function homeColumns(category) {
  return getFieldsForCategory(category).filter((field) => field.showOnHome);
}

function renderCell(field, value, item) {
  if (value == null || value === '') return '';
  if (field.kind === 'status') return statusBadgeHtml(value);
  if (field.kind === 'image') {
    const src = imageSrc(value);
    if (!src) return '';
    const itemName = item?.values?.name || field.label;
    return `<img class="table-thumbnail" src="${escapeAttribute(src)}" alt="${escapeAttribute(`${itemName} photo`)}" width="96" height="64" loading="lazy">`;
  }
  return escapeHtml(String(value));
}

// Table cells are built from user-entered field labels/values, so this
// guards against a label or value like "<img onerror=...>" being rendered
// as live HTML.
function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = String(str);
  return div.innerHTML;
}

function escapeAttribute(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function syncThemeButton(theme) {
  themeToggle.textContent = theme === 'dark' ? '☀' : '🌙';
  themeToggle.setAttribute(
    'aria-label',
    theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
  );
}

function imageSrc(value) {
  const src = String(value ?? '');
  if (
    src.startsWith('assets/') ||
    src.startsWith('./assets/') ||
    src.startsWith('https://')
  ) {
    return src;
  }
  return '';
}

function renderTable(category) {
  state.currentCategory = category;
  const columns = homeColumns(category);
  const items = getItemsForCategory(category);

  const thead = document.querySelector('#item-table thead');
  thead.innerHTML = `<tr>${columns
    .map(
      (f) => {
        const label = escapeHtml(f.label);
        const width = Number(f.width) > 0 ? Number(f.width) : DEFAULT_COLUMN_WIDTH;
        const ariaLabel = escapeAttribute(
          `${f.label} column. Drag, or focus and press Alt+Arrow keys, to reorder. Drag the right edge to resize.`
        );
        return `<th draggable="true" tabindex="0" data-field-id="${escapeAttribute(f.id)}" style="width:${width}px" aria-label="${ariaLabel}"><span class="th-label">${label}</span><span class="col-resize" data-resize-field="${escapeAttribute(f.id)}" role="separator" aria-hidden="true"></span></th>`;
      }
    )
    .join('')}</tr>`;
  wireHeaderReorder(category, columns);
  wireColumnResize(category);

  const tbody = document.querySelector('#item-table tbody');
  if (items.length === 0) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="${Math.max(columns.length, 1)}">No equipment records yet.</td></tr>`;
    return;
  }
  tbody.innerHTML = items
    .map((item) => {
      const cells = columns
        .map((f, index) => {
          const handle = index === 0
            ? `<span class="row-resize" data-resize-row="${escapeAttribute(item.id)}" aria-hidden="true"></span>`
            : '';
          return `<td>${renderCell(f, item.values[f.key], item)}${handle}</td>`;
        })
        .join('');
      const rowLabel = item.values.name || item.values[columns[0]?.key] || categoryLabel(category);
      const height = Number(item.rowHeight) > 0 ? ` style="height:${Number(item.rowHeight)}px"` : '';
      return `<tr tabindex="0" role="button" aria-label="Open ${escapeAttribute(rowLabel)}" data-item-id="${escapeAttribute(item.id)}"${height}>${cells}</tr>`;
    })
    .join('');

  wireRowOpen(category);
  wireRowResize(category);
}

function wireRowOpen(category) {
  document.querySelectorAll('#item-table tbody tr[data-item-id]').forEach((row) => {
    const open = () => openForView(category, row.dataset.itemId, { trigger: row });
    row.addEventListener('click', (event) => {
      if (event.target.closest('.row-resize')) return;
      open();
    });
    row.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      open();
    });
  });
}

// Consumables have no field definitions (the DB scopes those to equipment), so
// they get a fixed Name/Description table rather than the field-driven one.
function renderConsumableTable() {
  state.currentCategory = 'consumable';
  const items = getItemsForCategory('consumable');

  document.querySelector('#item-table thead').innerHTML =
    '<tr><th style="width:280px"><span class="th-label">Name</span></th><th><span class="th-label">Description</span></th></tr>';

  const tbody = document.querySelector('#item-table tbody');
  if (items.length === 0) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="2">No consumables yet.</td></tr>';
    return;
  }
  tbody.innerHTML = items
    .map((item) => `<tr tabindex="0" role="button" aria-label="Open ${escapeAttribute(item.values.name)}" data-item-id="${escapeAttribute(item.id)}"><td>${escapeHtml(item.values.name)}</td><td>${escapeHtml(item.values.description)}</td></tr>`)
    .join('');

  wireRowOpen('consumable');
}

function renderHome(category) {
  if (category === 'consumable') renderConsumableTable();
  else renderTable(category);
}

function switchHomeCategory(category) {
  document.querySelectorAll('.tab-bar .tab').forEach((tab) => {
    const active = tab.dataset.category === category;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  categoryHeading.textContent = category === 'consumable' ? 'Consumables' : 'Equipment';
  addItemButton.hidden = category !== 'equipment' || !canEdit();
  columnsButton.hidden = category !== 'equipment' || !canEdit();
  closeColumnsMenu();
  renderHome(category);
  syncWorkspaceSummary();
}

// Drag a header's right edge to set that column's width; drag a row's bottom
// edge to set its height. Both write live inline styles during the drag (no
// re-render, so it stays smooth) and persist once on release.
function wireColumnResize(category) {
  document.querySelectorAll('#item-table .col-resize').forEach((handle) => {
    handle.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const th = handle.closest('th');
      const fieldId = handle.dataset.resizeField;
      const startX = event.clientX;
      const startWidth = th.getBoundingClientRect().width;

      const onMove = (moveEvent) => {
        const width = Math.max(MIN_COLUMN_WIDTH, Math.round(startWidth + moveEvent.clientX - startX));
        th.style.width = `${width}px`;
      };
      const onUp = async () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        try {
          await setFieldWidth(category, fieldId, parseInt(th.style.width, 10));
        } catch (error) {
          showToast(error.message);
        }
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  });
}

function wireRowResize(category) {
  document.querySelectorAll('#item-table .row-resize').forEach((handle) => {
    handle.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const row = handle.closest('tr');
      const itemId = handle.dataset.resizeRow;
      const startY = event.clientY;
      const startHeight = row.getBoundingClientRect().height;

      const onMove = (moveEvent) => {
        const height = Math.max(MIN_ROW_HEIGHT, Math.round(startHeight + moveEvent.clientY - startY));
        row.style.height = `${height}px`;
      };
      const onUp = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        setItemRowHeight(category, itemId, parseInt(row.style.height, 10));
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  });
}

// Dropping a header onto another moves it in fields.js's storage order,
// which the add/edit popup also reads its field order from. Reordering
// the home table columns and the popup form are the same operation.
function wireHeaderReorder(category, columns) {
  let draggedId = null;

  async function applyReorder(fromId, toId) {
    if (!fromId || fromId === toId) return;
    const order = columns.map((f) => f.id);
    const fromIndex = order.indexOf(fromId);
    const toIndex = order.indexOf(toId);
    if (fromIndex === -1 || toIndex === -1) return;
    order.splice(fromIndex, 1);
    order.splice(toIndex, 0, fromId);
    try {
      await reorderFields(category, order);
      renderTable(category);
    } catch (error) {
      showToast(error.message);
    }
  }

  document.querySelectorAll('#item-table thead th').forEach((th) => {
    th.addEventListener('dragstart', () => {
      draggedId = th.dataset.fieldId;
    });
    th.addEventListener('dragover', (event) => event.preventDefault());
    th.addEventListener('drop', (event) => {
      event.preventDefault();
      applyReorder(draggedId, th.dataset.fieldId);
    });

    th.addEventListener('keydown', (event) => {
      if (!event.altKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
      event.preventDefault();
      const order = columns.map((f) => f.id);
      const index = order.indexOf(th.dataset.fieldId);
      const neighborIndex = event.key === 'ArrowLeft' ? index - 1 : index + 1;
      if (neighborIndex < 0 || neighborIndex >= order.length) return;
      applyReorder(th.dataset.fieldId, order[neighborIndex]);
      requestAnimationFrame(() => {
        document.querySelectorAll('#item-table thead th')[neighborIndex]?.focus();
      });
    });
  });
}

const overlay = document.getElementById('popup-overlay');
const popupForm = document.getElementById('popup-form');
const itemView = document.getElementById('item-view');
const popupTitle = document.getElementById('popup-title');
const popupBack = document.getElementById('popup-back');

let editingItemId = null;
let editingCategory = null;
let lastFocusedElement = null;
let popupMode = null;
let viewHistory = [];

// Opening from the table starts a fresh view; opening from a linked card
// navigates deeper and pushes the current item so Back can return to it.
function openForView(category, itemId, { pushCurrent = false, trigger } = {}) {
  const item = getItem(category, itemId);
  if (!item) return;
  if (overlay.hidden) {
    lastFocusedElement = trigger ?? document.activeElement;
    viewHistory = [];
  } else if (pushCurrent && editingItemId) {
    viewHistory.push({ category: editingCategory, id: editingItemId });
  }
  popupMode = 'view';
  editingCategory = category;
  editingItemId = itemId;
  popupTitle.textContent = item.values.name || categoryLabel(category);
  renderItemView(category, item);
  popupForm.hidden = true;
  itemView.hidden = false;
  overlay.hidden = false;
  syncBackButton();
  overlay.querySelector('.popup-body').scrollTop = 0;
  requestAnimationFrame(() => itemView.querySelector('button, a')?.focus());
}

function openForEdit(category, itemId, { trigger } = {}) {
  if (!canEdit()) return;
  if (overlay.hidden) lastFocusedElement = trigger ?? document.activeElement;
  popupMode = 'edit';
  editingCategory = category;
  editingItemId = itemId ?? null;
  const item = editingItemId ? getItem(category, editingItemId) : null;
  popupTitle.textContent = item ? `Edit ${item.values.name ?? ''}` : `Add ${categoryLabel(category)}`;
  renderPopupForm(category, item);
  itemView.hidden = true;
  popupForm.hidden = false;
  overlay.hidden = false;
  syncBackButton();
  requestAnimationFrame(() => {
    popupForm.querySelector('input, select, textarea, button')?.focus();
  });
}

// Back cancels an edit back to the item, steps back through viewed items, or
// closes when there is nowhere left to return to.
function goBack() {
  if (popupMode === 'edit' && editingItemId) {
    openForView(editingCategory, editingItemId);
    return;
  }
  const prev = viewHistory.pop();
  if (prev) {
    openForView(prev.category, prev.id);
    return;
  }
  closePopup();
}

function syncBackButton() {
  const canReturn = (popupMode === 'edit' && editingItemId) || viewHistory.length > 0;
  popupBack.setAttribute('aria-label', canReturn ? 'Back' : 'Close');
}

function closePopup() {
  overlay.hidden = true;
  popupForm.innerHTML = '';
  itemView.innerHTML = '';
  popupForm.hidden = true;
  itemView.hidden = true;
  editingItemId = null;
  editingCategory = null;
  popupMode = null;
  viewHistory = [];
  if (lastFocusedElement?.isConnected) {
    lastFocusedElement.focus();
  }
  lastFocusedElement = null;
}

function categoryLabel(category) {
  return { equipment: 'Equipment', consumable: 'Consumable', accessory: 'Accessory' }[category];
}

const LINK_SECTION_TITLE = {
  consumable: 'Consumables',
  accessory: 'Accessories',
  equipment: 'Related Equipment',
};

// The read-only item page. Consumables (and any non-equipment category) keep a
// simple hero + specifications. Equipment renders as a lab record: an asset-tag
// nameplate, a staff roster, and Details/Finance/Maintenance tabs fed from the
// lims_mvp_fields view. The item name lives in the always-visible navy popup
// header, so the record body leads with the asset tag, not a repeated title.
function renderItemView(category, item) {
  const fields = getFieldsForCategory(category);
  const photoField = fields.find((f) => f.kind === 'image');
  const statusField = fields.find((f) => f.kind === 'status');
  const photo = photoField ? imageSrc(item.values[photoField.key]) : '';
  const status = statusField ? item.values[statusField.key] : '';
  const description = item.values.description ?? '';

  if (category === 'equipment') {
    renderEquipmentRecord(item, { fields, photo, status, description });
  } else {
    renderSimpleItemView(category, item, { fields, photo, status, description });
  }
}

function renderSimpleItemView(category, item, { fields, photo, status, description }) {
  const eyebrow = [categoryLabel(category), item.values.catalogCategory]
    .filter(Boolean)
    .map(escapeHtml)
    .join(' <span class="dot">·</span> ');

  const specFields = fields.filter(
    (f) => f.kind !== 'image'
      && !['name', 'status', 'description'].includes(f.key)
      && item.values[f.key] != null && item.values[f.key] !== ''
  );

  const heroMedia = photo
    ? `<img class="hero-photo" src="${escapeAttribute(photo)}" alt="${escapeAttribute(`${item.values.name ?? ''} photo`)}">`
    : `<div class="hero-photo hero-photo-empty" aria-hidden="true">${escapeHtml((item.values.name ?? '?').charAt(0).toUpperCase())}</div>`;
  const statusBadge = status ? statusBadgeHtml(status) : '';

  const heroHtml = `
    <header class="hero">
      <div class="hero-media">${heroMedia}</div>
      <div class="hero-body">
        ${eyebrow ? `<p class="eyebrow">${eyebrow}</p>` : ''}
        <h2 class="hero-title">${escapeHtml(item.values.name ?? categoryLabel(category))}</h2>
        ${statusBadge ? `<div class="hero-status">${statusBadge}</div>` : ''}
        ${description ? `<p class="hero-description">${escapeHtml(description)}</p>` : ''}
      </div>
    </header>`;

  const specsSection = specFields.length ? `
    <section class="view-section">
      <h3 class="view-section-title">Specifications</h3>
      <dl class="spec-list">
        ${specFields.map((f) => `<div class="spec-row"><dt>${escapeHtml(f.label)}</dt><dd>${renderCell(f, item.values[f.key], item)}</dd></div>`).join('')}
      </dl>
    </section>` : '';

  const linksByCat = groupLinks(item.links);
  const linkSections = ['consumable', 'accessory', 'equipment']
    .filter((cat) => (linksByCat[cat] ?? []).length > 0)
    .map((cat) => linkSectionHtml(cat, linksByCat[cat]))
    .join('');

  itemView.innerHTML = heroHtml + specsSection + linkSections;
  wireItemViewActions(category, item);
}

// The equipment record. Field-definition values stay editable and drive the
// Specifications block; the read-only lims_mvp_fields groups on item.details
// fill the rest. Any group with no data collapses to "Not recorded yet."
function renderEquipmentRecord(item, { fields, photo, status, description }) {
  const details = item.details ?? {};

  const specPairs = fields
    .filter((f) => f.kind !== 'image'
      && !['name', 'status', 'description'].includes(f.key)
      && item.values[f.key] != null && item.values[f.key] !== '')
    .map((f) => ({ label: f.label, value: item.values[f.key], mono: f.kind === 'number' || f.kind === 'date' }));

  const media = photo
    ? `<img class="rec-media" src="${escapeAttribute(photo)}" alt="${escapeAttribute(`${item.values.name ?? ''} photo`)}">`
    : `<div class="rec-media rec-media-empty" aria-hidden="true">${escapeHtml((item.values.name ?? '?').charAt(0).toUpperCase())}</div>`;
  const eyebrow = details.equipmentType ? escapeHtml(details.equipmentType) : '';
  const assetRow = details.assetTag
    ? `<p class="rec-asset"><span class="rec-asset-k">Asset</span>${escapeHtml(details.assetTag)}</p>`
    : '';
  const statusHtml = status ? `<div class="rec-status">${statusBadgeHtml(status)}</div>` : '';
  const descHtml = description ? `<p class="rec-desc">${escapeHtml(description)}</p>` : '';
  const actions = canEdit()
    ? `<div class="rec-actions"><button type="button" class="btn btn-primary" id="view-edit-btn">Edit item</button><button type="button" class="btn btn-danger" id="view-delete-btn">Delete item</button></div>`
    : '';

  const head = `<header class="rec-head">${media}
    <div class="rec-ident">
      ${eyebrow ? `<p class="rec-eyebrow">${eyebrow}</p>` : ''}
      ${assetRow}
      ${statusHtml}
      ${descHtml}
    </div>
    ${actions}
  </header>`;

  const staff = (details.staff ?? []).filter((person) => person.name);
  const staffSection = staff.length ? `
    <section class="rec-section">
      <h3 class="rec-h">Assigned staff</h3>
      <div class="rec-roster">
        ${staff.map((person) => `<div class="rec-person"><span class="rec-badge">${escapeHtml(initialsFromName(person.name))}</span><span class="rec-person-id"><span class="rec-person-name">${escapeHtml(person.name)}</span><span class="rec-person-role">${escapeHtml(person.role)}</span></span></div>`).join('')}
      </div>
    </section>` : '';

  const consumablesNote = details.consumablesCount
    ? `<p class="rec-note"><b>${details.consumablesCount}</b> linked consumables — listed under the Consumables tab.</p>`
    : '';
  const detailsPanel = recSectionHtml('Specifications', specPairs)
    + recSectionHtml('Physical & Environmental', details.physical)
    + recSectionHtml('Ownership', details.ownership)
    + recSectionHtml('Documentation', details.docs)
    + consumablesNote;

  const acquisitionPairs = [
    { label: 'Purchase price', value: details.price, mono: true, figure: true },
    ...(details.acquisition ?? []),
  ];
  const financePanel = recSectionHtml('Acquisition', acquisitionPairs)
    + recSectionHtml('Vendor', details.vendor);

  const maintenancePanel = recSectionHtml('Calibration & Inspection', details.maintenance)
    + recSectionHtml('Compliance & Safety', details.compliance);

  itemView.innerHTML = head + staffSection + `
    <div class="item-tabs" role="tablist" aria-label="Equipment sections">
      <button type="button" class="item-tab" role="tab" id="view-tab-details" aria-controls="view-panel-details" aria-selected="true">Details</button>
      <button type="button" class="item-tab" role="tab" id="view-tab-finance" aria-controls="view-panel-finance" aria-selected="false">Finance</button>
      <button type="button" class="item-tab" role="tab" id="view-tab-maintenance" aria-controls="view-panel-maintenance" aria-selected="false">Maintenance</button>
    </div>
    <div class="item-panel" role="tabpanel" id="view-panel-details" aria-labelledby="view-tab-details">${detailsPanel}</div>
    <div class="item-panel" role="tabpanel" id="view-panel-finance" aria-labelledby="view-tab-finance" hidden>${financePanel}</div>
    <div class="item-panel" role="tabpanel" id="view-panel-maintenance" aria-labelledby="view-tab-maintenance" hidden>${maintenancePanel}</div>
  `;

  wireItemViewActions('equipment', item);
  wireItemTabs();
}

function initialsFromName(name) {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  const initials = parts.slice(0, 2).map((part) => part.charAt(0)).join('');
  return (initials || String(name).charAt(0) || '?').toUpperCase();
}

// A record section: heavy header + ruled rows, or a single "Not recorded yet."
// line when every value in the group is null.
function recSectionHtml(title, pairs) {
  const body = recRowsHtml(pairs) || '<p class="rec-empty">Not recorded yet.</p>';
  return `<section class="rec-section"><h3 class="rec-h">${escapeHtml(title)}</h3>${body}</section>`;
}

function recRowsHtml(pairs) {
  const rows = (pairs ?? []).filter((pair) => pair.value != null && pair.value !== '');
  return rows.length ? `<dl class="rec-rows">${rows.map(recRowHtml).join('')}</dl>` : '';
}

function recRowHtml(pair) {
  // mailto opens the mail client in place; document URLs open in a new tab so
  // the user doesn't navigate away from the inventory.
  const external = pair.href && !pair.href.startsWith('mailto:');
  const value = pair.href
    ? `<a class="rec-doclink" href="${escapeAttribute(pair.href)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${escapeHtml(pair.value)}</a>`
    : escapeHtml(String(pair.value));
  const cls = [pair.mono ? 'data' : '', pair.figure ? 'figure' : ''].filter(Boolean).join(' ');
  return `<div class="rec-row"><dt>${escapeHtml(pair.label)}</dt><dd${cls ? ` class="${cls}"` : ''}>${value}</dd></div>`;
}

function wireItemViewActions(category, item) {
  document.getElementById('view-edit-btn')?.addEventListener('click', (event) => {
    openForEdit(category, item.id, { trigger: event.currentTarget });
  });
  document.getElementById('view-delete-btn')?.addEventListener('click', async (event) => {
    const itemName = item.values.name || categoryLabel(category);
    if (!window.confirm(`Delete ${itemName}? This cannot be undone.`)) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await deleteItem(category, item.id);
      closePopup();
      renderHome(category);
      syncWorkspaceSummary();
      showToast(`${itemName} deleted`);
    } catch (error) {
      button.disabled = false;
      showToast(error.message);
    }
  });

  itemView.querySelectorAll('.link-card').forEach((card) => {
    card.addEventListener('click', () => {
      openForView(card.dataset.category, card.dataset.id, { pushCurrent: true, trigger: card });
    });
  });
}

function wireItemTabs() {
  const tabs = Array.from(itemView.querySelectorAll('.item-tab'));
  const select = (active) => {
    tabs.forEach((tab) => {
      const selected = tab === active;
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
    });
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      const step = event.key === 'ArrowRight' ? 1 : tabs.length - 1;
      const next = tabs[(index + step) % tabs.length];
      select(next);
      next.focus();
    });
  });
}

function statusBadgeHtml(status) {
  const className = STATUS_CLASS_BY_VALUE.get(status) ?? 'status-badge-default';
  return `<span class="status-badge ${className}">${escapeHtml(status)}</span>`;
}

// Groups an item's links by category, resolving each to the live item and
// silently dropping links whose target has since been deleted.
function groupLinks(links) {
  const grouped = {};
  for (const link of links ?? []) {
    const target = getItem(link.category, link.id);
    if (!target) continue;
    (grouped[link.category] ??= []).push(target);
  }
  return grouped;
}

function linkSectionHtml(cat, items) {
  const cards = items.map((item) => linkCardHtml(cat, item)).join('');
  return `<section class="view-section">
    <h3 class="view-section-title">${LINK_SECTION_TITLE[cat]}<span class="count">${items.length}</span></h3>
    <div class="link-grid">${cards}</div>
  </section>`;
}

function linkCardHtml(cat, item) {
  const fields = getFieldsForCategory(cat);
  const photoField = fields.find((f) => f.kind === 'image');
  const statusField = fields.find((f) => f.kind === 'status');
  const photo = photoField ? imageSrc(item.values[photoField.key]) : '';
  const status = statusField ? item.values[statusField.key] : '';
  const name = item.values.name ?? '(unnamed)';
  const media = photo
    ? `<img src="${escapeAttribute(photo)}" alt="" loading="lazy">`
    : `<span class="link-card-initial" aria-hidden="true">${escapeHtml(name.charAt(0).toUpperCase())}</span>`;
  return `<button type="button" class="link-card" data-category="${escapeAttribute(cat)}" data-id="${escapeAttribute(item.id)}" aria-label="${escapeAttribute(`Open ${name}`)}">
    <span class="link-card-media">${media}</span>
    <span class="link-card-body">
      <span class="link-card-name">${escapeHtml(name)}</span>
      ${status ? statusBadgeHtml(status) : ''}
    </span>
  </button>`;
}

function renderPopupForm(category, item) {
  const fields = getFieldsForCategory(category);
  popupForm.innerHTML = `<div id="popup-fields" class="popup-fields">`
    + fields.map((field) => fieldInputHtml(field, item?.values[field.key])).join('')
    + `</div>`
    + addFieldRowHtml()
    + '<button type="submit" class="btn btn-primary popup-save">Save</button>';

  wirePopupReorder(category);
  wireAddFieldSection(category, item);
}

// The drag handle — not the whole row — carries draggable so dragging inside
// an input to select text doesn't start a field reorder. Order is read back
// from the DOM after a move, so the popup form and home table columns stay in
// lockstep through the same reorderFields() the table header uses.
function fieldRowHtml(field, controlHtml) {
  const label = escapeHtml(field.label);
  return `<div class="form-field" data-field-id="${escapeAttribute(field.id)}">
    <span class="field-drag" draggable="true" tabindex="0" role="button" aria-label="${escapeAttribute(`Reorder ${field.label}. Drag, or press Alt+Up/Down.`)}">⠿</span>
    <div class="field-control">${controlHtml}</div>
  </div>`;
}

function fieldInputHtml(field, value) {
  const id = `field-${field.id}`;
  const escapedId = escapeAttribute(id);
  const escapedLabel = escapeHtml(field.label);
  if (field.kind === 'status') {
    const options = (field.options ?? [])
      .map((opt) => {
        const selected = opt.value === value ? ' selected' : '';
        return `<option value="${escapeAttribute(opt.value)}"${selected}>${escapeHtml(opt.value)}</option>`;
      })
      .join('');
    return fieldRowHtml(field, `<label for="${escapedId}">${escapedLabel}</label>
      <select id="${escapedId}" name="${escapeAttribute(field.key)}"><option value="">-</option>${options}</select>`);
  }
  if (field.kind === 'image') {
    const safeSrc = imageSrc(value);
    const preview = safeSrc
      ? `<img class="image-preview" src="${escapeAttribute(safeSrc)}" alt="${escapeAttribute(`${field.label} preview`)}" width="100">`
      : '';
    return fieldRowHtml(field, `<label for="${escapedId}">${escapedLabel}</label>
      ${preview}<input id="${escapedId}" name="${escapeAttribute(field.key)}" type="url" inputmode="url" placeholder="https://…" value="${escapeAttribute(value ?? '')}">`);
  }
  if (field.key === 'description') {
    return fieldRowHtml(field, `<label for="${escapedId}">${escapedLabel}</label>
      <textarea id="${escapedId}" name="${escapeAttribute(field.key)}" rows="4">${escapeHtml(value ?? '')}</textarea>`);
  }
  const inputType = { text: 'text', number: 'number', date: 'date' }[field.kind] ?? 'text';
  const required = field.key === 'name' ? ' required' : '';
  return fieldRowHtml(field, `<label for="${escapedId}">${escapedLabel}</label>
    <input id="${escapedId}" name="${escapeAttribute(field.key)}" type="${inputType}" value="${escapeAttribute(value ?? '')}"${required}>`);
}

// Reorders live DOM nodes rather than re-rendering, so a field the user has
// typed into but not yet saved keeps its value while being moved. Persisting
// reads the resulting DOM order and hands it to reorderFields(), which also
// drives the home table's column order.
function wirePopupReorder(category) {
  const container = document.getElementById('popup-fields');
  let draggedRow = null;

  async function persistOrder() {
    const order = [...container.querySelectorAll('.form-field')].map((row) => row.dataset.fieldId);
    try {
      await reorderFields(category, order);
      renderTable(state.currentCategory);
    } catch (error) {
      showToast(error.message);
    }
  }

  container.querySelectorAll('.form-field').forEach((row) => {
    const handle = row.querySelector('.field-drag');

    handle.addEventListener('dragstart', (event) => {
      draggedRow = row;
      event.dataTransfer.effectAllowed = 'move';
    });
    row.addEventListener('dragover', (event) => event.preventDefault());
    row.addEventListener('drop', (event) => {
      event.preventDefault();
      if (!draggedRow || draggedRow === row) return;
      const rows = [...container.querySelectorAll('.form-field')];
      const insertBefore = rows.indexOf(draggedRow) > rows.indexOf(row);
      container.insertBefore(draggedRow, insertBefore ? row : row.nextSibling);
      persistOrder();
    });

    handle.addEventListener('keydown', (event) => {
      if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
      event.preventDefault();
      const sibling = event.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
      if (!sibling) return;
      container.insertBefore(event.key === 'ArrowUp' ? row : sibling, event.key === 'ArrowUp' ? sibling : row);
      handle.focus();
      persistOrder();
    });
  });
}

function addFieldRowHtml() {
  return `
    <div class="add-field-row">
      <button type="button" id="add-field-link" class="add-field-link">+ Add field</button>
      <div id="add-field-inputs" hidden>
        <div class="form-field">
          <label for="new-field-label">Field label</label>
          <input id="new-field-label" type="text" placeholder="e.g. Wavelength (nm)">
        </div>
        <div class="form-field">
          <label for="new-field-kind">Field type</label>
          <select id="new-field-kind">
            <option value="text">Text</option>
            <option value="number">Number</option>
            <option value="date">Date</option>
          </select>
        </div>
        <div class="form-field">
          <label><input id="new-field-show-on-home" type="checkbox"> Show on homepage table</label>
        </div>
        <button type="button" id="add-field-confirm" class="btn">Add field</button>
        <div id="add-field-error" class="add-field-error" hidden></div>
      </div>
    </div>`;
}

function wireAddFieldSection(category, item) {
  document.getElementById('add-field-link').addEventListener('click', () => {
    document.getElementById('add-field-inputs').hidden = false;
    document.getElementById('add-field-link').hidden = true;
  });

  document.getElementById('add-field-confirm').addEventListener('click', async (event) => {
    const label = document.getElementById('new-field-label').value.trim();
    const kind = document.getElementById('new-field-kind').value;
    const showOnHome = document.getElementById('new-field-show-on-home').checked;
    const errorEl = document.getElementById('add-field-error');
    if (!label) {
      errorEl.textContent = 'Enter a field label';
      errorEl.hidden = false;
      return;
    }

    const button = event.currentTarget;
    button.disabled = true;
    try {
      const field = await addField(category, { label, kind });
      if (showOnHome) {
        await setFieldShowOnHome(category, field.id, true);
        renderTable(category);
      }
      renderPopupForm(category, editingItemId ? getItem(category, editingItemId) : item);
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
}

popupForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const formData = new FormData(popupForm);
  const savedCategory = editingCategory;
  const existingItem = editingItemId ? getItem(editingCategory, editingItemId) : null;
  const values = existingItem ? { ...existingItem.values } : {};

  for (const [key, value] of formData.entries()) values[key] = value;

  const submitButton = popupForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    const saved = await saveItem(savedCategory, { id: editingItemId, values, links: [] });
    editingItemId = saved.id;
    renderHome(state.currentCategory);
    syncWorkspaceSummary();
    showToast(`${categoryLabel(savedCategory)} saved`);
    openForView(savedCategory, saved.id);
  } catch (error) {
    showToast(error.message);
  } finally {
    submitButton.disabled = false;
  }
});

addItemButton.addEventListener('click', (event) => {
  openForEdit(state.currentCategory, null, { trigger: event.currentTarget });
});
document.querySelectorAll('.tab-bar .tab').forEach((tab) => {
  tab.addEventListener('click', () => switchHomeCategory(tab.dataset.category));
});

// A checklist of every equipment field toggling its show_on_home flag, which
// drives which columns the home table renders. show_on_home lives on the shared
// field definition, so this is editor config, not a per-user preference.
function renderColumnsMenu() {
  const columnFields = getFieldsForCategory('equipment');
  const visibleCount = columnFields.filter((field) => field.showOnHome).length;
  columnsPopover.innerHTML = columnFields
    .map((field) => {
      const checked = field.showOnHome ? ' checked' : '';
      // Keep at least one column so the table can't render header-less.
      const locked = field.showOnHome && visibleCount <= 1 ? ' disabled' : '';
      return `<label class="columns-option"><input type="checkbox" data-field-id="${escapeAttribute(field.id)}"${checked}${locked}><span>${escapeHtml(field.label)}</span></label>`;
    })
    .join('');

  columnsPopover.querySelectorAll('input[type="checkbox"]').forEach((input) => {
    input.addEventListener('change', async () => {
      const fieldId = input.dataset.fieldId;
      input.disabled = true;
      try {
        await setFieldShowOnHome('equipment', fieldId, input.checked);
        renderTable('equipment');
        renderColumnsMenu();
        columnsPopover.querySelector(`[data-field-id="${CSS.escape(fieldId)}"]`)?.focus();
      } catch (error) {
        input.checked = !input.checked;
        input.disabled = false;
        showToast(error.message);
      }
    });
  });
}

function openColumnsMenu() {
  renderColumnsMenu();
  columnsPopover.hidden = false;
  columnsButton.setAttribute('aria-expanded', 'true');
}

function closeColumnsMenu() {
  columnsPopover.hidden = true;
  columnsButton.setAttribute('aria-expanded', 'false');
}

columnsButton.addEventListener('click', () => {
  if (columnsPopover.hidden) openColumnsMenu();
  else closeColumnsMenu();
});

document.addEventListener('click', (event) => {
  if (columnsPopover.hidden || event.target.closest('.columns-menu')) return;
  closeColumnsMenu();
});
popupBack.addEventListener('click', goBack);
document.getElementById('popup-close').addEventListener('click', closePopup);

const accessOverlay = document.getElementById('access-overlay');
const accessUsers = document.getElementById('access-users');
const accessLoading = document.getElementById('access-loading');
const accessError = document.getElementById('access-error');
const inviteUserForm = document.getElementById('invite-user-form');

function closeAccessPanel() {
  accessOverlay.hidden = true;
  accountButton.focus();
}

async function openAccessPanel() {
  if (!canManageUsers(state.profile?.role)) return;
  accessOverlay.hidden = false;
  accessLoading.hidden = false;
  accessUsers.hidden = true;
  accessError.hidden = true;
  document.getElementById('access-close').focus();
  try {
    const data = await listInventoryUsers();
    renderAccessUsers(data.users ?? []);
    accessUsers.hidden = false;
  } catch (error) {
    accessError.textContent = error.message;
    accessError.hidden = false;
  } finally {
    accessLoading.hidden = true;
  }
}

function renderAccessUsers(users) {
  if (users.length === 0) {
    accessUsers.innerHTML = '<p class="access-empty">No people have inventory access.</p>';
    return;
  }
  accessUsers.innerHTML = users
    .sort((a, b) => a.email.localeCompare(b.email))
    .map((user) => {
      const options = INVENTORY_ROLES.map((role) =>
        `<option value="${role}"${role === user.role ? ' selected' : ''}>${roleLabel(role)}</option>`
      ).join('');
      const status = user.confirmed ? 'Active' : 'Invitation pending';
      return `<div class="access-user">
        <div><strong>${escapeHtml(user.email || 'Email unavailable')}</strong><span>${status}</span></div>
        <label><span class="visually-hidden">Access level for ${escapeHtml(user.email)}</span><select data-user-id="${escapeAttribute(user.id)}" data-current-role="${escapeAttribute(user.role)}">${options}</select></label>
      </div>`;
    })
    .join('');

  accessUsers.querySelectorAll('select[data-user-id]').forEach((select) => {
    select.addEventListener('change', async () => {
      const previousRole = select.dataset.currentRole;
      select.disabled = true;
      try {
        await setInventoryUserRole(select.dataset.userId, select.value);
        select.dataset.currentRole = select.value;
        showToast('Access level updated');
      } catch (error) {
        select.value = previousRole;
        showToast(error.message);
      } finally {
        select.disabled = false;
      }
    });
  });
}

function roleLabel(role) {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

inviteUserForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const submitButton = inviteUserForm.querySelector('button[type="submit"]');
  const formData = new FormData(inviteUserForm);
  submitButton.disabled = true;
  accessError.hidden = true;
  try {
    await inviteInventoryUser(formData.get('email'), formData.get('role'));
    inviteUserForm.reset();
    showToast('Invitation sent');
    await openAccessPanel();
  } catch (error) {
    accessError.textContent = error.message;
    accessError.hidden = false;
  } finally {
    submitButton.disabled = false;
  }
});

manageAccessButton.addEventListener('click', () => {
  closeAccountPopover();
  openAccessPanel();
});
document.getElementById('access-close').addEventListener('click', closeAccessPanel);
accessOverlay.addEventListener('click', (event) => {
  if (event.target === accessOverlay) closeAccessPanel();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (!accessOverlay.hidden) closeAccessPanel();
  else if (!accountPopover.hidden) closeAccountPopover({ restoreFocus: true });
  else if (!columnsPopover.hidden) { closeColumnsMenu(); columnsButton.focus(); }
});

let toastTimer = null;
function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 2500);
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
