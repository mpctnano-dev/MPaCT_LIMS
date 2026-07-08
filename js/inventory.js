import { initTheme, toggleTheme } from './theme.js';
import { ensureFieldsSeeded, getFieldsForCategory, addField, setFieldShowOnHome, reorderFields } from './fields.js';
import { getItemsForCategory, getItem, saveItem, dedupeLinks, ensureItemsSeeded } from './items.js';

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
        const ariaLabel = escapeAttribute(
          `${f.label} column. Drag, or focus and press Alt+Arrow keys, to reorder.`
        );
        return `<th draggable="true" tabindex="0" data-field-id="${escapeAttribute(f.id)}" aria-label="${ariaLabel}">${label}</th>`;
      }
    )
    .join('')}</tr>`;
  wireHeaderReorder(category, columns);

  const tbody = document.querySelector('#item-table tbody');
  tbody.innerHTML = items
    .map((item) => {
      const cells = columns.map((f) => `<td>${renderCell(f, item.values[f.key], item)}</td>`).join('');
      const rowLabel = item.values.name || item.values[columns[0]?.key] || categoryLabel(category);
      return `<tr tabindex="0" role="button" aria-label="Open ${escapeAttribute(rowLabel)}" data-item-id="${escapeAttribute(item.id)}">${cells}</tr>`;
    })
    .join('');

  tbody.querySelectorAll('tr').forEach((row) => {
    const openRow = () => openPopup(category, row.dataset.itemId, row);
    row.addEventListener('click', openRow);
    row.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      openRow();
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
const popupTitle = document.getElementById('popup-title');

let editingItemId = null;
let editingCategory = null;
let currentLinks = [];
let lastFocusedElement = null;

function openPopup(category, itemId, trigger = document.activeElement) {
  lastFocusedElement = trigger;
  editingCategory = category;
  editingItemId = itemId ?? null;
  const item = editingItemId ? getItem(category, editingItemId) : null;

  popupTitle.textContent = item ? `Edit ${item.values.name ?? ''}` : `Add ${categoryLabel(category)}`;
  renderPopupForm(category, item);
  overlay.hidden = false;
  requestAnimationFrame(() => {
    popupForm.querySelector('input, select, button')?.focus();
  });
}

function closePopup() {
  overlay.hidden = true;
  popupForm.innerHTML = '';
  editingItemId = null;
  editingCategory = null;
  if (lastFocusedElement?.isConnected) {
    lastFocusedElement.focus();
  }
  lastFocusedElement = null;
}

function categoryLabel(category) {
  return { equipment: 'Equipment', consumable: 'Consumable', accessory: 'Accessory' }[category];
}

function renderPopupForm(category, item) {
  currentLinks = item?.links ? [...item.links] : [];

  const fields = getFieldsForCategory(category);
  popupForm.innerHTML = fields.map((field) => fieldInputHtml(field, item?.values[field.key])).join('')
    + linkedItemsHtml()
    + addFieldRowHtml()
    + '<button type="submit" class="btn btn-primary">Save</button>';

  wireLinkedItemsSection(category, item?.id);
  wireAddFieldSection(category, item);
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
    return `<div class="form-field"><label for="${escapedId}">${escapedLabel}</label>
      <select id="${escapedId}" name="${escapeAttribute(field.key)}"><option value="">-</option>${options}</select></div>`;
  }
  if (field.kind === 'image') {
    const safeSrc = imageSrc(value);
    const preview = safeSrc
      ? `<img class="image-preview" src="${escapeAttribute(safeSrc)}" alt="${escapeAttribute(`${field.label} preview`)}" width="100">`
      : '';
    return `<div class="form-field"><label for="${escapedId}">${escapedLabel}</label>
      ${preview}<input id="${escapedId}" name="${escapeAttribute(field.key)}" type="file" accept="image/*" data-image-field="true"></div>`;
  }
  const inputType = { text: 'text', number: 'number', date: 'date' }[field.kind] ?? 'text';
  return `<div class="form-field"><label for="${escapedId}">${escapedLabel}</label>
    <input id="${escapedId}" name="${escapeAttribute(field.key)}" type="${inputType}" value="${escapeAttribute(value ?? '')}"></div>`;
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
      <div class="linked-items-heading">Linked Items</div>
      <div class="linked-items-list" id="linked-items-list"></div>
      <div class="form-field">
        <label for="link-picker-category">Category</label>
        <select id="link-picker-category">
          <option value="equipment">Equipment</option>
          <option value="consumable">Consumable</option>
          <option value="accessory">Accessory</option>
        </select>
      </div>
      <div class="form-field">
        <label for="link-picker-item">Item</label>
        <select id="link-picker-item"></select>
      </div>
      <button type="button" id="link-picker-add" class="btn">Link</button>
    </div>`;
}

function wireLinkedItemsSection(category, currentItemId) {
  renderLinkedChips(category, currentItemId);

  const categorySelect = document.getElementById('link-picker-category');
  const itemSelect = document.getElementById('link-picker-item');
  const addButton = document.getElementById('link-picker-add');

  function refreshItemOptions() {
    const otherCategory = categorySelect.value;
    const candidates = getItemsForCategory(otherCategory)
      .filter((candidate) => !(otherCategory === category && candidate.id === currentItemId));
    if (candidates.length === 0) {
      itemSelect.innerHTML = '<option value="">No items available</option>';
      itemSelect.disabled = true;
      addButton.disabled = true;
      return;
    }

    itemSelect.disabled = false;
    addButton.disabled = false;
    itemSelect.innerHTML = candidates
      .map((candidate) =>
        `<option value="${escapeAttribute(candidate.id)}">${escapeHtml(candidate.values.name ?? '(unnamed)')}</option>`
      )
      .join('');
  }

  categorySelect.addEventListener('change', refreshItemOptions);
  refreshItemOptions();

  document.getElementById('link-picker-add').addEventListener('click', () => {
    if (!itemSelect.value) return;
    currentLinks = dedupeLinks([...currentLinks, { id: itemSelect.value, category: categorySelect.value }]);
    renderLinkedChips(category, currentItemId);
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

  saveItem(savedCategory, { id: editingItemId, values, links: currentLinks });
  closePopup();
  renderTable(state.currentCategory);
  showToast(`${categoryLabel(savedCategory)} saved`);
});

document.getElementById('add-item-btn').addEventListener('click', () => {
  openPopup(state.currentCategory, null, document.getElementById('add-item-btn'));
});
document.getElementById('popup-back').addEventListener('click', closePopup);
document.getElementById('popup-close').addEventListener('click', closePopup);

let toastTimer = null;
function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 2500);
}
