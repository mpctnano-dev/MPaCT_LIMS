import { initTheme, toggleTheme } from './theme.js';
import { ensureFieldsSeeded, getFieldsForCategory, addField, setFieldShowOnHome, reorderFields, setFieldWidth } from './fields.js';
import { getItemsForCategory, getItem, saveItem, dedupeLinks, ensureItemsSeeded, setItemRowHeight } from './items.js';

const DEFAULT_COLUMN_WIDTH = 168;
const MIN_COLUMN_WIDTH = 64;
const MIN_ROW_HEIGHT = 36;
const LINKABLE_CATEGORIES = ['equipment', 'consumable', 'accessory'];

const themeToggle = document.getElementById('theme-toggle');
syncThemeButton(initTheme());
themeToggle.addEventListener('click', () => {
  syncThemeButton(toggleTheme());
});

const state = {
  currentCategory: 'equipment',
};

const STATUS_CLASS_BY_VALUE = new Map([
  ['Operational', 'status-badge-operational'],
  ['Stored in Crate', 'status-badge-stored'],
  ['Ordered / In Progress', 'status-badge-ordered'],
]);

ensureFieldsSeeded();
ensureItemsSeeded();

function homeColumns(category) {
  return getFieldsForCategory(category).filter((field) => field.showOnHome);
}

function renderCell(field, value, item) {
  if (value == null || value === '') return '';
  if (field.kind === 'status') {
    const className = STATUS_CLASS_BY_VALUE.get(value) ?? 'status-badge-default';
    return `<span class="status-badge ${className}">${escapeHtml(value)}</span>`;
  }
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
    src.startsWith('data:image/')
  ) {
    return src;
  }
  return '';
}

export function renderTable(category) {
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

  tbody.querySelectorAll('tr').forEach((row) => {
    const openRow = () => openForView(category, row.dataset.itemId, { trigger: row });
    row.addEventListener('click', (event) => {
      if (event.target.closest('.row-resize')) return;
      openRow();
    });
    row.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      openRow();
    });
  });
  wireRowResize(category);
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
      const onUp = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        setFieldWidth(category, fieldId, parseInt(th.style.width, 10));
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

  function applyReorder(fromId, toId) {
    if (!fromId || fromId === toId) return;
    const order = columns.map((f) => f.id);
    const fromIndex = order.indexOf(fromId);
    const toIndex = order.indexOf(toId);
    if (fromIndex === -1 || toIndex === -1) return;
    order.splice(fromIndex, 1);
    order.splice(toIndex, 0, fromId);
    reorderFields(category, order);
    renderTable(category);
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

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.setAttribute('aria-selected', 'false'));
    tab.setAttribute('aria-selected', 'true');
    renderTable(tab.dataset.category);
  });
});

renderTable(state.currentCategory);

const overlay = document.getElementById('popup-overlay');
const popupForm = document.getElementById('popup-form');
const itemView = document.getElementById('item-view');
const popupTitle = document.getElementById('popup-title');
const popupBack = document.getElementById('popup-back');

let editingItemId = null;
let editingCategory = null;
let currentLinks = [];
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

// The read-only "description page": a hero (photo, name, status, description,
// quick-stats), a Specifications list, then a separate card grid per linked
// category. Photo/name/status/description are pulled out of the field list so
// they render in the hero and aren't repeated in Specifications.
function renderItemView(category, item) {
  const fields = getFieldsForCategory(category);
  const photoField = fields.find((f) => f.kind === 'image');
  const statusField = fields.find((f) => f.kind === 'status');
  const photo = photoField ? imageSrc(item.values[photoField.key]) : '';
  const status = statusField ? item.values[statusField.key] : '';
  const description = item.values.description ?? '';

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

  const linksByCat = groupLinks(item.links);
  const linkSections = ['consumable', 'accessory', 'equipment']
    .filter((cat) => (linksByCat[cat] ?? []).length > 0)
    .map((cat) => linkSectionHtml(cat, linksByCat[cat]))
    .join('');

  itemView.innerHTML = `
    <header class="hero">
      <div class="hero-media">${heroMedia}</div>
      <div class="hero-body">
        ${eyebrow ? `<p class="eyebrow">${eyebrow}</p>` : ''}
        <h2 class="hero-title">${escapeHtml(item.values.name ?? categoryLabel(category))}</h2>
        ${statusBadge ? `<div class="hero-status">${statusBadge}</div>` : ''}
        ${description ? `<p class="hero-description">${escapeHtml(description)}</p>` : ''}
        <div class="hero-actions">
          <button type="button" class="btn btn-primary" id="view-edit-btn">Edit item</button>
        </div>
      </div>
    </header>
    ${specFields.length ? `
      <section class="view-section">
        <h3 class="view-section-title">Specifications</h3>
        <dl class="spec-list">
          ${specFields.map((f) => `<div class="spec-row"><dt>${escapeHtml(f.label)}</dt><dd>${renderCell(f, item.values[f.key], item)}</dd></div>`).join('')}
        </dl>
      </section>` : ''}
    ${linkSections || `<section class="view-section"><p class="view-empty">No consumables or accessories linked yet — open <strong>Edit item</strong> to attach some.</p></section>`}
  `;

  document.getElementById('view-edit-btn').addEventListener('click', (event) => {
    openForEdit(category, item.id, { trigger: event.currentTarget });
  });

  itemView.querySelectorAll('.link-card').forEach((card) => {
    card.addEventListener('click', () => {
      openForView(card.dataset.category, card.dataset.id, { pushCurrent: true, trigger: card });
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
  currentLinks = item?.links ? [...item.links] : [];

  const fields = getFieldsForCategory(category);
  popupForm.innerHTML = `<div id="popup-fields" class="popup-fields">`
    + fields.map((field) => fieldInputHtml(field, item?.values[field.key])).join('')
    + `</div>`
    + linkedItemsHtml()
    + addFieldRowHtml()
    + '<button type="submit" class="btn btn-primary popup-save">Save</button>';

  wirePopupReorder(category);
  wireLinkedItemsSection(category, item?.id);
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
      ${preview}<input id="${escapedId}" name="${escapeAttribute(field.key)}" type="file" accept="image/*" data-image-field="true">`);
  }
  if (field.key === 'description') {
    return fieldRowHtml(field, `<label for="${escapedId}">${escapedLabel}</label>
      <textarea id="${escapedId}" name="${escapeAttribute(field.key)}" rows="4">${escapeHtml(value ?? '')}</textarea>`);
  }
  const inputType = { text: 'text', number: 'number', date: 'date' }[field.kind] ?? 'text';
  return fieldRowHtml(field, `<label for="${escapedId}">${escapedLabel}</label>
    <input id="${escapedId}" name="${escapeAttribute(field.key)}" type="${inputType}" value="${escapeAttribute(value ?? '')}">`);
}

// Reorders live DOM nodes rather than re-rendering, so a field the user has
// typed into but not yet saved keeps its value while being moved. Persisting
// reads the resulting DOM order and hands it to reorderFields(), which also
// drives the home table's column order.
function wirePopupReorder(category) {
  const container = document.getElementById('popup-fields');
  let draggedRow = null;

  function persistOrder() {
    const order = [...container.querySelectorAll('.form-field')].map((row) => row.dataset.fieldId);
    reorderFields(category, order);
    renderTable(state.currentCategory);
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

// Resizes to a max width of 200px and re-encodes as JPEG at 0.6 quality,
// keeping a photo well under a few dozen KB so a handful of them don't blow
// past localStorage's ~5-10MB ceiling.
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const maxWidth = 200;
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = img.width * scale;
        canvas.height = img.height * scale;
        const context = canvas.getContext('2d');
        if (!context) {
          reject(new Error('Could not prepare image compression canvas'));
          return;
        }
        context.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.6));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// "+ Add field" kind is restricted to text/number/date (FR-010, status/
// image are seeded-only) and addField throws on a case-insensitive
// duplicate label within the category (FR-012a); both surface here as an
// inline message rather than an uncaught error.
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

  document.getElementById('add-field-confirm').addEventListener('click', () => {
    const label = document.getElementById('new-field-label').value.trim();
    const kind = document.getElementById('new-field-kind').value;
    const showOnHome = document.getElementById('new-field-show-on-home').checked;
    const errorEl = document.getElementById('add-field-error');
    if (!label) {
      errorEl.textContent = 'Enter a field label';
      errorEl.hidden = false;
      return;
    }

    let field;
    try {
      field = addField(category, { label, kind });
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.hidden = false;
      return;
    }
    if (showOnHome) {
      setFieldShowOnHome(category, field.id, true);
      renderTable(category);
    }
    // Re-render the form the user is currently looking at so the new field
    // shows up immediately without them having to close and reopen it.
    renderPopupForm(category, editingItemId ? getItem(category, editingItemId) : item);
  });
}

function linkedItemsHtml() {
  return `
    <div class="linked-items">
      <div class="linked-items-heading">Linked items</div>
      <div class="linked-items-list" id="linked-items-list"></div>
      <div class="link-search">
        <label for="link-search-input">Link equipment, consumables &amp; accessories</label>
        <input id="link-search-input" type="text" role="combobox" aria-expanded="false"
          aria-controls="link-search-results" aria-autocomplete="list" autocomplete="off"
          placeholder="Type to search every item…">
        <ul id="link-search-results" class="link-search-results" role="listbox" hidden></ul>
      </div>
    </div>`;
}

// One search box over all three categories replaces the old category-then-item
// dropdown pair: type a name, pick from the results, done. Items already linked
// or the item being edited are filtered out so you can't link twice or to self.
function wireLinkedItemsSection(category, currentItemId) {
  renderLinkedChips(category, currentItemId);

  const input = document.getElementById('link-search-input');
  const results = document.getElementById('link-search-results');
  let activeIndex = -1;

  function candidates(query) {
    const q = query.trim().toLowerCase();
    const linked = new Set(currentLinks.map((l) => `${l.category}:${l.id}`));
    return LINKABLE_CATEGORIES.flatMap((cat) =>
      getItemsForCategory(cat)
        .filter((item) => !(cat === category && item.id === currentItemId))
        .filter((item) => !linked.has(`${cat}:${item.id}`))
        .filter((item) => (item.values.name ?? '').toLowerCase().includes(q))
        .map((item) => ({ id: item.id, category: cat, name: item.values.name ?? '(unnamed)' }))
    ).slice(0, 8);
  }

  function renderResults() {
    const list = candidates(input.value);
    activeIndex = -1;
    if (list.length === 0) {
      results.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      return;
    }
    results.innerHTML = list
      .map((c, index) =>
        `<li role="option" id="link-option-${index}" data-id="${escapeAttribute(c.id)}" data-category="${escapeAttribute(c.category)}">
          <span>${escapeHtml(c.name)}</span>
          <span class="link-badge">${escapeHtml(categoryLabel(c.category))}</span>
        </li>`
      )
      .join('');
    results.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    results.querySelectorAll('li').forEach((li) => {
      li.addEventListener('mousedown', (event) => {
        event.preventDefault();
        addLink(li.dataset.category, li.dataset.id);
      });
    });
  }

  function addLink(linkCategory, id) {
    currentLinks = dedupeLinks([...currentLinks, { id, category: linkCategory }]);
    renderLinkedChips(category, currentItemId);
    input.value = '';
    renderResults();
    input.focus();
  }

  function setActive(next) {
    const options = [...results.querySelectorAll('li')];
    if (options.length === 0) return;
    activeIndex = (next + options.length) % options.length;
    options.forEach((li, index) => li.classList.toggle('active', index === activeIndex));
    input.setAttribute('aria-activedescendant', options[activeIndex].id);
  }

  input.addEventListener('input', renderResults);
  input.addEventListener('focus', renderResults);
  input.addEventListener('blur', () => { results.hidden = true; input.setAttribute('aria-expanded', 'false'); });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive(activeIndex + 1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(activeIndex - 1); }
    else if (event.key === 'Enter') {
      const active = results.querySelector('li.active');
      if (active) { event.preventDefault(); addLink(active.dataset.category, active.dataset.id); }
    } else if (event.key === 'Escape') {
      results.hidden = true;
      input.setAttribute('aria-expanded', 'false');
    }
  });
}

function renderLinkedChips(category, currentItemId) {
  const list = document.getElementById('linked-items-list');
  list.innerHTML = currentLinks
    .map((link) => {
      const linkedItem = getItem(link.category, link.id);
      const name = linkedItem?.values.name ?? '(unnamed)';
      return `<span class="chip">${escapeHtml(name)} (${escapeHtml(categoryLabel(link.category))})
        <button type="button" data-remove-link="${escapeAttribute(`${link.category}:${link.id}`)}" aria-label="${escapeAttribute(`Remove link to ${name}`)}">✕</button></span>`;
    })
    .join('');

  list.querySelectorAll('[data-remove-link]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [rmCategory, rmId] = btn.dataset.removeLink.split(':');
      currentLinks = currentLinks.filter((l) => !(l.category === rmCategory && l.id === rmId));
      renderLinkedChips(category, currentItemId);
    });
  });
}

popupForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const formData = new FormData(popupForm);
  const savedCategory = editingCategory;
  const existingItem = editingItemId ? getItem(editingCategory, editingItemId) : null;
  const values = existingItem ? { ...existingItem.values } : {};

  for (const [key, value] of formData.entries()) {
    if (value instanceof File) {
      if (value.size > 0) {
        values[key] = await compressImage(value);
      }
      // An empty File (no file chosen) means "leave the existing photo alone".
      // values[key] simply isn't touched in that case.
      continue;
    }
    values[key] = value;
  }

  const saved = saveItem(savedCategory, { id: editingItemId, values, links: currentLinks });
  renderTable(state.currentCategory);
  showToast(`${categoryLabel(savedCategory)} saved`);
  openForView(savedCategory, saved.id);
});

document.getElementById('add-item-btn').addEventListener('click', (event) => {
  openForEdit(state.currentCategory, null, { trigger: event.currentTarget });
});
document.getElementById('popup-back').addEventListener('click', goBack);
document.getElementById('popup-close').addEventListener('click', closePopup);

let toastTimer = null;
function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 2500);
}
