export const APPOINTMENT_TIME_ZONE = 'America/Phoenix';
export const APPOINTMENT_OPENING_MINUTE = 8 * 60;
export const APPOINTMENT_CLOSING_MINUTE = 17 * 60;
export const APPOINTMENT_SLOT_MINUTES = 30;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const arizonaDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: APPOINTMENT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const arizonaTimeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: APPOINTMENT_TIME_ZONE,
  hour: 'numeric',
  minute: '2-digit',
});
const arizonaDateTimeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: APPOINTMENT_TIME_ZONE,
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const calendarDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});
const calendarDayFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'short',
});

export function todayInArizona(now = new Date()) {
  return datePartsInArizona(now);
}

export function dateInArizona(value) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) throw new Error('The appointment date is invalid.');
  return datePartsInArizona(date);
}

export function addDays(date, amount) {
  assertDate(date);
  if (!Number.isInteger(amount)) throw new Error('The day offset must be an integer.');
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

export function startOfWeek(date) {
  assertDate(date);
  const value = new Date(`${date}T12:00:00Z`);
  return addDays(date, -((value.getUTCDay() + 6) % 7));
}

export function weekDates(date) {
  const monday = startOfWeek(date);
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
}

export function slotsForDate(date) {
  assertDate(date);
  const count = (APPOINTMENT_CLOSING_MINUTE - APPOINTMENT_OPENING_MINUTE)
    / APPOINTMENT_SLOT_MINUTES;
  return Array.from({ length: count }, (_, index) => {
    const minute = APPOINTMENT_OPENING_MINUTE + (index * APPOINTMENT_SLOT_MINUTES);
    return {
      minute,
      label: `${formatClockMinute(minute)} to ${formatClockMinute(minute + APPOINTMENT_SLOT_MINUTES)}`,
      startsAt: arizonaIso(date, minute),
      endsAt: arizonaIso(date, minute + APPOINTMENT_SLOT_MINUTES),
    };
  });
}

export function bookedSlots(appointments) {
  const minutes = new Set();
  for (const appointment of appointments ?? []) {
    const start = minuteInArizonaOrNull(appointment?.starts_at);
    const end = minuteInArizonaOrNull(appointment?.ends_at);
    if (start === null || end === null) continue;
    for (let minute = start; minute < end; minute += APPOINTMENT_SLOT_MINUTES) {
      minutes.add(minute);
    }
  }
  return minutes;
}

export function updateSlotSelection(selectedMinutes, clickedMinute, unavailableMinutes = new Set()) {
  const current = normalizeSlots(selectedMinutes);
  if (!validSlotMinute(clickedMinute) || unavailableMinutes.has(clickedMinute)) {
    return { minutes: current, blocked: true };
  }
  if (current.length === 0) return { minutes: [clickedMinute], blocked: false };

  const index = current.indexOf(clickedMinute);
  if (index !== -1) {
    if (current.length === 1) return { minutes: [], blocked: false };
    if (index === 0) return { minutes: current.slice(1), blocked: false };
    if (index === current.length - 1) return { minutes: current.slice(0, -1), blocked: false };
    return { minutes: [clickedMinute], blocked: false };
  }

  const start = Math.min(current[0], clickedMinute);
  const end = Math.max(current[current.length - 1], clickedMinute);
  const range = Array.from(
    { length: ((end - start) / APPOINTMENT_SLOT_MINUTES) + 1 },
    (_, offset) => start + (offset * APPOINTMENT_SLOT_MINUTES)
  );
  if (range.some((minute) => unavailableMinutes.has(minute))) {
    return { minutes: current, blocked: true };
  }
  return { minutes: range, blocked: false };
}

export function appointmentRange(date, selectedMinutes) {
  assertDate(date);
  const minutes = normalizeSlots(selectedMinutes);
  if (minutes.length === 0 || !slotsAreContiguous(minutes)) {
    throw new Error('Choose one or more consecutive time slots.');
  }
  return {
    startsAt: arizonaIso(date, minutes[0]),
    endsAt: arizonaIso(date, minutes[minutes.length - 1] + APPOINTMENT_SLOT_MINUTES),
  };
}

export function rangeFromTimes(date, startMinute, endMinute) {
  assertDate(date);
  if (!validSlotMinute(startMinute)
      || endMinute <= startMinute
      || endMinute > APPOINTMENT_CLOSING_MINUTE
      || endMinute % APPOINTMENT_SLOT_MINUTES !== 0) {
    throw new Error('Choose a valid appointment time.');
  }
  return {
    startsAt: arizonaIso(date, startMinute),
    endsAt: arizonaIso(date, endMinute),
  };
}

export function formatAppointmentRange(startsAt, endsAt) {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (Number.isNaN(start.valueOf()) || Number.isNaN(end.valueOf())) return 'Time unavailable';
  return `${arizonaDateTimeFormatter.format(start)} to ${arizonaTimeFormatter.format(end)} MST`;
}

export function formatAppointmentTime(startsAt, endsAt) {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (Number.isNaN(start.valueOf()) || Number.isNaN(end.valueOf())) return 'Time unavailable';
  return `${arizonaTimeFormatter.format(start)} to ${arizonaTimeFormatter.format(end)}`;
}

export function formatCalendarDate(date) {
  assertDate(date);
  return calendarDateFormatter.format(new Date(`${date}T12:00:00Z`));
}

export function formatCalendarDay(date) {
  assertDate(date);
  return calendarDayFormatter.format(new Date(`${date}T12:00:00Z`));
}

export function formatClockMinute(totalMinutes) {
  if (!Number.isInteger(totalMinutes) || totalMinutes < 0 || totalMinutes > 24 * 60) {
    return 'Time unavailable';
  }
  const normalized = totalMinutes % (24 * 60);
  const hour = Math.floor(normalized / 60);
  const minute = normalized % 60;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour % 12 || 12;
  return `${displayHour}:${String(minute).padStart(2, '0')} ${suffix}`;
}

export function slotMinutesFromRange(startsAt, endsAt) {
  const start = minuteInArizonaOrNull(startsAt);
  const end = minuteInArizonaOrNull(endsAt);
  if (start === null || end === null || start >= end) return [];
  return Array.from(
    { length: (end - start) / APPOINTMENT_SLOT_MINUTES },
    (_, offset) => start + (offset * APPOINTMENT_SLOT_MINUTES)
  );
}

export function minuteInArizona(value) {
  const minute = minuteInArizonaOrNull(value);
  if (minute === null) throw new Error('The appointment time is invalid.');
  return minute;
}

export function durationLabel(startsAt, endsAt) {
  const durationMinutes = Math.round((new Date(endsAt).valueOf() - new Date(startsAt).valueOf()) / 60000);
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) return 'Duration unavailable';
  if (durationMinutes < 60) return `${durationMinutes} minutes`;
  const hours = Math.floor(durationMinutes / 60);
  const minutes = durationMinutes % 60;
  return minutes ? `${hours} hr ${minutes} min` : `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
}

export function statusLabel(status) {
  const labels = {
    approved: 'Approved',
    cancelled: 'Cancelled',
    in_review: 'In review',
    needs_information: 'Awaiting requester response',
    pending: 'New request',
    rejected: 'Declined',
  };
  return labels[status] ?? 'Unknown';
}

export function reviewActionState(status) {
  return {
    canStartReview: status === 'pending',
    canResumeReview: status === 'needs_information',
    canSave: ['in_review', 'needs_information', 'approved'].includes(status),
    canApprove: status === 'in_review',
    canContactRequester: ['in_review', 'needs_information'].includes(status),
    canDecline: ['pending', 'in_review', 'needs_information'].includes(status),
    canCancel: status === 'approved',
    fieldsDisabled: ['rejected', 'cancelled'].includes(status),
  };
}

export function gateStatusLabel(status) {
  const labels = {
    action_required: 'Action required',
    cleared: 'Cleared',
    not_applicable: 'Not required',
    not_required: 'Not required',
    quote_required: 'Quote required',
    required: 'Required',
    scheduled: 'Scheduled',
    unreviewed: 'Not reviewed',
    verified: 'Verified',
  };
  return labels[status] ?? 'Unknown';
}

export function userTypeLabel(userType) {
  const labels = {
    external_academic: 'External academic',
    industry: 'Industry / commercial',
    nau_faculty_staff: 'NAU faculty / staff',
    nau_student: 'NAU student',
    unknown: 'Not specified',
  };
  return labels[userType] ?? 'Not specified';
}

export function requestTypeLabel(requestType) {
  return requestType === 'course' ? 'Course request' : 'Instrument request';
}

export function trainingNeedLabel(value) {
  const labels = {
    experienced: 'Prior experience',
    first_time: 'First-time user',
    refresher: 'Refresher requested',
  };
  return labels[value] ?? 'Not specified';
}

export function assistanceLabel(value) {
  const labels = {
    full_service: 'Full service',
    self_service: 'Self-service',
    staff_assisted: 'Staff-assisted',
  };
  return labels[value] ?? 'Not specified';
}

function datePartsInArizona(date) {
  const parts = Object.fromEntries(
    arizonaDateFormatter.formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function normalizeSlots(minutes) {
  return [...new Set(minutes ?? [])]
    .filter(validSlotMinute)
    .sort((left, right) => left - right);
}

function slotsAreContiguous(minutes) {
  return minutes.every(
    (minute, index) => index === 0 || minute === minutes[index - 1] + APPOINTMENT_SLOT_MINUTES
  );
}

function validSlotMinute(minute) {
  return Number.isInteger(minute)
    && minute >= APPOINTMENT_OPENING_MINUTE
    && minute < APPOINTMENT_CLOSING_MINUTE
    && minute % APPOINTMENT_SLOT_MINUTES === 0;
}

function arizonaIso(date, totalMinutes) {
  const dayOffset = Math.floor(totalMinutes / (24 * 60));
  const normalized = totalMinutes % (24 * 60);
  const targetDate = dayOffset ? addDays(date, dayOffset) : date;
  const hour = Math.floor(normalized / 60);
  const minute = normalized % 60;
  return `${targetDate}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00-07:00`;
}

function minuteInArizonaOrNull(value) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return null;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: APPOINTMENT_TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value])
  );
  return (Number(parts.hour) * 60) + Number(parts.minute);
}

function assertDate(date) {
  if (!DATE_PATTERN.test(date)) throw new Error('Choose a valid date.');
  const [year, month, day] = date.split('-').map(Number);
  const value = new Date(Date.UTC(year, month - 1, day, 12));
  if (
    value.getUTCFullYear() !== year
    || value.getUTCMonth() !== month - 1
    || value.getUTCDate() !== day
  ) {
    throw new Error('Choose a valid date.');
  }
}
