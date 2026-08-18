import { element } from './record-fields.js';
import { loadAppointmentManager } from './storage.js';
import {
  addDays,
  formatAppointmentRange,
  requestTypeLabel,
  todayInArizona,
  userTypeLabel,
} from './appointment-model.js';
import {
  createReadinessBadge,
  createStatusBadge,
  initializeManagerShell,
  requestHref,
  setManagerStatus,
  showManagerApp,
  showManagerError,
} from './appointment-manager-shared.js';

const ACTIVE_STATUSES = new Set(['pending', 'in_review', 'needs_information']);
const state = {
  workspace: null,
  loadSequence: 0,
};

const refreshButton = document.getElementById('refresh-manager');
const requestSearch = document.getElementById('request-search');
const statusFilter = document.getElementById('request-status-filter');
const equipmentFilter = document.getElementById('request-equipment-filter');
const priorityFilter = document.getElementById('request-priority-filter');
const resultCount = document.getElementById('request-result-count');
const tableBody = document.getElementById('request-table-body');
const emptyState = document.getElementById('request-empty');

refreshButton.addEventListener('click', () => void refreshManager());
for (const control of [requestSearch, statusFilter, equipmentFilter, priorityFilter]) {
  control.addEventListener(control === requestSearch ? 'input' : 'change', renderRequests);
}

void initialize();

async function initialize() {
  try {
    const session = await initializeManagerShell('requests');
    if (!session) return;
    await refreshManager();
  } catch (error) {
    showManagerError(error.message);
  }
}

async function refreshManager() {
  const sequence = ++state.loadSequence;
  refreshButton.disabled = true;
  refreshButton.setAttribute('aria-busy', 'true');
  setManagerStatus('Loading reservation requests.');
  try {
    const start = todayInArizona();
    const workspace = await loadAppointmentManager(start, addDays(start, 30));
    if (sequence !== state.loadSequence) return;
    state.workspace = workspace;
    renderSummary();
    renderEquipmentOptions();
    renderRequests();
    showManagerApp();
    setManagerStatus('');
  } catch (error) {
    if (sequence !== state.loadSequence) return;
    if (state.workspace) setManagerStatus(error.message, 'error');
    else showManagerError(error.message);
  } finally {
    if (sequence === state.loadSequence) {
      refreshButton.disabled = false;
      refreshButton.removeAttribute('aria-busy');
    }
  }
}

function renderSummary() {
  const summary = state.workspace.summary;
  document.getElementById('summary-new').textContent = String(summary.new ?? 0);
  document.getElementById('summary-review').textContent = String(summary.in_review ?? 0);
  document.getElementById('summary-information').textContent = String(summary.needs_information ?? 0);
  document.getElementById('summary-readiness').textContent = String(summary.readiness_attention ?? 0);
  document.getElementById('summary-approved').textContent = String(summary.approved_in_window ?? 0);
}

function renderEquipmentOptions() {
  const current = equipmentFilter.value;
  const fragment = document.createDocumentFragment();
  fragment.append(new Option('All equipment', ''));
  for (const equipment of state.workspace.equipment) {
    fragment.append(new Option(equipment.name, equipment.booking_equipment_id));
  }
  equipmentFilter.replaceChildren(fragment);
  equipmentFilter.value = current;
}

function renderRequests() {
  if (!state.workspace) return;
  const requests = filteredRequests();
  resultCount.textContent = `${requests.length} ${requests.length === 1 ? 'request' : 'requests'}`;
  emptyState.hidden = requests.length !== 0;
  document.querySelector('.manager-table-scroll').hidden = requests.length === 0;

  const fragment = document.createDocumentFragment();
  for (const request of requests) fragment.append(createRequestRow(request));
  tableBody.replaceChildren(fragment);
}

function filteredRequests() {
  const query = requestSearch.value.trim().toLocaleLowerCase();
  const status = statusFilter.value;
  return state.workspace.requests.filter((request) => {
    if (status === 'active' && !ACTIVE_STATUSES.has(request.status)) return false;
    if (status !== 'active' && status !== 'all' && request.status !== status) return false;
    if (equipmentFilter.value && request.booking_equipment_id !== equipmentFilter.value) return false;
    if (priorityFilter.value && request.priority !== priorityFilter.value) return false;
    if (!query) return true;
    return [
      request.requester_name,
      request.requester_email,
      request.organization,
      request.equipment_name,
      request.source_equipment_id,
      request.source_reference,
      request.purpose,
    ].some((value) => String(value ?? '').toLocaleLowerCase().includes(query));
  });
}

function createRequestRow(request) {
  const row = element('tr');
  row.dataset.priority = request.priority;

  const statusCell = element('td');
  statusCell.append(createStatusBadge(request.status));
  if (request.priority !== 'normal') {
    const priority = element('span', 'priority-badge', request.priority);
    priority.dataset.priority = request.priority;
    statusCell.append(priority);
  }

  const scheduleCell = element('td');
  scheduleCell.append(
    element('strong', 'table-primary', formatAppointmentRange(request.starts_at, request.ends_at)),
    element('span', 'table-secondary', request.alternative_date ? `Alternate: ${request.alternative_date}` : 'No alternate date')
  );

  const equipmentCell = element('td');
  equipmentCell.append(
    element('strong', 'table-primary', request.equipment_name),
    element('span', 'table-secondary', `${request.source_equipment_id} · ${requestTypeLabel(request.request_type)}`)
  );

  const requesterCell = element('td');
  requesterCell.append(
    element('strong', 'table-primary', request.requester_name),
    element('span', 'table-secondary', request.organization || userTypeLabel(request.user_type))
  );

  const readinessCell = element('td');
  const readiness = element('div', 'readiness-stack');
  readiness.append(
    createReadinessBadge('Safety', request.safety_status),
    createReadinessBadge('Training', request.training_status),
    createReadinessBadge('Billing', request.billing_status)
  );
  readinessCell.append(readiness);

  const ownerCell = element('td');
  ownerCell.append(
    element('strong', 'table-primary', request.assigned_to_name || 'Unassigned'),
    element('span', 'table-secondary', `Submitted ${formatSubmittedDate(request.created_at)}`)
  );

  const actionCell = element('td', 'table-action-cell');
  const link = element('a', 'table-open-link', 'Open');
  link.href = requestHref(request.appointment_request_id);
  link.setAttribute('aria-label', `Open ${request.equipment_name} request from ${request.requester_name}`);
  actionCell.append(link);

  row.append(statusCell, scheduleCell, equipmentCell, requesterCell, readinessCell, ownerCell, actionCell);
  return row;
}

function formatSubmittedDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return 'date unavailable';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'America/Phoenix',
  }).format(date);
}
