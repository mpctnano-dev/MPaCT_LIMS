// Field rendering primitives shared by the record view and the service history
// embedded in it. Both draw the same field rows, so the markup and the value
// formatting live in one place rather than being restated per caller.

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

export function element(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function slug(value) {
  return String(value).toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

export function hasValue(value) {
  return value !== null && value !== undefined && value !== '';
}

export function displayText(value, fallback = 'Unnamed record') {
  return hasValue(value) ? String(value) : fallback;
}

export function inferredType(value) {
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  if (value != null && typeof value === 'object') return 'json';
  return 'text';
}

export function humanize(value) {
  return String(value)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/^./, (letter) => letter.toUpperCase());
}

export function formatDowntime(minutes) {
  const total = Number(minutes);
  if (!Number.isInteger(total) || total < 0) return String(minutes);
  const parts = [];
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const remainder = total % 60;
  if (days) parts.push(pluralize(days, 'day'));
  if (hours) parts.push(pluralize(hours, 'hour'));
  if (remainder || !parts.length) parts.push(pluralize(remainder, 'minute'));
  return parts.join(' ');
}

export function renderFieldValue(container, value, type) {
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

  if (type === 'duration') {
    container.textContent = formatDowntime(value);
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

export function createFieldRow(field, value) {
  const row = element('div', 'field-row');
  row.dataset.fieldPath = field.path;
  row.append(element('dt', 'field-label', field.label));
  const detail = element('dd', `field-value field-${field.type}`);
  renderFieldValue(detail, value, field.type);
  row.append(detail);
  return row;
}

export function createStatusBadge(status) {
  const badge = element('span', 'status-badge', String(status));
  badge.dataset.tone = statusTone(status);
  return badge;
}

function statusTone(status) {
  const normalized = String(status).toLocaleLowerCase();
  if (
    normalized.includes('operational')
    || normalized.includes('available')
    || normalized === 'active'
    || normalized === 'approved'
  ) return 'positive';
  if (normalized.includes('in use')) return 'active';
  if (
    normalized.includes('ordered')
    || normalized.includes('procurement')
    || normalized === 'under review'
  ) return 'pending';
  if (
    normalized.includes('low')
    || normalized.includes('out')
    || normalized.includes('stored')
    || normalized === 'denied'
  ) return 'attention';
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

function pluralize(count, noun) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
