import { initTheme, toggleTheme } from './theme.js';
import { element } from './record-fields.js';
import {
  loadBookingEquipment,
  loadEquipmentBookingAvailability,
  submitEquipmentAppointmentRequest,
} from './storage.js';
import {
  addDays,
  appointmentRange,
  bookedSlots,
  durationLabel,
  formatAppointmentRange,
  formatClockMinute,
  slotsForDate,
  todayInArizona,
  updateSlotSelection,
} from './appointment-model.js';

const state = {
  equipment: [],
  selectedEquipment: null,
  selectedMinutes: [],
  approvedAppointments: [],
  date: todayInArizona(),
  availabilitySequence: 0,
  availabilityLoading: false,
  clientRequestId: null,
};

const themeToggle = document.getElementById('theme-toggle');
const pageStatus = document.getElementById('booking-page-status');
const workspace = document.getElementById('booking-workspace');
const equipmentSearch = document.getElementById('equipment-search');
const equipmentCategory = document.getElementById('equipment-category');
const equipmentList = document.getElementById('booking-equipment-list');
const equipmentResultCount = document.getElementById('equipment-result-count');
const placeholder = document.getElementById('booking-placeholder');
const requestForm = document.getElementById('appointment-request-form');
const selectedEquipmentMeta = document.getElementById('selected-equipment-meta');
const selectedEquipmentName = document.getElementById('selected-equipment-name');
const selectedEquipmentWarning = document.getElementById('selected-equipment-warning');
const changeEquipmentButton = document.getElementById('change-equipment');
const bookingDate = document.getElementById('booking-date');
const alternativeDate = document.getElementById('alternative-date');
const previousDateButton = document.getElementById('previous-date');
const nextDateButton = document.getElementById('next-date');
const bookingSlots = document.getElementById('booking-slots');
const slotStatus = document.getElementById('slot-status');
const selectedTimeSummary = document.getElementById('selected-time-summary');
const requestStatus = document.getElementById('request-status');
const submitButton = document.getElementById('submit-request');
const submitEquipmentSummary = document.getElementById('submit-equipment-summary');
const requesterType = document.getElementById('requester-type');
const nauAffiliationFields = document.getElementById('nau-affiliation-fields');
const studentSupervisorField = document.getElementById('student-supervisor-field');
const staffJobTitleField = document.getElementById('staff-job-title-field');
const instrumentRequestFields = document.getElementById('instrument-request-fields');
const courseRequestFields = document.getElementById('course-request-fields');
const technicalDetails = document.getElementById('technical-details');

const dateMaximum = addDays(todayInArizona(), 183);
syncThemeButton(initTheme());
bookingDate.min = todayInArizona();
bookingDate.max = dateMaximum;
bookingDate.value = state.date;
alternativeDate.min = todayInArizona();
alternativeDate.max = dateMaximum;

themeToggle.addEventListener('click', () => syncThemeButton(toggleTheme()));
equipmentSearch.addEventListener('input', renderEquipment);
equipmentCategory.addEventListener('change', renderEquipment);
changeEquipmentButton.addEventListener('click', clearEquipmentSelection);
requesterType.addEventListener('change', syncAffiliationFields);
bookingDate.addEventListener('change', handleDateChange);
previousDateButton.addEventListener('click', () => changeDate(-1));
nextDateButton.addEventListener('click', () => changeDate(1));
requestForm.addEventListener('submit', submitRequest);

void initialize();

async function initialize() {
  try {
    const payload = await loadBookingEquipment();
    state.equipment = payload.equipment;
    populateCategories();
    pageStatus.hidden = true;
    workspace.hidden = false;
    renderEquipment();
    syncDateNavigation();
  } catch (error) {
    pageStatus.textContent = error.message;
    pageStatus.classList.add('error');
  }
}

function populateCategories() {
  const categories = [...new Set(state.equipment.map((equipment) => equipment.category))].sort();
  equipmentCategory.append(...categories.map((category) => new Option(category, category)));
}

function renderEquipment() {
  const query = equipmentSearch.value.trim().toLocaleLowerCase();
  const category = equipmentCategory.value;
  const visible = state.equipment.filter((equipment) => {
    const searchable = [equipment.name, equipment.category, equipment.source_equipment_id]
      .join(' ')
      .toLocaleLowerCase();
    return (!query || searchable.includes(query)) && (!category || equipment.category === category);
  });
  const fragment = document.createDocumentFragment();

  for (const equipment of visible) {
    const row = element('article', 'catalog-equipment-row');
    row.setAttribute('role', 'listitem');
    if (state.selectedEquipment?.booking_equipment_id === equipment.booking_equipment_id) {
      row.dataset.selected = 'true';
    }

    const identity = element('div', 'catalog-equipment-identity');
    identity.append(
      element('span', 'catalog-equipment-id', equipment.source_equipment_id),
      element('h3', '', equipment.name),
      element('span', 'catalog-equipment-category', equipment.category)
    );

    const available = equipment.availability_status === 'AVAILABLE';
    const status = element('span', 'equipment-state', available ? 'Available' : 'Expected');
    status.dataset.state = available ? 'available' : 'expected';
    const button = element(
      'button',
      'catalog-select-button',
      state.selectedEquipment?.booking_equipment_id === equipment.booking_equipment_id
        ? 'Selected'
        : 'Select'
    );
    button.type = 'button';
    button.disabled = !available;
    button.setAttribute('aria-label', available
      ? `Select ${equipment.name}`
      : `${equipment.name} is not available for requests`);
    button.addEventListener('click', () => selectEquipment(equipment));

    const action = element('div', 'catalog-equipment-action');
    action.append(status, button);
    row.append(identity, action);
    fragment.append(row);
  }

  if (visible.length === 0) {
    fragment.append(element('p', 'empty-message', 'No equipment matches these filters.'));
  }
  equipmentList.replaceChildren(fragment);
  equipmentResultCount.textContent = `${visible.length} of ${state.equipment.length}`;
}

function selectEquipment(equipment) {
  if (equipment.availability_status !== 'AVAILABLE') return;
  state.selectedEquipment = equipment;
  state.selectedMinutes = [];
  state.clientRequestId = null;
  placeholder.hidden = true;
  requestForm.hidden = false;
  selectedEquipmentName.textContent = equipment.name;
  selectedEquipmentMeta.textContent = `${equipment.source_equipment_id} · ${equipment.category}`;
  selectedEquipmentWarning.textContent = equipment.warning_message ?? '';
  selectedEquipmentWarning.hidden = !equipment.warning_message;
  submitEquipmentSummary.textContent = equipment.name;
  syncRequestType();
  renderEquipment();
  void refreshAvailability();
  selectedEquipmentName.focus({ preventScroll: true });
}

function clearEquipmentSelection() {
  state.selectedEquipment = null;
  state.selectedMinutes = [];
  state.approvedAppointments = [];
  state.clientRequestId = null;
  requestForm.hidden = true;
  placeholder.hidden = false;
  renderEquipment();
  equipmentSearch.focus();
}

function syncRequestType() {
  const courseRequest = state.selectedEquipment?.category === 'Educational';
  instrumentRequestFields.hidden = courseRequest;
  courseRequestFields.hidden = !courseRequest;
  setRequiredWithin(instrumentRequestFields, !courseRequest);
  setRequiredWithin(courseRequestFields, courseRequest);
  renderTechnicalFields();
}

function syncAffiliationFields() {
  const internal = ['nau_student', 'nau_faculty_staff'].includes(requesterType.value);
  const student = requesterType.value === 'nau_student';
  const staff = requesterType.value === 'nau_faculty_staff';
  nauAffiliationFields.hidden = !internal;
  studentSupervisorField.hidden = !student;
  staffJobTitleField.hidden = !staff;
  for (const id of ['requester-nau-id', 'requester-nau-email', 'requester-department', 'requester-school']) {
    document.getElementById(id).required = internal;
  }
  document.getElementById('requester-supervisor').required = student;
}

function renderTechnicalFields() {
  const category = state.selectedEquipment?.category;
  const fragment = document.createDocumentFragment();
  if (category === 'Metrology') {
    fragment.append(
      technicalSelect('sample_type', 'Sample type', [
        ['', 'Select type'],
        ['thin_film', 'Thin film / coating'],
        ['wafer', 'Wafer'],
        ['bulk', 'Bulk solid'],
        ['powder', 'Powder'],
        ['liquid', 'Liquid / solution'],
        ['biological', 'Biological'],
        ['device', 'Packaged device'],
        ['other', 'Other'],
      ], true),
      technicalInput('sample_dimensions', 'Sample dimensions', '10 mm × 10 mm × 0.5 mm'),
      technicalSelect('sample_conductivity', 'Conductivity', [
        ['', 'Not applicable'],
        ['conductive', 'Conductive'],
        ['non_conductive', 'Non-conductive'],
        ['coated', 'Sputter-coated'],
        ['semiconductor', 'Semiconductor'],
      ]),
      technicalCheckbox('vacuum_compatible', 'Sample is vacuum compatible')
    );
  } else if (category === 'Electrical') {
    fragment.append(
      technicalInput('dut_description', 'Device or DUT description', 'Device, substrate, and dimensions', true),
      technicalInput('temperature_requirements', 'Temperature requirements', 'Room temperature or requested range'),
      technicalSelect('atmosphere_requirements', 'Atmosphere or environment', [
        ['ambient', 'Ambient air'],
        ['inert', 'Inert gas'],
        ['vacuum', 'Vacuum'],
        ['reducing', 'Reducing atmosphere'],
      ])
    );
  } else if (category === 'Fabrication') {
    fragment.append(
      technicalInput('material_type', 'Material or substrate', 'FR-4, silicon wafer, polymer, or filament', true),
      technicalInput('material_dimensions', 'Material dimensions', 'Wafer, board, or part dimensions'),
      technicalInput('consumables_needed', 'Consumables or special materials', 'Resist, wire, adhesive, or filament')
    );
  } else if (category === 'Sample Prep') {
    fragment.append(
      technicalInput('specimen_material', 'Specimen material', 'Silicon, GaAs, steel, or other material', true),
      technicalInput('specimen_dimensions', 'Specimen dimensions', 'Disc or specimen dimensions'),
      technicalInput('target_thickness', 'Target final thickness', 'Requested final thickness'),
      technicalSelect('processing_type', 'Processing type', [
        ['single_sided', 'Single-sided'],
        ['double_sided', 'Double-sided'],
      ])
    );
    if (state.selectedEquipment.source_equipment_id === 'EQ-036') {
      fragment.append(technicalCheckbox('cryogenic_cooling', 'Cryogenic LN₂ cooling required'));
    }
  } else if (category === 'Support Systems') {
    fragment.append(
      technicalInput('quantity_needed', 'Quantity or volume needed', '5 liters or one dewar fill', true),
      technicalInput('container_type', 'Container type', 'Personal dewar or transfer vessel')
    );
  }

  if (fragment.childNodes.length === 0) {
    technicalDetails.replaceChildren();
    return;
  }
  const grid = element('div', 'intake-form-grid');
  grid.append(fragment);
  technicalDetails.replaceChildren(grid);
}

function technicalInput(key, labelText, placeholder, required = false) {
  const input = document.createElement('input');
  input.id = `technical-${key}`;
  input.type = 'text';
  input.maxLength = 500;
  input.placeholder = placeholder;
  input.required = required;
  input.dataset.technicalKey = key;
  return formField(input, labelText);
}

function technicalSelect(key, labelText, options, required = false) {
  const select = document.createElement('select');
  select.id = `technical-${key}`;
  select.required = required;
  select.dataset.technicalKey = key;
  for (const [value, label] of options) select.append(new Option(label, value));
  return formField(select, labelText);
}

function technicalCheckbox(key, labelText) {
  const wrapper = element('label', 'technical-check-field');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.dataset.technicalKey = key;
  wrapper.append(input, element('span', '', labelText));
  return wrapper;
}

function formField(control, labelText) {
  const wrapper = element('div', 'form-field');
  const label = document.createElement('label');
  label.htmlFor = control.id;
  label.textContent = labelText;
  wrapper.append(label, control);
  return wrapper;
}

function handleDateChange() {
  const today = todayInArizona();
  state.date = bookingDate.value < today ? today : bookingDate.value;
  bookingDate.value = state.date;
  state.selectedMinutes = [];
  state.clientRequestId = null;
  syncDateNavigation();
  void refreshAvailability();
}

async function refreshAvailability() {
  if (!state.selectedEquipment) return;
  const sequence = ++state.availabilitySequence;
  state.availabilityLoading = true;
  state.selectedMinutes = [];
  renderSlots();
  setInlineStatus(slotStatus, 'Loading approved reservations.');
  try {
    const payload = await loadEquipmentBookingAvailability(
      state.selectedEquipment.booking_equipment_id,
      state.date
    );
    if (sequence !== state.availabilitySequence) return;
    state.approvedAppointments = payload.approved;
    setInlineStatus(slotStatus, '');
  } catch (error) {
    if (sequence !== state.availabilitySequence) return;
    state.approvedAppointments = [];
    setInlineStatus(slotStatus, error.message, 'error');
  } finally {
    if (sequence === state.availabilitySequence) {
      state.availabilityLoading = false;
      renderSlots();
    }
  }
}

function renderSlots() {
  const unavailable = bookedSlots(state.approvedAppointments);
  const now = Date.now();
  const fragment = document.createDocumentFragment();

  for (const slot of slotsForDate(state.date)) {
    const approved = unavailable.has(slot.minute);
    const past = new Date(slot.startsAt).valueOf() <= now;
    const selected = state.selectedMinutes.includes(slot.minute);
    const button = element('button', 'booking-slot-button');
    button.type = 'button';
    button.disabled = approved || past || state.availabilityLoading;
    button.dataset.minute = String(slot.minute);
    button.setAttribute('aria-pressed', String(selected));
    if (selected) button.dataset.selected = 'true';
    if (approved) button.dataset.availability = 'booked';
    if (past) button.dataset.availability = 'past';
    button.append(
      element('strong', '', formatClockMinute(slot.minute)),
      element('span', '', approved ? 'Booked' : past ? 'Past' : 'Open')
    );
    button.setAttribute('aria-label', `${slot.label}, ${approved ? 'booked' : past ? 'past' : 'available'}`);
    button.addEventListener('click', () => chooseSlot(slot.minute, unavailable));
    fragment.append(button);
  }

  bookingSlots.replaceChildren(fragment);
  syncRequestControls();
}

function chooseSlot(minute, unavailable) {
  const next = updateSlotSelection(state.selectedMinutes, minute, unavailable);
  state.selectedMinutes = next.minutes;
  state.clientRequestId = null;
  setInlineStatus(
    slotStatus,
    next.blocked ? 'An approved reservation breaks that time range. Choose another range.' : '',
    next.blocked ? 'error' : null
  );
  renderSlots();
}

function syncRequestControls() {
  if (state.selectedMinutes.length === 0) {
    selectedTimeSummary.textContent = 'Choose a time.';
    submitButton.disabled = true;
    return;
  }
  const range = appointmentRange(state.date, state.selectedMinutes);
  selectedTimeSummary.textContent = formatAppointmentRange(range.startsAt, range.endsAt);
  submitButton.disabled = false;
}

function changeDate(offset) {
  const next = addDays(state.date, offset);
  if (next < todayInArizona() || next > dateMaximum) return;
  state.date = next;
  bookingDate.value = next;
  state.selectedMinutes = [];
  state.clientRequestId = null;
  syncDateNavigation();
  void refreshAvailability();
}

function syncDateNavigation() {
  previousDateButton.disabled = state.date <= todayInArizona();
  nextDateButton.disabled = state.date >= dateMaximum;
}

async function submitRequest(event) {
  event.preventDefault();
  setInlineStatus(requestStatus, '');
  if (!requestForm.reportValidity()) return;
  if (!state.selectedEquipment || state.selectedMinutes.length === 0) {
    setInlineStatus(requestStatus, 'Choose equipment and at least one time slot.', 'error');
    return;
  }

  const courseRequest = state.selectedEquipment.category === 'Educational';
  if (courseRequest && requesterType.value !== 'nau_faculty_staff') {
    setInlineStatus(requestStatus, 'Course requests must be submitted by NAU faculty or staff.', 'error');
    requesterType.focus();
    return;
  }

  const formData = new FormData(requestForm);
  const range = appointmentRange(state.date, state.selectedMinutes);
  const request = buildRequestPayload(formData, range, courseRequest);
  state.clientRequestId ??= crypto.randomUUID();
  submitButton.disabled = true;
  submitButton.textContent = 'Submitting request';
  submitButton.setAttribute('aria-busy', 'true');

  try {
    const result = await submitEquipmentAppointmentRequest({
      clientRequestId: state.clientRequestId,
      bookingEquipmentId: state.selectedEquipment.booking_equipment_id,
      request,
      startsAt: range.startsAt,
      endsAt: range.endsAt,
    });
    requestForm.reset();
    bookingDate.value = state.date;
    state.selectedMinutes = [];
    state.clientRequestId = null;
    syncAffiliationFields();
    syncRequestType();
    setInlineStatus(
      requestStatus,
      `Request ${result.source_reference} submitted. It will appear on the calendar only after lab manager approval.`,
      'success'
    );
    renderSlots();
  } catch (error) {
    setInlineStatus(requestStatus, error.message, 'error');
    syncRequestControls();
  } finally {
    submitButton.textContent = 'Submit reservation request';
    submitButton.removeAttribute('aria-busy');
  }
}

function buildRequestPayload(formData, range, courseRequest) {
  const request = {
    request_type: courseRequest ? 'course' : 'instrument',
    first_name: value(formData, 'first_name'),
    last_name: value(formData, 'last_name'),
    email: value(formData, 'email'),
    phone: value(formData, 'phone'),
    organization: value(formData, 'organization'),
    user_type: value(formData, 'user_type'),
    nau_id: value(formData, 'nau_id'),
    nau_email: value(formData, 'nau_email'),
    department: value(formData, 'department'),
    school: value(formData, 'school'),
    billing_account: value(formData, 'billing_account'),
    supervisor: value(formData, 'supervisor'),
    job_title: value(formData, 'job_title'),
    preferred_time: formatClockMinute(state.selectedMinutes[0]),
    requested_duration: durationLabel(range.startsAt, range.endsAt),
    alternative_date: value(formData, 'alternative_date'),
    purpose_of_use: courseRequest ? value(formData, 'class_use') : value(formData, 'purpose_of_use'),
    sample_description: courseRequest ? null : value(formData, 'sample_description'),
    technical_details: courseRequest ? {} : collectTechnicalDetails(),
    training_needed: courseRequest ? 'experienced' : value(formData, 'training_needed'),
    lab_assistance: courseRequest ? 'staff_assisted' : value(formData, 'lab_assistance'),
    special_requirements: courseRequest ? value(formData, 'course_notes') : value(formData, 'special_requirements'),
    course_details: courseRequest ? collectCourseDetails(formData) : {},
    billing_acknowledged: formData.get('billing_acknowledged') === 'on',
  };
  return Object.fromEntries(Object.entries(request).filter(([, entry]) => entry !== ''));
}

function collectTechnicalDetails() {
  const details = {};
  for (const control of technicalDetails.querySelectorAll('[data-technical-key]')) {
    const key = control.dataset.technicalKey;
    if (control.type === 'checkbox') details[key] = control.checked;
    else if (control.value.trim()) details[key] = control.value.trim();
  }
  return details;
}

function collectCourseDetails(formData) {
  const fields = [
    'course_number',
    'course_name',
    'instructor_name',
    'instructor_email',
    'group_size',
    'semester',
    'class_use',
    'sessions_needed',
    'course_notes',
  ];
  return Object.fromEntries(fields
    .map((field) => [field, value(formData, field)])
    .filter(([, entry]) => entry !== ''));
}

function setRequiredWithin(container, required) {
  for (const control of container.querySelectorAll('[data-required-for-request]')) {
    control.required = required;
  }
  const instrumentRequired = ['sample-description', 'request-purpose'];
  const courseRequired = ['course-number', 'instructor-name', 'group-size', 'semester', 'class-use'];
  for (const id of instrumentRequired) document.getElementById(id).required = required && container === instrumentRequestFields;
  for (const id of courseRequired) document.getElementById(id).required = required && container === courseRequestFields;
}

function value(formData, key) {
  return String(formData.get(key) ?? '').trim();
}

function syncThemeButton(theme) {
  const label = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
  themeToggle.setAttribute('aria-label', label);
  themeToggle.title = label;
}

function setInlineStatus(node, message, stateName = null) {
  node.textContent = message;
  if (stateName) node.dataset.tone = stateName;
  else delete node.dataset.tone;
}
