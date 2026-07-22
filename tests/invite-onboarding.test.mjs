import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const onboardingHtml = await readFile(new URL('../accept-invite.html', import.meta.url), 'utf8');
const onboardingJs = await readFile(new URL('../js/invite-onboarding.js', import.meta.url), 'utf8');
const inviteTemplate = await readFile(new URL('../supabase/templates/invite.html', import.meta.url), 'utf8');
const accessFunction = await readFile(
  new URL('../supabase/functions/manage-inventory-users/index.ts', import.meta.url),
  'utf8'
);
const accessAdminJs = await readFile(new URL('../js/access-admin.js', import.meta.url), 'utf8');
const supabaseConfig = await readFile(new URL('../supabase/config.toml', import.meta.url), 'utf8');

test('invite activation page requires matching password fields and a module controller', () => {
  assert.match(onboardingHtml, /id="invite-password"[^>]+minlength="8"[^>]+required/);
  assert.match(onboardingHtml, /id="invite-password-confirmation"[^>]+minlength="8"[^>]+required/);
  assert.match(onboardingHtml, /<script type="module" src="js\/invite-onboarding\.js"><\/script>/);
  assert.doesNotMatch(onboardingHtml, /style="/i);
});

test('activation controller refuses an ordinary signed-in visit without an invite marker', () => {
  assert.match(onboardingJs, /invitationType !== 'invite'/);
  assert.match(onboardingJs, /supabase\.auth\.updateUser\(\{ password \}\)/);
  assert.doesNotMatch(onboardingJs, /console\.(?:log|debug)\(/);
});

test('admin invite sends a same-origin activation destination to the edge function', () => {
  assert.match(accessAdminJs, /redirect_to: new URL\('accept-invite\.html', window\.location\.href\)\.href/);
  assert.match(accessFunction, /target\.origin !== origin\.origin/);
  assert.match(accessFunction, /target\.pathname\.endsWith\('\/accept-invite\.html'\)/);
  assert.match(accessFunction, /inviteUserByEmail\([\s\S]*\{ redirectTo \}/);
  assert.doesNotMatch(accessFunction, /user_metadata|data:\s*\{/);
});

test('pending invitations can be reissued without replacing the auth user', () => {
  assert.match(accessFunction, /action === 'resend-invite'/);
  assert.match(accessFunction, /getUserById\(userId\)/);
  assert.match(accessFunction, /Only pending invitations can be resent/);
  assert.match(accessFunction, /inviteUserByEmail\(\s*email,\s*\{ redirectTo \}/s);
  assert.doesNotMatch(
    accessFunction.match(/if \(action === 'resend-invite'\)[\s\S]*?if \(action === 'remove-user'\)/)?.[0] ?? '',
    /deleteUser\(/
  );
});

test('removing an account requires a matching email and blocks self-removal', () => {
  assert.match(accessFunction, /action === 'remove-user'/);
  assert.match(accessFunction, /userId === callerId/);
  assert.match(accessFunction, /account email changed/i);
  assert.match(accessFunction, /deleteUser\(userId, false\)/);
});

test('invite email is branded, action-oriented, and configured for local Supabase auth', () => {
  assert.match(inviteTemplate, /Northern Arizona University/);
  assert.match(inviteTemplate, /MPaCT Lab Inventory/);
  assert.match(inviteTemplate, /href="\{\{ \.ConfirmationURL \}\}"/);
  assert.match(inviteTemplate, />Set up account<\/a>/);
  assert.doesNotMatch(inviteTemplate, /<script\b/i);
  assert.match(supabaseConfig, /\[auth\.email\.template\.invite\]/);
  assert.match(supabaseConfig, /content_path = "\.\/supabase\/templates\/invite\.html"/);
  assert.match(supabaseConfig, /minimum_password_length = 8/);
  assert.match(supabaseConfig, /http:\/\/127\.0\.0\.1:5500\/accept-invite\.html/);
});
