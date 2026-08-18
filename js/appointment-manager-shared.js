import { initTheme, toggleTheme } from './theme.js';
import { element } from './record-fields.js';
import { getSession, signOut } from './storage.js';
import { gateStatusLabel, statusLabel } from './appointment-model.js';

export async function initializeManagerShell(activeView) {
  const themeToggle = document.getElementById('theme-toggle');
  const signOutButton = document.getElementById('manager-sign-out');

  syncThemeButton(themeToggle, initTheme());
  themeToggle?.addEventListener('click', () => syncThemeButton(themeToggle, toggleTheme()));
  signOutButton?.addEventListener('click', async () => {
    signOutButton.disabled = true;
    try {
      await signOut();
      window.location.href = 'index.html';
    } catch (error) {
      signOutButton.disabled = false;
      showManagerError(error.message);
    }
  });

  for (const link of document.querySelectorAll('[data-manager-view]')) {
    if (link.dataset.managerView === activeView) link.setAttribute('aria-current', 'page');
  }

  const session = await getSession();
  if (!session) {
    window.location.replace('index.html');
    return null;
  }
  return session;
}

export function showManagerApp() {
  document.getElementById('manager-gate').hidden = true;
  document.getElementById('manager-error').hidden = true;
  document.getElementById('manager-app').hidden = false;
}

export function showManagerError(message) {
  document.getElementById('manager-gate').hidden = true;
  document.getElementById('manager-app').hidden = true;
  document.getElementById('manager-error').hidden = false;
  document.getElementById('manager-error-message').textContent = message;
}

export function createStatusBadge(status) {
  const badge = element('span', 'appointment-status', statusLabel(status));
  badge.dataset.status = status;
  return badge;
}

export function createReadinessBadge(label, status) {
  const badge = element('span', 'readiness-badge');
  badge.dataset.status = status;
  badge.title = `${label}: ${gateStatusLabel(status)}`;
  badge.append(
    element('span', 'readiness-badge-label', label),
    element('span', 'readiness-badge-value', gateStatusLabel(status))
  );
  return badge;
}

export function requestHref(appointmentRequestId) {
  return `appointment-request.html?id=${encodeURIComponent(appointmentRequestId)}`;
}

export function setManagerStatus(message, tone = '') {
  const status = document.getElementById('manager-status');
  if (!status) return;
  status.textContent = message;
  status.dataset.tone = tone;
}

function syncThemeButton(button, theme) {
  if (!button) return;
  button.dataset.theme = theme;
  button.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
}
