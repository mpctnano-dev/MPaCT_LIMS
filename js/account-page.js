import { initTheme, toggleTheme } from './theme.js';
import {
  getSession,
  getWorkspace,
  loadInventory,
  signOut,
  updateOwnProfile,
} from './storage.js';
import { openAccessAdmin, setButtonBusy } from './access-admin.js';
import {
  formatProfileName,
  normalizeAvailability,
  normalizeDepartment,
  normalizeName,
} from './profile.js';

const authGate = document.getElementById('account-auth-gate');
const errorPanel = document.getElementById('account-error');
const accountApp = document.getElementById('account-app');
const themeToggle = document.getElementById('theme-toggle');
const signOutButton = document.getElementById('account-sign-out');
const profileForm = document.getElementById('profile-form');
const profileStatus = document.getElementById('profile-status');
const accessSection = document.getElementById('access');
const accessNavLink = document.getElementById('access-nav-link');
const pageTitle = document.getElementById('account-page-title');
const pageSummary = document.getElementById('account-page-summary');
const appointmentManagerLink = document.getElementById('appointment-manager-link');
const errorTitle = document.getElementById('account-error-title');
const sectionLinks = [...document.querySelectorAll('[data-section-link]')];

let accessControllerPromise = null;

syncThemeButton(initTheme());

themeToggle?.addEventListener('click', () => {
  syncThemeButton(toggleTheme());
});

signOutButton?.addEventListener('click', async () => {
  signOutButton.disabled = true;
  try {
    await signOut();
    window.location.href = 'index.html';
  } catch (error) {
    showError(error.message);
    signOutButton.disabled = false;
  }
});

profileForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!profileStatus) return;
  profileStatus.textContent = '';
  profileStatus.hidden = true;
  const submitButton = profileForm.querySelector('button[type="submit"]');
  setButtonBusy(submitButton, true, 'Saving');
  try {
    await updateOwnProfile({
      firstName: normalizeName(document.getElementById('profile-first-name').value),
      lastName: normalizeName(document.getElementById('profile-last-name').value),
      department: normalizeDepartment(document.getElementById('profile-department').value),
      availability: normalizeAvailability(document.getElementById('profile-availability').value),
    });
    fillProfileForm();
    profileStatus.textContent = 'Profile saved.';
    profileStatus.dataset.state = 'success';
    profileStatus.hidden = false;
  } catch (error) {
    profileStatus.textContent = error.message;
    profileStatus.dataset.state = 'error';
    profileStatus.hidden = false;
  } finally {
    setButtonBusy(submitButton, false);
  }
});

sectionLinks.forEach((link) => {
  link.addEventListener('keydown', (event) => {
    const availableLinks = sectionLinks.filter((candidate) => !candidate.hidden);
    const currentIndex = availableLinks.indexOf(link);
    if (currentIndex === -1) return;

    let nextIndex = null;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % availableLinks.length;
    if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + availableLinks.length) % availableLinks.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = availableLinks.length - 1;
    if (nextIndex === null) return;

    event.preventDefault();
    const nextLink = availableLinks[nextIndex];
    window.location.hash = nextLink.dataset.sectionLink;
    nextLink.focus();
  });
});

function showPanel(panel) {
  authGate.hidden = panel !== 'auth';
  errorPanel.hidden = panel !== 'error';
  accountApp.hidden = panel !== 'app';
}

function showError(message, title = 'Unable to open account') {
  showPanel('error');
  if (errorTitle) errorTitle.textContent = title;
  const node = document.getElementById('account-error-message');
  if (node) node.textContent = message;
}

function syncThemeButton(theme) {
  if (!themeToggle) return;
  const label = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
  themeToggle.setAttribute('aria-label', label);
  themeToggle.title = label;
}

function fillProfileForm() {
  const profile = getWorkspace()?.profile;
  if (!profile) return;
  document.getElementById('profile-first-name').value = profile.firstName ?? '';
  document.getElementById('profile-last-name').value = profile.lastName ?? '';
  document.getElementById('profile-department').value = profile.department ?? '';
  document.getElementById('profile-availability').value = normalizeAvailability(profile.availability);
  document.getElementById('profile-email').value = profile.email ?? '';
  document.getElementById('profile-role').value = profile.role
    ? `${profile.role.charAt(0).toUpperCase()}${profile.role.slice(1)}`
    : '';
  if (pageSummary) {
    const roleLabel = profile.role
      ? `${profile.role.charAt(0).toUpperCase()}${profile.role.slice(1)} access`
      : '';
    pageSummary.textContent = [profile.email, roleLabel].filter(Boolean).join(' · ')
      || formatProfileName(profile, profile.email);
  }
  document.title = 'NAU | Account';
}

async function ensureAccessAdmin() {
  if (!accessControllerPromise && accessSection) {
    accessControllerPromise = openAccessAdmin(accessSection).catch((error) => {
      accessControllerPromise = null;
      throw error;
    });
  }
  return accessControllerPromise;
}

async function syncSectionFromHash() {
  const canAccess = getWorkspace()?.capabilities.accessManage === true;
  const requested = window.location.hash.replace('#', '') || 'profile';
  if (requested === 'access' && !canAccess) {
    showError(
      'You do not have access management permission.',
      'Access management unavailable'
    );
    return;
  }

  const sectionId = requested === 'access' && canAccess ? 'access' : 'profile';
  const profileSection = document.getElementById('profile');
  const access = document.getElementById('access');

  showPanel('app');
  if (profileSection) profileSection.hidden = sectionId !== 'profile';
  if (access) access.hidden = !(canAccess && sectionId === 'access');

  sectionLinks.forEach((link) => {
    const active = link.dataset.sectionLink === sectionId;
    link.classList.toggle('active', active);
    link.setAttribute('aria-selected', String(active));
    link.tabIndex = active ? 0 : -1;
  });

  if (pageTitle) {
    pageTitle.textContent = sectionId === 'access' ? 'Access management' : 'Profile';
  }

  if (sectionId === 'access') await ensureAccessAdmin();
}

try {
  showPanel('auth');
  const session = await getSession();
  if (!session) {
    window.location.replace('index.html');
  } else {
    const workspace = await loadInventory();
    if (!workspace) {
      window.location.replace('index.html');
    } else {
      fillProfileForm();

      const canManageAccess = workspace.capabilities.accessManage === true;
      if (accessNavLink) accessNavLink.hidden = !canManageAccess;
      if (appointmentManagerLink) appointmentManagerLink.hidden = workspace.profile.role !== 'admin';

      await syncSectionFromHash();
      window.addEventListener('hashchange', () => {
        void syncSectionFromHash().catch((error) => showError(error.message));
      });
    }
  }
} catch (error) {
  showError(error.message || 'Unable to open account settings.');
}
