import { element } from './record-fields.js';
import { loadAppointmentManager } from './storage.js';
import {
  addDays,
  APPOINTMENT_CLOSING_MINUTE,
  APPOINTMENT_OPENING_MINUTE,
  APPOINTMENT_SLOT_MINUTES,
  dateInArizona,
  formatAppointmentTime,
  formatCalendarDate,
  formatClockMinute,
  minuteInArizona,
  startOfWeek,
  todayInArizona,
  weekDates,
} from './appointment-model.js';
import {
  createStatusBadge,
  initializeManagerShell,
  requestHref,
  setManagerStatus,
  showManagerApp,
  showManagerError,
} from './appointment-manager-shared.js';

const SLOT_HEIGHT = 52;
const state = {
  weekStart: startOfWeek(todayInArizona()),
  workspace: null,
  loadSequence: 0,
};

const refreshButton = document.getElementById('refresh-manager');
const equipmentFilter = document.getElementById('calendar-equipment');
const previousWeekButton = document.getElementById('calendar-previous-week');
const nextWeekButton = document.getElementById('calendar-next-week');
const todayButton = document.getElementById('calendar-today');
const weekLabel = document.getElementById('calendar-week-label');
const calendar = document.getElementById('week-calendar');
const pendingList = document.getElementById('calendar-pending-list');

refreshButton.addEventListener('click', () => void refreshCalendar());
equipmentFilter.addEventListener('change', renderCalendar);
previousWeekButton.addEventListener('click', () => changeWeek(-7));
nextWeekButton.addEventListener('click', () => changeWeek(7));
todayButton.addEventListener('click', () => {
  state.weekStart = startOfWeek(todayInArizona());
  void refreshCalendar();
});

void initialize();

async function initialize() {
  try {
    const session = await initializeManagerShell('calendar');
    if (!session) return;
    await refreshCalendar();
    setInterval(syncNowMarker, 60000);
  } catch (error) {
    showManagerError(error.message);
  }
}

async function refreshCalendar() {
  const sequence = ++state.loadSequence;
  refreshButton.disabled = true;
  refreshButton.setAttribute('aria-busy', 'true');
  setManagerStatus('Loading approved reservations.');
  try {
    const workspace = await loadAppointmentManager(state.weekStart, addDays(state.weekStart, 6));
    if (sequence !== state.loadSequence) return;
    state.workspace = workspace;
    renderEquipmentOptions();
    renderCalendar();
    renderPendingRequests();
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

function renderCalendar() {
  if (!state.workspace) return;
  const dates = weekDates(state.weekStart);
  weekLabel.textContent = `${formatCalendarDate(dates[0])} to ${formatCalendarDate(dates[6])}`;

  const grid = element('div', 'week-calendar-grid');
  grid.append(element('div', 'calendar-corner', 'MST'));
  for (const date of dates) {
    const header = element('div', 'calendar-day-header');
    if (date === todayInArizona()) header.dataset.today = 'true';
    header.append(
      element('span', '', formatCalendarDate(date).split(',')[0]),
      element('strong', '', date.slice(8))
    );
    grid.append(header);
  }

  const timeRail = element('div', 'calendar-time-rail');
  for (let minute = APPOINTMENT_OPENING_MINUTE; minute < APPOINTMENT_CLOSING_MINUTE; minute += APPOINTMENT_SLOT_MINUTES) {
    timeRail.append(element('span', '', formatClockMinute(minute)));
  }
  grid.append(timeRail);

  const filtered = state.workspace.schedule.filter((request) => (
    !equipmentFilter.value || request.booking_equipment_id === equipmentFilter.value
  ));
  for (const date of dates) {
    const dayColumn = element('div', 'calendar-day-column');
    dayColumn.dataset.today = date === todayInArizona() ? 'true' : 'false';
    const events = filtered.filter((request) => dateInArizona(request.starts_at) === date);
    for (const positioned of layoutEvents(events)) {
      dayColumn.append(createCalendarEvent(positioned));
    }
    grid.append(dayColumn);
  }
  calendar.replaceChildren(grid);
  syncNowMarker();
}

function layoutEvents(events) {
  const sorted = [...events].sort((left, right) => new Date(left.starts_at) - new Date(right.starts_at));
  const laneEnds = [];
  const positioned = sorted.map((request) => {
    const start = minuteInArizona(request.starts_at);
    const end = minuteInArizona(request.ends_at);
    let lane = laneEnds.findIndex((laneEnd) => laneEnd <= start);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = end;
    return { request, start, end, lane };
  });
  const laneCount = Math.max(1, laneEnds.length);
  return positioned.map((item) => ({ ...item, laneCount }));
}

function createCalendarEvent({ request, start, end, lane, laneCount }) {
  const link = element('a', 'calendar-event');
  link.href = requestHref(request.appointment_request_id);
  link.dataset.tone = request.lab_assistance === 'self_service' ? 'self' : 'assisted';
  link.style.setProperty('--event-top', `${((start - APPOINTMENT_OPENING_MINUTE) / APPOINTMENT_SLOT_MINUTES) * SLOT_HEIGHT}px`);
  link.style.setProperty('--event-height', `${Math.max(48, ((end - start) / APPOINTMENT_SLOT_MINUTES) * SLOT_HEIGHT - 4)}px`);
  link.style.setProperty('--event-lane', String(lane));
  link.style.setProperty('--event-lanes', String(laneCount));
  link.setAttribute('aria-label', `${request.equipment_name}, ${formatAppointmentTime(request.starts_at, request.ends_at)}, ${request.requester_name}`);
  link.append(
    element('strong', '', request.equipment_name),
    element('span', '', formatAppointmentTime(request.starts_at, request.ends_at)),
    element('span', '', request.requester_name)
  );
  return link;
}

function renderPendingRequests() {
  const active = state.workspace.requests
    .filter((request) => ['pending', 'in_review', 'needs_information'].includes(request.status))
    .slice(0, 10);
  if (active.length === 0) {
    pendingList.replaceChildren(element('p', 'calendar-queue-empty', 'No active requests.'));
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const request of active) {
    const link = element('a', 'calendar-queue-row');
    link.href = requestHref(request.appointment_request_id);
    link.append(
      createStatusBadge(request.status),
      element('strong', '', request.equipment_name),
      element('span', '', formatAppointmentTime(request.starts_at, request.ends_at)),
      element('span', '', request.requester_name)
    );
    fragment.append(link);
  }
  pendingList.replaceChildren(fragment);
}

function changeWeek(amount) {
  state.weekStart = addDays(state.weekStart, amount);
  void refreshCalendar();
}

function syncNowMarker() {
  const todayColumn = calendar.querySelector('.calendar-day-column[data-today="true"]');
  const marker = calendar.querySelector('.calendar-now-marker');
  const minute = minuteInArizona(new Date());
  if (
    !todayColumn
    || minute < APPOINTMENT_OPENING_MINUTE
    || minute >= APPOINTMENT_CLOSING_MINUTE
  ) {
    marker?.remove();
    return;
  }

  const line = marker ?? element('div', 'calendar-now-marker');
  if (line.parentElement !== todayColumn) todayColumn.append(line);
  line.style.top = `${((minute - APPOINTMENT_OPENING_MINUTE) / APPOINTMENT_SLOT_MINUTES) * SLOT_HEIGHT}px`;
  line.setAttribute('role', 'img');
  line.setAttribute('aria-label', `Current time, ${formatClockMinute(minute)} MST`);
  const label = line.querySelector('span') ?? line.appendChild(element('span', ''));
  label.textContent = formatClockMinute(minute);
  label.setAttribute('aria-hidden', 'true');
}
