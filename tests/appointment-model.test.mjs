import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDays,
  appointmentRange,
  bookedSlots,
  dateInArizona,
  rangeFromTimes,
  reviewActionState,
  slotsForDate,
  startOfWeek,
  statusLabel,
  updateSlotSelection,
  weekDates,
} from '../js/appointment-model.js';

test('booking day contains eighteen half-hour Arizona slots', () => {
  const slots = slotsForDate('2026-08-18');
  assert.equal(slots.length, 18);
  assert.deepEqual(slots[0], {
    minute: 480,
    label: '8:00 AM to 8:30 AM',
    startsAt: '2026-08-18T08:00:00-07:00',
    endsAt: '2026-08-18T08:30:00-07:00',
  });
  assert.equal(slots.at(-1).endsAt, '2026-08-18T17:00:00-07:00');
});

test('multiple consecutive slots become one appointment range', () => {
  assert.deepEqual(appointmentRange('2026-08-18', [480, 510, 540]), {
    startsAt: '2026-08-18T08:00:00-07:00',
    endsAt: '2026-08-18T09:30:00-07:00',
  });
  assert.throws(
    () => appointmentRange('2026-08-18', [480, 540]),
    /consecutive time slots/
  );
});

test('slot selection extends and trims a contiguous range', () => {
  assert.deepEqual(updateSlotSelection([], 540).minutes, [540]);
  assert.deepEqual(updateSlotSelection([540], 600).minutes, [540, 570, 600]);
  assert.deepEqual(updateSlotSelection([540, 570, 600], 540).minutes, [570, 600]);
  assert.deepEqual(updateSlotSelection([540, 570, 600], 570).minutes, [570]);
});

test('approved slots stop a selection from crossing them', () => {
  const result = updateSlotSelection([480], 570, new Set([540]));
  assert.equal(result.blocked, true);
  assert.deepEqual(result.minutes, [480]);
});

test('approved appointment ranges map to occupied half-hour slots', () => {
  const occupied = bookedSlots([{
    starts_at: '2026-08-18T15:00:00Z',
    ends_at: '2026-08-18T16:30:00Z',
  }]);
  assert.deepEqual([...occupied], [480, 510, 540]);
});

test('review time ranges enforce half-hour business boundaries', () => {
  assert.deepEqual(rangeFromTimes('2026-08-18', 510, 600), {
    startsAt: '2026-08-18T08:30:00-07:00',
    endsAt: '2026-08-18T10:00:00-07:00',
  });
  assert.throws(() => rangeFromTimes('2026-08-18', 495, 600), /valid appointment time/);
  assert.throws(() => rangeFromTimes('2026-08-18', 990, 1050), /valid appointment time/);
});

test('date and week helpers avoid local timezone drift', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(dateInArizona('2026-08-19T01:00:00Z'), '2026-08-18');
  assert.equal(startOfWeek('2026-08-20'), '2026-08-17');
  assert.deepEqual(weekDates('2026-08-20'), [
    '2026-08-17',
    '2026-08-18',
    '2026-08-19',
    '2026-08-20',
    '2026-08-21',
    '2026-08-22',
    '2026-08-23',
  ]);
  assert.throws(() => slotsForDate('2026-02-30'), /valid date/);
});

test('review controls follow one clear workflow state at a time', () => {
  assert.deepEqual(reviewActionState('pending'), {
    canStartReview: true,
    canResumeReview: false,
    canSave: false,
    canApprove: false,
    canContactRequester: false,
    canDecline: true,
    canCancel: false,
    fieldsDisabled: false,
  });
  assert.deepEqual(reviewActionState('in_review'), {
    canStartReview: false,
    canResumeReview: false,
    canSave: true,
    canApprove: true,
    canContactRequester: true,
    canDecline: true,
    canCancel: false,
    fieldsDisabled: false,
  });
  assert.deepEqual(reviewActionState('needs_information'), {
    canStartReview: false,
    canResumeReview: true,
    canSave: true,
    canApprove: false,
    canContactRequester: true,
    canDecline: true,
    canCancel: false,
    fieldsDisabled: false,
  });
  assert.equal(reviewActionState('approved').canCancel, true);
  assert.equal(reviewActionState('rejected').fieldsDisabled, true);
  assert.equal(reviewActionState('cancelled').fieldsDisabled, true);
  assert.equal(statusLabel('needs_information'), 'Awaiting requester response');
  assert.equal(statusLabel('rejected'), 'Declined');
});
