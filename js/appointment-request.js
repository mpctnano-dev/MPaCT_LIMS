import { element, humanize } from './record-fields.js';
import {
  loadAppointmentManager,
  loadEquipmentAppointmentRequest,
  manageEquipmentAppointment,
} from './storage.js';
import {
  addDays,
  APPOINTMENT_CLOSING_MINUTE,
  APPOINTMENT_OPENING_MINUTE,
  APPOINTMENT_SLOT_MINUTES,
  assistanceLabel,
  dateInArizona,
  durationLabel,
  formatAppointmentRange,
  formatClockMinute,
  minuteInArizona,
  rangeFromTimes,
  requestTypeLabel,
  reviewActionState,
  statusLabel,
  todayInArizona,
  trainingNeedLabel,
  userTypeLabel,
} from './appointment-model.js';
import {
  initializeManagerShell,
  showManagerApp,
  showManagerError,
} from './appointment-manager-shared.js';

const state = {
  detail: null,
  managers: [],
  managersLoaded: false,
  pendingAction: null,
  pendingChanges: null,
  busy: false,
  formDirty: false,
  contactWhileWaiting: false,
};

const requestId = new URLSearchParams(window.location.search).get('id');
const reviewForm = document.getElementById('request-review-form');
const assignee = document.getElementById('review-assignee');
const priority = document.getElementById('review-priority');
const safetyStatus = document.getElementById('review-safety');
const trainingStatus = document.getElementById('review-training');
const billingStatus = document.getElementById('review-billing');
const reviewDate = document.getElementById('review-date');
const reviewStart = document.getElementById('review-start');
const reviewEnd = document.getElementById('review-end');
const reviewNotes = document.getElementById('review-notes');
const reviewStatus = document.getElementById('review-status');
const reviewStateValue = document.getElementById('review-state-value');
const reviewStateGuidance = document.getElementById('review-state-guidance');
const reviewActionBar = document.getElementById('review-action-bar');
const reviewMoreActions = document.getElementById('review-more-actions');
const reviewMoreActionsSummary = reviewMoreActions.querySelector('summary');
const saveReviewButton = document.getElementById('save-review');
const primaryActionButton = document.getElementById('review-primary-action');
const contactRequesterButton = document.getElementById('contact-requester');
const rejectButton = document.getElementById('reject-request');
const cancelButton = document.getElementById('cancel-appointment');
const decisionDialog = document.getElementById('decision-dialog');
const decisionTitle = document.getElementById('decision-title');
const decisionMessage = document.getElementById('decision-message');
const decisionConfirm = document.getElementById('decision-confirm');
const contactDialog = document.getElementById('contact-requester-dialog');
const contactForm = document.getElementById('contact-requester-form');
const contactTitle = document.getElementById('contact-requester-title');
const contactRecipient = document.getElementById('contact-requester-recipient');
const contactMessage = document.getElementById('contact-requester-message');
const contactStatus = document.getElementById('contact-requester-status');
const contactComposeActions = document.getElementById('contact-compose-actions');
const openRequesterEmail = document.getElementById('open-requester-email');
const contactFollowUp = document.getElementById('contact-follow-up');
const contactFollowUpMessage = document.getElementById('contact-follow-up-message');
const confirmRequesterContact = document.getElementById('confirm-requester-contact');

reviewDate.min = todayInArizona();
fillStartTimes();
reviewStart.addEventListener('change', syncEndTimes);
reviewForm.addEventListener('input', markReviewDirty);
reviewForm.addEventListener('change', markReviewDirty);
reviewForm.addEventListener('submit', (event) => {
  event.preventDefault();
  void saveReview();
});
primaryActionButton.addEventListener('click', handlePrimaryAction);
contactRequesterButton.addEventListener('click', openContactRequester);
rejectButton.addEventListener('click', () => openDecision('reject'));
cancelButton.addEventListener('click', () => openDecision('cancel'));
reviewMoreActionsSummary.addEventListener('click', (event) => {
  if (state.busy) event.preventDefault();
});
reviewMoreActionsSummary.addEventListener('keydown', (event) => {
  if (!['Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  if (!state.busy) reviewMoreActions.open = !reviewMoreActions.open;
});
document.addEventListener('click', (event) => {
  if (reviewMoreActions.open && !reviewMoreActions.contains(event.target)) reviewMoreActions.open = false;
});
contactForm.addEventListener('submit', (event) => event.preventDefault());
document.getElementById('contact-requester-cancel').addEventListener('click', () => contactDialog.close());
document.getElementById('close-contact-requester').addEventListener('click', () => contactDialog.close());
openRequesterEmail.addEventListener('click', prepareRequesterEmail);
confirmRequesterContact.addEventListener('click', confirmRequesterEmailSent);
decisionDialog.addEventListener('close', () => {
  if (decisionDialog.returnValue === 'confirm' && state.pendingAction) {
    const action = state.pendingAction;
    const changes = state.pendingChanges;
    state.pendingAction = null;
    state.pendingChanges = null;
    void performAction(action, changes);
  } else {
    state.pendingAction = null;
    state.pendingChanges = null;
  }
});

void initialize();

async function initialize() {
  try {
    if (!requestId || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(requestId)) {
      throw new Error('The reservation request link is invalid.');
    }
    const session = await initializeManagerShell('');
    if (!session) return;
    await loadRequest();
  } catch (error) {
    showManagerError(error.message);
  }
}

async function loadRequest({ loadManagers = !state.managersLoaded } = {}) {
  if (loadManagers) {
    const today = todayInArizona();
    const [detail, workspace] = await Promise.all([
      loadEquipmentAppointmentRequest(requestId),
      loadAppointmentManager(today, addDays(today, 30)),
    ]);
    state.detail = detail;
    state.managers = workspace.managers;
    state.managersLoaded = true;
  } else {
    state.detail = await loadEquipmentAppointmentRequest(requestId);
  }
  renderRequest();
  showManagerApp();
}

function renderRequest() {
  const request = state.detail.request;
  const statusBadge = document.getElementById('request-status-badge');
  statusBadge.textContent = statusLabel(request.status);
  statusBadge.dataset.status = request.status;
  const priorityBadge = document.getElementById('request-priority-badge');
  priorityBadge.textContent = request.priority;
  priorityBadge.dataset.priority = request.priority;
  document.getElementById('request-reference').textContent = request.source_reference || 'No source reference';
  document.getElementById('request-equipment-name').textContent = request.equipment_name;
  document.getElementById('request-schedule-summary').textContent = formatAppointmentRange(request.starts_at, request.ends_at);
  document.title = `NAU | ${request.equipment_name} Reservation`;

  renderConflictWarning();
  renderOverview(request);
  renderRequester(request);
  renderTechnical(request);
  renderCourse(request);
  renderBilling(request);
  renderTimeline();
  renderReviewForm(request);
}

function renderOverview(request) {
  document.getElementById('request-overview').replaceChildren(
    detailRow('Request type', requestTypeLabel(request.request_type)),
    detailRow('Source', sourceLabel(request.request_source)),
    detailRow('Preferred reservation', formatAppointmentRange(request.starts_at, request.ends_at)),
    detailRow('Requested duration', request.requested_duration || durationLabel(request.starts_at, request.ends_at)),
    detailRow('Alternative date', formatDateOnly(request.alternative_date)),
    detailRow('Assistance', assistanceLabel(request.lab_assistance)),
    detailRow('Training request', trainingNeedLabel(request.training_needed)),
    detailRow('Purpose of use', request.purpose, true),
    detailRow('Special requirements', request.special_requirements, true)
  );
}

function renderRequester(request) {
  document.getElementById('request-requester').replaceChildren(
    detailRow('Name', request.requester_name),
    detailRow('Email', request.requester_email),
    detailRow('Phone', request.requester_phone),
    detailRow('User type', userTypeLabel(request.user_type)),
    detailRow('Organization', request.organization),
    detailRow('NAU ID', request.nau_id),
    detailRow('NAU email', request.nau_email),
    detailRow('Department', request.requester_department),
    detailRow('School or college', request.school),
    detailRow('Supervisor or PI', request.supervisor),
    detailRow('Job title', request.job_title)
  );
}

function renderTechnical(request) {
  const container = document.getElementById('request-technical');
  const rows = [detailRow('Sample or specimen', request.sample_description, true)];
  if (Array.isArray(request.operating_modes) && request.operating_modes.length) {
    rows.push(detailRow('Operating modes', request.operating_modes));
  }
  rows.push(...objectRows(request.technical_details));
  container.replaceChildren(...rows);
  document.getElementById('request-technical-section').hidden = request.request_type === 'course';
}

function renderCourse(request) {
  const section = document.getElementById('request-course-section');
  section.hidden = request.request_type !== 'course';
  if (section.hidden) return;
  const rows = objectRows(request.course_details);
  document.getElementById('request-course').replaceChildren(
    ...(rows.length ? rows : [detailRow('Course details', null)])
  );
}

function renderBilling(request) {
  const estimate = request.estimated_cost == null
    ? null
    : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(request.estimated_cost);
  document.getElementById('request-billing').replaceChildren(
    detailRow('Billing acknowledgement', request.billing_acknowledged_at ? `Accepted ${formatTimestamp(request.billing_acknowledged_at)}` : 'Not recorded'),
    detailRow('Speed chart or account', request.billing_account),
    detailRow('Estimated cost', estimate),
    detailRow('Rate unit', request.rate_unit)
  );
}

function renderTimeline() {
  const timeline = document.getElementById('request-timeline');
  if (state.detail.events.length === 0) {
    timeline.replaceChildren(element('li', 'timeline-empty', 'No history is available.'));
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const event of state.detail.events) {
    const item = element('li', 'timeline-event');
    item.dataset.eventType = event.event_type;
    const content = element('div');
    content.append(
      element('strong', '', timelineSummary(event)),
      element('span', '', `${event.actor_name} · ${formatTimestamp(event.created_at)}`)
    );
    item.append(content);
    fragment.append(item);
  }
  timeline.replaceChildren(fragment);
}

function renderReviewForm(request) {
  fillManagerOptions(request.assigned_to);
  applyReviewValues(request);
  setReviewStatus('');

  const actions = reviewActionState(request.status);
  state.formDirty = false;
  reviewStateValue.textContent = statusLabel(request.status);
  reviewStateGuidance.textContent = workflowGuidance(request.status);
  renderReviewActions(actions, request.status);

  for (const control of reviewForm.elements) {
    if (control instanceof HTMLButtonElement) continue;
    control.disabled = actions.fieldsDisabled;
  }
}

function renderReviewActions(actions, status) {
  const primaryActions = {
    pending: { action: 'start_review', label: 'Start review' },
    in_review: { action: 'approve', label: 'Approve reservation' },
    needs_information: { action: 'resume_review', label: 'Continue review' },
  };
  const primary = primaryActions[status];
  primaryActionButton.hidden = !primary;
  primaryActionButton.dataset.action = primary?.action || '';
  primaryActionButton.textContent = primary?.label || '';

  contactRequesterButton.hidden = !actions.canContactRequester;
  contactRequesterButton.textContent = status === 'needs_information'
    ? 'Email requester again'
    : 'Contact requester';
  rejectButton.hidden = !actions.canDecline;
  cancelButton.hidden = !actions.canCancel;
  saveReviewButton.hidden = !(actions.canSave && state.formDirty);

  const hasMoreActions = actions.canContactRequester || actions.canDecline || actions.canCancel;
  reviewMoreActions.hidden = !hasMoreActions;
  if (!hasMoreActions) reviewMoreActions.open = false;
  reviewActionBar.hidden = !primary && !actions.canSave && !hasMoreActions;
}

function markReviewDirty() {
  state.formDirty = true;
  const request = state.detail?.request;
  if (request) renderReviewActions(reviewActionState(request.status), request.status);
}

function handlePrimaryAction() {
  const action = primaryActionButton.dataset.action;
  if (action === 'approve') openDecision(action);
  else if (action) void performAction(action);
}

function applyReviewValues(values) {
  assignee.value = values.assigned_to || '';
  priority.value = values.priority;
  safetyStatus.value = values.safety_status;
  trainingStatus.value = values.training_status;
  billingStatus.value = values.billing_status;
  reviewDate.value = dateInArizona(values.starts_at);
  reviewStart.value = String(minuteInArizona(values.starts_at));
  syncEndTimes();
  reviewEnd.value = String(minuteInArizona(values.ends_at));
  reviewNotes.value = values.manager_notes || '';
}

function renderConflictWarning() {
  const warning = document.getElementById('request-conflict-warning');
  const conflicts = state.detail.conflicts;
  warning.hidden = conflicts.length === 0;
  if (conflicts.length) {
    warning.textContent = `Scheduling conflict: ${conflicts.length} approved ${conflicts.length === 1 ? 'reservation overlaps' : 'reservations overlap'} this requested time.`;
  }
}

async function saveReview() {
  const request = state.detail.request;
  const changes = reviewChanges();
  if (request.status === 'approved' && scheduleChanged(changes, request)) {
    openDecision('reschedule', changes);
    return;
  }
  await performAction('save_review', changes);
}

function openContactRequester() {
  const request = state.detail.request;
  state.contactWhileWaiting = request.status === 'needs_information';
  reviewMoreActions.open = false;
  contactTitle.textContent = state.contactWhileWaiting ? 'Email requester again' : 'Contact requester';
  contactRecipient.textContent = `${request.requester_name} · ${request.requester_email}`;
  contactMessage.value = '';
  contactStatus.textContent = '';
  contactComposeActions.hidden = false;
  contactFollowUp.hidden = true;
  contactFollowUpMessage.textContent = state.contactWhileWaiting
    ? 'This request is already awaiting a response. Record the follow-up without changing its status.'
    : 'After sending the email, move the request to Awaiting requester response. It will remain off the calendar.';
  confirmRequesterContact.textContent = state.contactWhileWaiting
    ? 'Email sent, record follow-up'
    : 'Email sent, await response';
  openRequesterEmail.href = 'mailto:';
  contactDialog.showModal();
  contactMessage.focus();
}

function prepareRequesterEmail(event) {
  const message = contactMessage.value.trim();
  if (!message) {
    event.preventDefault();
    contactStatus.textContent = 'Describe the information needed before opening the email draft.';
    contactStatus.dataset.tone = 'error';
    contactMessage.focus();
    return;
  }

  const request = state.detail.request;
  const reference = request.source_reference ? ` ${request.source_reference}` : '';
  const subject = `MPaCT equipment request${reference}`;
  const body = [
    `Hello ${request.requester_name},`,
    '',
    `We are reviewing your request to use ${request.equipment_name} on ${formatAppointmentRange(request.starts_at, request.ends_at)}.`,
    '',
    'Before we can continue, please provide the following information:',
    message,
    '',
    'Thank you,',
    'MPaCT Laboratory',
  ].join('\n');
  openRequesterEmail.href = `mailto:${encodeURIComponent(request.requester_email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  contactComposeActions.hidden = true;
  contactFollowUp.hidden = false;
  contactStatus.textContent = 'Email draft opened.';
  contactStatus.dataset.tone = 'success';
}

function confirmRequesterEmailSent() {
  const contactNote = `Information requested from ${state.detail.request.requester_email}: ${contactMessage.value.trim()}`;
  const existingNotes = reviewNotes.value.trim();
  reviewNotes.value = existingNotes ? `${existingNotes}\n\n${contactNote}` : contactNote;
  state.formDirty = true;
  contactDialog.close();
  void performAction(state.contactWhileWaiting ? 'save_review' : 'request_information');
}

function openDecision(action, preparedChanges = null) {
  if (['reject', 'cancel'].includes(action) && !reviewNotes.value.trim()) {
    setReviewStatus('Add an internal note explaining this action.', 'error');
    reviewNotes.focus();
    return;
  }
  const requester = state.detail.request.requester_name || 'the requester';
  const content = action === 'reschedule'
    ? ['Reschedule this reservation?', `The current calendar time will be released and ${formatAppointmentRange(preparedChanges.starts_at, preparedChanges.ends_at)} will be blocked.`, 'Reschedule reservation']
    : {
      approve: [`Approve the reservation for ${requester}?`, 'The selected equipment time will be blocked and the reservation will appear on the manager calendar.', 'Approve and add to calendar'],
      reject: [`Decline the request from ${requester}?`, 'The request will be closed and the manager note will record why. This application will not notify the requester.', 'Decline request'],
      cancel: ['Cancel this reservation?', 'The approved time will be released and the cancellation will be recorded.', 'Cancel reservation'],
    }[action];
  state.pendingAction = action;
  state.pendingChanges = preparedChanges;
  decisionTitle.textContent = content[0];
  decisionMessage.textContent = content[1];
  decisionConfirm.textContent = content[2];
  decisionConfirm.classList.toggle('btn-danger', ['reject', 'cancel'].includes(action));
  decisionDialog.showModal();
}

async function performAction(action, preparedChanges = null) {
  if (state.busy) return;
  let changes;
  try {
    changes = preparedChanges ?? reviewChanges();
  } catch (error) {
    setReviewStatus(error.message, 'error');
    return;
  }

  setBusy(action);
  setReviewStatus(actionProgressMessage(action));
  let result;
  try {
    result = await manageEquipmentAppointment({
      appointmentRequestId: requestId,
      action,
      expectedUpdatedAt: state.detail.request.updated_at,
      changes,
    });
  } catch (error) {
    if (error.code === 'PT409') {
      await restoreDraftAfterConflict(changes, error.message);
    } else {
      setReviewStatus(error.message, 'error');
    }
    setBusy(null);
    return;
  }

  try {
    await loadRequest({ loadManagers: false });
    setReviewStatus(actionSuccessMessage(action), 'success');
  } catch {
    Object.assign(state.detail.request, changes, {
      status: result.status,
      updated_at: result.updated_at,
    });
    renderRequest();
    setReviewStatus(`${actionSuccessMessage(action)} The latest history could not be reloaded. Reload this page before taking another action.`);
  } finally {
    setBusy(null);
  }
}

async function restoreDraftAfterConflict(changes, message) {
  try {
    state.detail = await loadEquipmentAppointmentRequest(requestId);
    renderRequest();
    applyReviewValues({ ...state.detail.request, ...changes });
    state.formDirty = true;
    renderReviewActions(reviewActionState(state.detail.request.status), state.detail.request.status);
    setReviewStatus(`${message}. The latest request status is loaded and your unsaved changes remain. Review them before trying again.`, 'error');
  } catch {
    setReviewStatus(`${message}. Reload this page before trying again.`, 'error');
  }
}

function reviewChanges() {
  const range = rangeFromTimes(reviewDate.value, Number(reviewStart.value), Number(reviewEnd.value));
  return {
    assigned_to: assignee.value || null,
    priority: priority.value,
    safety_status: safetyStatus.value,
    training_status: trainingStatus.value,
    billing_status: billingStatus.value,
    manager_notes: reviewNotes.value.trim() || null,
    starts_at: range.startsAt,
    ends_at: range.endsAt,
  };
}

function scheduleChanged(changes, request) {
  return new Date(changes.starts_at).valueOf() !== new Date(request.starts_at).valueOf()
    || new Date(changes.ends_at).valueOf() !== new Date(request.ends_at).valueOf();
}

function fillManagerOptions(selectedId) {
  const fragment = document.createDocumentFragment();
  fragment.append(new Option('Unassigned', ''));
  for (const manager of state.managers) fragment.append(new Option(manager.name, manager.profile_id));
  assignee.replaceChildren(fragment);
  assignee.value = selectedId || '';
}

function fillStartTimes() {
  const fragment = document.createDocumentFragment();
  for (let minute = APPOINTMENT_OPENING_MINUTE; minute < APPOINTMENT_CLOSING_MINUTE; minute += APPOINTMENT_SLOT_MINUTES) {
    fragment.append(new Option(formatClockMinute(minute), String(minute)));
  }
  reviewStart.replaceChildren(fragment);
  syncEndTimes();
}

function syncEndTimes() {
  const start = Number(reviewStart.value || APPOINTMENT_OPENING_MINUTE);
  const previous = Number(reviewEnd.value);
  const fragment = document.createDocumentFragment();
  for (let minute = start + APPOINTMENT_SLOT_MINUTES; minute <= APPOINTMENT_CLOSING_MINUTE; minute += APPOINTMENT_SLOT_MINUTES) {
    fragment.append(new Option(formatClockMinute(minute), String(minute)));
  }
  reviewEnd.replaceChildren(fragment);
  reviewEnd.value = previous > start && previous <= APPOINTMENT_CLOSING_MINUTE
    ? String(previous)
    : String(start + APPOINTMENT_SLOT_MINUTES);
}

function detailRow(label, value, wide = false) {
  const row = element('div', `request-detail-row${wide ? ' request-detail-row-wide' : ''}`);
  row.append(element('dt', '', label), element('dd', value ? '' : 'unrecorded', displayValue(value)));
  return row;
}

function objectRows(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.entries(value)
    .filter(([, item]) => item !== null && item !== '' && (!Array.isArray(item) || item.length))
    .map(([key, item]) => detailRow(humanize(key), displayValue(item), String(item).length > 100));
}

function displayValue(value) {
  if (value === null || value === undefined || value === '') return 'Not provided';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function sourceLabel(source) {
  const labels = {
    manager: 'Manager-entered',
    'nano.nau.edu': 'nano.nau.edu',
    prototype: 'Internal booking page',
  };
  return labels[source] || source;
}

function formatDateOnly(value) {
  if (!value) return null;
  const date = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(date);
}

function formatTimestamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return 'Time unavailable';
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/Phoenix',
  }).format(date);
}

function setBusy(action) {
  state.busy = Boolean(action);
  reviewForm.setAttribute('aria-busy', String(state.busy));
  for (const button of reviewForm.querySelectorAll('button')) {
    button.disabled = state.busy;
    button.removeAttribute('aria-busy');
  }
  reviewMoreActions.dataset.disabled = String(state.busy);
  reviewMoreActionsSummary.setAttribute('aria-disabled', String(state.busy));
  if (state.busy) reviewMoreActions.open = false;
  const activeButton = actionButton(action);
  if (activeButton) activeButton.setAttribute('aria-busy', 'true');
}

function actionButton(action) {
  return {
    approve: primaryActionButton,
    cancel: cancelButton,
    reject: rejectButton,
    request_information: confirmRequesterContact,
    reschedule: saveReviewButton,
    resume_review: primaryActionButton,
    save_review: saveReviewButton,
    start_review: primaryActionButton,
  }[action] || null;
}

function actionProgressMessage(action) {
  const labels = {
    approve: 'Approving reservation.',
    cancel: 'Cancelling reservation.',
    reject: 'Rejecting request.',
    request_information: 'Updating request to await a response.',
    reschedule: 'Saving new reservation time.',
    resume_review: 'Continuing review.',
    save_review: 'Saving changes.',
    start_review: 'Starting review.',
  };
  return labels[action] || 'Saving request.';
}

function actionSuccessMessage(action) {
  const labels = {
    approve: 'Reservation approved and added to the calendar.',
    cancel: 'Reservation cancelled and time released.',
    reject: 'Request declined.',
    request_information: 'Request is awaiting a response and remains off the calendar.',
    reschedule: 'Reservation time updated.',
    resume_review: 'Review continued.',
    save_review: 'Changes saved. Request status was not changed.',
    start_review: 'Review started.',
  };
  return labels[action] || 'Request updated.';
}

function workflowGuidance(status) {
  const guidance = {
    approved: 'This reservation is on the calendar. Save time or readiness changes, or cancel it to release the equipment.',
    cancelled: 'This reservation is closed and its equipment time has been released.',
    in_review: 'Complete the readiness checks, then approve, contact the requester, or decline.',
    needs_information: 'No reservation is created while information is outstanding. Continue review after the requester responds.',
    pending: 'Start review before approving. You can decline an invalid request without starting review.',
    rejected: 'This request is closed and cannot be edited.',
  };
  return guidance[status] || 'Review the current request state before taking action.';
}

function setReviewStatus(message, tone = null) {
  reviewStatus.textContent = message;
  if (tone) reviewStatus.dataset.tone = tone;
  else delete reviewStatus.dataset.tone;
}

function timelineSummary(event) {
  return event.event_type === 'review_resumed' ? 'Review continued' : event.summary;
}
