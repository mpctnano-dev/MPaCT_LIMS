const invitationType = new URLSearchParams(window.location.hash.slice(1)).get('type')
  || new URLSearchParams(window.location.search).get('type');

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
const accountEmail = document.getElementById('invite-account-email');
const status = document.getElementById('invite-activation-status');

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

function showInvalidInvitation() {
  if (checking) checking.hidden = true;
  if (form) form.hidden = true;
  if (invalid) invalid.hidden = false;
}

async function openInvitation() {
  if (invitationType !== 'invite') {
    showInvalidInvitation();
    return;
  }

  const { data, error } = await supabase.auth.getSession();
  const user = data.session?.user;
  if (error || !user) {
    showInvalidInvitation();
    return;
  }

  if (checking) checking.hidden = true;
  if (accountEmail) accountEmail.textContent = user.email || 'Invited account';
  if (form) form.hidden = false;
  document.getElementById('invite-password')?.focus();
}

try {
  await openInvitation();
} catch {
  showInvalidInvitation();
}
