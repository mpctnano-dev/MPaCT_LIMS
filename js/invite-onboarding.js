// Invitations arrive as a token hash in the query string and are redeemed by a
// POST from this page, so following the link does not spend the token. Mail
// filters fetch every link they deliver, which consumes a single-use token
// carried by a GET. GoTrue's own /auth/v1/verify links are that shape and are
// still handled below, since links already sitting in an inbox cannot be
// reissued.

const query = new URLSearchParams(window.location.search);
// supabase-client.js has detectSessionInUrl on, which consumes and clears the
// fragment during import, so the fragment is read before that import runs.
const legacyHash = new URLSearchParams(window.location.hash.slice(1));

const tokenHash = query.get('token_hash');
const invitationType = query.get('type') || legacyHash.get('type');
const legacyAccessToken = legacyHash.get('access_token');
const legacyErrorCode = legacyHash.get('error_code') || query.get('error_code');

const [
  { supabase },
  { initTheme, toggleTheme },
  { validatePasswordPair },
  { setButtonBusy },
] = await Promise.all([
  import('./supabase-client.js'),
  import('./theme.js'),
  import('./profile.js'),
  import('./access-admin.js'),
]);

const themeToggle = document.getElementById('theme-toggle');
const checking = document.getElementById('invite-checking');
const form = document.getElementById('invite-activation-form');
const invalid = document.getElementById('invite-invalid');
const invalidReason = document.getElementById('invite-invalid-reason');
const accountEmail = document.getElementById('invite-account-email');
const status = document.getElementById('invite-activation-status');

const EXPIRED_MESSAGE = 'This invitation has expired or has already been used. '
  + 'Ask an administrator to send a new one.';

syncThemeButton(initTheme());

themeToggle?.addEventListener('click', () => {
  syncThemeButton(toggleTheme());
});

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!status) return;

  const password = document.getElementById('invite-password').value;
  const confirmation = document.getElementById('invite-password-confirmation').value;
  const validation = validatePasswordPair(password, confirmation);
  if (!validation.ok) {
    showStatus(validation.reason);
    return;
  }

  const submit = form.querySelector('[type="submit"]');
  showStatus('');
  setButtonBusy(submit, true, 'Activating');
  try {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    window.location.replace('index.html');
  } catch (error) {
    showStatus(error.message || 'Unable to activate this account.');
    setButtonBusy(submit, false);
  }
});

function syncThemeButton(theme) {
  if (!themeToggle) return;
  const label = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
  themeToggle.setAttribute('aria-label', label);
  themeToggle.title = label;
}

function showStatus(message) {
  if (!status) return;
  status.textContent = message;
  status.dataset.state = message ? 'error' : '';
  status.hidden = !message;
}

function showInvalidInvitation(reason) {
  if (checking) checking.hidden = true;
  if (form) form.hidden = true;
  if (invalidReason) invalidReason.textContent = reason;
  if (invalid) invalid.hidden = false;
}

function showActivationForm(user) {
  if (checking) checking.hidden = true;
  if (accountEmail) accountEmail.textContent = user.email || 'Invited account';
  if (form) form.hidden = false;
  document.getElementById('invite-password')?.focus();
}

// The activation form is only ever shown for a session this link established.
// Accepting whatever session is already in the browser would let anyone who
// opens this page while signed in overwrite that account's password.
async function openInvitation() {
  if (invitationType !== 'invite') {
    showInvalidInvitation(legacyErrorCode
      ? EXPIRED_MESSAGE
      : 'This link is not an account invitation.');
    return;
  }

  if (tokenHash) {
    await supabase.auth.signOut({ scope: 'local' });
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: 'invite',
    });
    if (error || !data.user) {
      showInvalidInvitation(EXPIRED_MESSAGE);
      return;
    }
    showActivationForm(data.user);
    return;
  }

  if (legacyErrorCode || !legacyAccessToken) {
    showInvalidInvitation(EXPIRED_MESSAGE);
    return;
  }

  const { data, error } = await supabase.auth.getSession();
  const user = data.session?.user;
  if (error || !user) {
    showInvalidInvitation(EXPIRED_MESSAGE);
    return;
  }
  showActivationForm(user);
}

try {
  await openInvitation();
} catch {
  showInvalidInvitation('Something went wrong opening this invitation. Try the link again.');
}
