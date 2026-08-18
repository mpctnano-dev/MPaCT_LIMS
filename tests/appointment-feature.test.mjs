import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const initialMigration = await readFile(
  new URL('../supabase/migrations/20260817120000_create_equipment_appointments.sql', import.meta.url),
  'utf8'
);
const workflowMigration = await readFile(
  new URL('../supabase/migrations/20260817180000_expand_equipment_appointment_workflow.sql', import.meta.url),
  'utf8'
);
const retirementMigration = await readFile(
  new URL('../supabase/migrations/20260817183000_retire_appointment_v1_manager_rpcs.sql', import.meta.url),
  'utf8'
);
const reviewMigration = await readFile(
  new URL('../supabase/migrations/20260817190000_clarify_appointment_review_workflow.sql', import.meta.url),
  'utf8'
);
const referenceMigration = await readFile(
  new URL('../supabase/migrations/20260817200000_use_mpct_appointment_references.sql', import.meta.url),
  'utf8'
);
const bookingHtml = await readFile(new URL('../appointments.html', import.meta.url), 'utf8');
const managerHtml = await readFile(new URL('../appointment-manager.html', import.meta.url), 'utf8');
const calendarHtml = await readFile(new URL('../appointment-calendar.html', import.meta.url), 'utf8');
const requestHtml = await readFile(new URL('../appointment-request.html', import.meta.url), 'utf8');
const requestScript = await readFile(new URL('../js/appointment-request.js', import.meta.url), 'utf8');
const calendarScript = await readFile(new URL('../js/appointment-calendar.js', import.meta.url), 'utf8');
const appointmentModel = await readFile(new URL('../js/appointment-model.js', import.meta.url), 'utf8');
const storage = await readFile(new URL('../js/storage.js', import.meta.url), 'utf8');
const appointmentStyles = await readFile(new URL('../css/appointments.css', import.meta.url), 'utf8');

test('appointment data is independent and locked behind RPCs', () => {
  assert.match(initialMigration, /create table public\.booking_equipment/);
  assert.match(initialMigration, /create table public\.equipment_appointment_requests/);
  assert.match(workflowMigration, /create table public\.equipment_appointment_events/);
  assert.match(initialMigration, /enable row level security/);
  assert.match(initialMigration, /revoke all on public\.booking_equipment from public, anon, authenticated/);
  assert.match(initialMigration, /revoke all on public\.equipment_appointment_requests from public, anon, authenticated/);
  assert.match(workflowMigration, /revoke all on public\.equipment_appointment_events from public, anon, authenticated/);
});

test('only approved appointments occupy calendar ranges', () => {
  assert.match(initialMigration, /where \(status = 'approved'\)/);
  assert.match(workflowMigration, /where r\.status = 'approved'/);
  assert.match(workflowMigration, /when exclusion_violation/);
  assert.match(workflowMigration, /errcode = 'PT409'/);
});

test('manager approval requires safety training and billing readiness', () => {
  assert.match(reviewMigration, /next_safety_status not in \('cleared', 'not_applicable'\)/);
  assert.match(reviewMigration, /next_training_status not in \('scheduled', 'cleared', 'not_required'\)/);
  assert.match(reviewMigration, /next_billing_status not in \('verified', 'not_required'\)/);
  assert.match(reviewMigration, /Only approved reservations can be cancelled/);
  assert.match(reviewMigration, /internal note explaining the cancellation/);
});

test('manager workflow requires review and supports an explicit resume step', () => {
  assert.match(reviewMigration, /'resume_review'/);
  assert.match(reviewMigration, /Start or resume review before approval/);
  assert.match(reviewMigration, /Start or resume review before waiting for requester information/);
  assert.match(reviewMigration, /Only requests waiting for information can resume review/);
  assert.match(reviewMigration, /Waiting for requester information/);
  assert.match(reviewMigration, /'notification_sent', false/);
});

test('public requests and manager operations have separate grants', () => {
  assert.match(initialMigration, /get_booking_equipment_v1\(\) to anon, authenticated/);
  assert.match(initialMigration, /get_equipment_booking_availability_v1\(uuid, date\)[\s\S]*to anon, authenticated/);
  assert.match(workflowMigration, /submit_equipment_appointment_request_v2[\s\S]*to anon, authenticated/);
  assert.match(workflowMigration, /get_appointment_manager_v2\(date, date\) to authenticated/);
  assert.match(workflowMigration, /get_equipment_appointment_request_v2\(uuid\) to authenticated/);
  assert.match(workflowMigration, /manage_equipment_appointment_v2[\s\S]*to authenticated/);
  assert.match(workflowMigration, /private\.is_appointment_admin\(\)/);
  assert.match(retirementMigration, /get_appointment_manager_v1\(date\)[\s\S]*from authenticated/);
  assert.match(retirementMigration, /manage_equipment_appointment_v1[\s\S]*from authenticated/);
});

test('equipment seed contains the attached source records and availability states', () => {
  const seedRows = initialMigration.match(/'EQ-\d{3}'/g) ?? [];
  assert.equal(seedRows.length, 41);
  assert.match(initialMigration, /'EQ-020',[\s\S]*'LPKF ProtoLaser R4'/);
  assert.match(initialMigration, /availability_status in \('AVAILABLE', 'EXPECTED'\)/);
});

test('appointment pages use separate modules without embedded code or styles', () => {
  const pages = [bookingHtml, managerHtml, calendarHtml, requestHtml];
  assert.match(bookingHtml, /<script type="module" src="js\/appointments\.js"><\/script>/);
  assert.match(managerHtml, /<script type="module" src="js\/appointment-manager\.js"><\/script>/);
  assert.match(calendarHtml, /<script type="module" src="js\/appointment-calendar\.js"><\/script>/);
  assert.match(requestHtml, /<script type="module" src="js\/appointment-request\.js"><\/script>/);
  for (const page of pages) {
    assert.doesNotMatch(page, /style=|<script(?! type="module" src=)/i);
  }
});

test('manager pages provide queue calendar and dedicated review controls', () => {
  assert.match(managerHtml, /id="request-table-body"/);
  assert.match(calendarHtml, /id="week-calendar"/);
  assert.match(requestHtml, /id="review-safety"/);
  assert.match(requestHtml, /id="review-training"/);
  assert.match(requestHtml, /id="review-billing"/);
  assert.match(requestHtml, /id="request-timeline"/);
  assert.match(calendarScript, /loadAppointmentManager\(state\.weekStart, addDays\(state\.weekStart, 6\)\)/);
  assert.match(workflowMigration, /window_end := \(p_window_end \+ 1\)::timestamp/);
});

test('appointment forms keep grouped headings aligned and manager actions reachable', () => {
  const managerPanelRule = appointmentStyles.match(/\.request-review-panel \{([^}]*)\}/)?.[1] ?? '';
  const acknowledgementRule = appointmentStyles.match(/\.technical-check-field,\s*\.acknowledgement-field \{([^}]*)\}/)?.[1] ?? '';
  const checkboxRule = appointmentStyles.match(/\.technical-check-field input,\s*\.acknowledgement-field input \{([^}]*)\}/)?.[1] ?? '';
  assert.match(managerPanelRule, /position:\s*static/);
  assert.match(appointmentStyles, /\.readiness-fieldset legend,[\s\S]*?float:\s*left/);
  assert.match(appointmentStyles, /\.intake-section > :not\(\.intake-section-heading\) \{[^}]*margin-left:\s*48px/s);
  assert.doesNotMatch(acknowledgementRule, /margin:\s*0/);
  assert.match(checkboxRule, /min-height:\s*18px/);
  assert.match(checkboxRule, /padding:\s*0/);
  assert.doesNotMatch(bookingHtml, /This request is reviewed by laboratory staff/);
});

test('appointment references use the MPCT prefix and the complete request UUID', () => {
  assert.match(workflowMigration, /'MPCT-' \|\| upper\(p_client_request_id::text\)/);
  assert.doesNotMatch(workflowMigration, /LOCAL-|substr\(replace\(p_client_request_id/);
  assert.match(referenceMigration, /new\.source_reference := 'MPCT-' \|\| upper\(new\.client_request_id::text\)/);
  assert.match(referenceMigration, /update public\.equipment_appointment_requests/);
});

test('manager decisions state their effect and communication boundary', () => {
  assert.match(requestHtml, /Internal notes \(not sent to requester\)/);
  assert.match(requestHtml, /Save changes/);
  assert.match(requestHtml, /id="review-primary-action"/);
  assert.match(requestHtml, /id="review-more-actions"/);
  assert.match(requestHtml, /Contact requester/);
  assert.match(requestHtml, /Open email draft/);
  assert.match(requestHtml, /Email sent, await response/);
  assert.match(requestHtml, /Close without updating request/);
  assert.match(requestHtml, /does not send or verify delivery/i);
  assert.match(requestHtml, /Decline request/);
  assert.doesNotMatch(requestHtml, /Mark as waiting for requester/);
  assert.doesNotMatch(requestHtml, /Keep in review/);
  assert.doesNotMatch(requestHtml, /class="text-action/);
  assert.match(requestScript, /request_information/);
  assert.match(requestScript, /record the follow-up without changing its status/i);
  assert.match(requestScript, /const content = action === 'reschedule'/);
  assert.match(requestScript, /Reschedule this reservation\?/);
  assert.match(requestScript, /current calendar time will be released/);
  assert.match(appointmentModel, /needs_information: 'Awaiting requester response'/);
});

test('frontend persistence calls versioned appointment functions', () => {
  assert.match(storage, /get_booking_equipment_v1/);
  assert.match(storage, /get_equipment_booking_availability_v1/);
  assert.match(storage, /submit_equipment_appointment_request_v2/);
  assert.match(storage, /get_appointment_manager_v2/);
  assert.match(storage, /get_equipment_appointment_request_v2/);
  assert.match(storage, /manage_equipment_appointment_v2/);
});
