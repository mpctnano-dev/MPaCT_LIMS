import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const accountHtml = await readFile(new URL('../account.html', import.meta.url), 'utf8');
const accessHtml = await readFile(new URL('../access.html', import.meta.url), 'utf8');
const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const inventoryCss = await readFile(new URL('../css/inventory.css', import.meta.url), 'utf8');
const accountPageJs = await readFile(new URL('../js/account-page.js', import.meta.url), 'utf8');
const accessAdminJs = await readFile(new URL('../js/access-admin.js', import.meta.url), 'utf8');

test('account sections expose complete tab and tabpanel relationships', () => {
  assert.match(accountHtml, /id="profile-tab"[^>]+aria-controls="profile"/);
  assert.match(accountHtml, /id="access-nav-link"[^>]+aria-controls="access"/);
  assert.match(accountHtml, /id="profile"[^>]+role="tabpanel"[^>]+aria-labelledby="profile-tab"/);
  assert.match(accountHtml, /id="access"[^>]+role="tabpanel"[^>]+aria-labelledby="access-nav-link"/);
});

test('profile page includes every user-managed profile field', () => {
  for (const name of ['first_name', 'last_name', 'department', 'availability']) {
    assert.match(accountHtml, new RegExp(`name="${name}"`));
  }
});

test('account actions do not inherit the inventory icon toolbar contract', () => {
  assert.doesNotMatch(accountHtml, /class="ledger-actions"/);
  assert.match(accountHtml, /class="account-form-actions"/);
  assert.match(accountHtml, /class="btn btn-secondary account-back-link"[^>]+href="index\.html"/);
  assert.match(inventoryCss, /\.account-form-actions \.btn\s*{[^}]*display: inline-flex;/s);
});

test('desktop account section introductions stay on one line with a responsive reset', () => {
  assert.match(
    inventoryCss,
    /\.account-page \.account-section > \.account-section-copy\s*{[^}]*white-space: nowrap;/s
  );
  assert.match(
    inventoryCss,
    /@media \(max-width: 900px\)[\s\S]*?\.account-page \.account-section > \.account-section-copy\s*{[^}]*white-space: normal;/
  );
});

test('inventory account menu uses a restrained icon and an interaction wrapper', () => {
  assert.match(indexHtml, /id="account-menu" class="account-menu"/);
  assert.match(indexHtml, /class="account-user-icon"/);
  assert.doesNotMatch(indexHtml, /id="account-button"[^>]*>\s*<span[^>]*>MN</);
});

test('account progress stays on the control and status text is reserved for outcomes', () => {
  assert.doesNotMatch(accessAdminJs, /Loading users|Sending invite to|Saving profile for/);
  assert.doesNotMatch(accountPageJs, /Saving…|Saving\.\.\./);
  assert.match(accessAdminJs, /setButtonBusy\(submit, true, 'Sending invite'\)/);
  assert.match(accountPageJs, /setButtonBusy\(submitButton, true, 'Saving'\)/);
});

test('pending invite recovery and destructive removal are separate admin actions', () => {
  assert.match(accessAdminJs, /action: 'resend-invite'/);
  assert.match(accessAdminJs, /action: 'remove-user'/);
  assert.match(accessAdminJs, /Resend invite/);
  assert.match(accessAdminJs, /Remove user/);
  assert.match(accessAdminJs, /window\.confirm\(/);
  assert.match(inventoryCss, /\.account-access-copy\s*{[^}]*margin-bottom: 26px;/s);
});

test('legacy access route redirects without embedded JavaScript', () => {
  assert.match(accessHtml, /http-equiv="refresh"[^>]+account\.html#access/);
  assert.doesNotMatch(accessHtml, /<script\b/i);
});
