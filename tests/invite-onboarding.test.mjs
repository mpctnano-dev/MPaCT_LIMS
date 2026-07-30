import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const onboardingHtml = await readFile(new URL('../accept-invite.html', import.meta.url), 'utf8');
const onboardingJs = await readFile(new URL('../js/invite-onboarding.js', import.meta.url), 'utf8');
const inviteTemplate = await readFile(new URL('../mail/invite-email.html', import.meta.url), 'utf8');
const mailerPhp = await readFile(new URL('../mail/send-invite.php', import.meta.url), 'utf8');
const mailerConfigPhp = await readFile(new URL('../mail/config.php', import.meta.url), 'utf8');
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

test('activation controller redeems the token itself and discards any ambient session', () => {
  assert.match(onboardingJs, /query\.get\('token_hash'\)/);
  assert.match(onboardingJs, /signOut\(\{ scope: 'local' \}\)/);
  assert.match(onboardingJs, /verifyOtp\(\{\s*token_hash: tokenHash,\s*type: 'invite',\s*\}\)/);
});

test('admin invite sends a same-origin activation destination to the edge function', () => {
  assert.match(accessAdminJs, /redirect_to: new URL\('accept-invite\.html', window\.location\.href\)\.href/);
  assert.match(accessFunction, /target\.origin !== origin\.origin/);
  assert.match(accessFunction, /target\.pathname\.endsWith\('\/accept-invite\.html'\)/);
  assert.match(accessFunction, /mintInvitation\(adminClient, email, redirectTo\)/);
  assert.doesNotMatch(accessFunction, /user_metadata|data:\s*\{/);
});

test('pending invitations can be reissued without replacing the auth user', () => {
  const resendBlock = accessFunction
    .match(/if \(action === 'resend-invite'\)[\s\S]*?if \(action === 'remove-user'\)/)?.[0] ?? '';
  assert.match(accessFunction, /action === 'resend-invite'/);
  assert.match(resendBlock, /getUserById\(userId\)/);
  assert.match(resendBlock, /Only pending invitations can be resent/);
  assert.match(resendBlock, /mintInvitation\(adminClient, email, redirectTo\)/);
  assert.doesNotMatch(resendBlock, /deleteUser\(/);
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
  assert.match(inviteTemplate, /href="\{\{ACTIVATION_URL\}\}"/);
  assert.doesNotMatch(inviteTemplate, /\{\{ \./);
  assert.match(inviteTemplate, />Set up account<\/a>/);
  assert.doesNotMatch(inviteTemplate, /<script\b/i);
  assert.doesNotMatch(supabaseConfig, /\[auth\.email\.template\.invite\]/);
  assert.match(supabaseConfig, /minimum_password_length = 8/);
  assert.match(supabaseConfig, /http:\/\/127\.0\.0\.1:5500\/accept-invite\.html/);
});

test('accounts exist only by invitation, and invitations outlive the working day', () => {
  assert.doesNotMatch(supabaseConfig, /^enable_signup = true$/m);
  assert.match(supabaseConfig, /^otp_expiry = 86400$/m);
});

test('the edge function mints the token itself rather than letting Supabase mail it', () => {
  assert.match(accessFunction, /generateLink\(\{\s*type: 'invite'/);
  assert.doesNotMatch(accessFunction, /inviteUserByEmail/);
  assert.match(accessFunction, /'X-Invite-Secret': secret/);
});

test('the mail relay refuses unauthenticated callers and unconfigured deployments', () => {
  assert.match(mailerPhp, /hash_equals\(\$secret, \$presented\)/);
  // A blank secret must fail closed; matching it against a blank header would
  // leave the endpoint open to anyone who finds it.
  assert.match(mailerPhp, /if \(\$secret === ''\) \{/);
  assert.match(mailerPhp, /REQUEST_METHOD.*!== 'POST'/);
});

test('activation links are built from the configured site address, not from the caller', () => {
  assert.match(mailerPhp, /SITE_URL \. 'accept-invite\.html\?token_hash='/);
  assert.doesNotMatch(mailerPhp, /payload\['(redirect_to|url|link)'\]/);
  assert.match(mailerConfigPhp, /const SITE_URL = '[^']+\/';/);
});
