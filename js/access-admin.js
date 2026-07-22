import { formatProfileName, normalizeDepartment, normalizeName } from './profile.js';

export const ROLE_OPTIONS = Object.freeze(['admin', 'editor', 'viewer']);
export const AVAILABILITY_OPTIONS = Object.freeze(['free', 'busy', 'away']);

export function formatUserName(user) {
  return formatProfileName({
    firstName: user.first_name,
    lastName: user.last_name,
    email: user.email,
  });
}

export function sortUsers(users, currentUserId) {
  return [...users].sort((left, right) => {
    if (left.id === currentUserId) return -1;
    if (right.id === currentUserId) return 1;
    return formatUserName(left).localeCompare(formatUserName(right), undefined, {
      sensitivity: 'base',
    });
  });
}

export function canChangeRole(user, nextRole, currentUserId) {
  if (user.id === currentUserId && user.role === 'admin' && nextRole !== 'admin') {
    return { ok: false, reason: 'You cannot remove your own admin access.' };
  }
  if (!ROLE_OPTIONS.includes(nextRole)) {
    return { ok: false, reason: 'Choose a valid role.' };
  }
  return { ok: true, reason: '' };
}

export function canSetActive(user, nextActive, currentUserId) {
  if (user.id === currentUserId && nextActive === false) {
    return { ok: false, reason: 'You cannot revoke your own access.' };
  }
  return { ok: true, reason: '' };
}

export function canResendInvite(user) {
  if (user.confirmed === true) {
    return { ok: false, reason: 'This account is already confirmed.' };
  }
  return { ok: true, reason: '' };
}

export function canRemoveUser(user, currentUserId) {
  if (user.id === currentUserId) {
    return { ok: false, reason: 'You cannot remove your own account.' };
  }
  return { ok: true, reason: '' };
}

export function canInvite(email, role) {
  const cleanedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!cleanedEmail || cleanedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanedEmail)) {
    return { ok: false, reason: 'Enter a valid email address.' };
  }
  if (!ROLE_OPTIONS.includes(role)) {
    return { ok: false, reason: 'Choose a valid role.' };
  }
  return { ok: true, reason: '', email: cleanedEmail };
}

export function setButtonBusy(button, busy, busyLabel = 'Working') {
  if (!button) return;
  if (busy) {
    button.dataset.idleLabel = button.textContent.trim();
    button.textContent = busyLabel;
    button.setAttribute('aria-busy', 'true');
    button.disabled = true;
    return;
  }

  button.textContent = button.dataset.idleLabel || button.textContent;
  delete button.dataset.idleLabel;
  button.removeAttribute('aria-busy');
  button.disabled = false;
}

export async function openAccessAdmin(root) {
  if (!root) throw new Error('Access management is unavailable.');
  const { supabase } = await import('./supabase-client.js');
  const { manageInventoryUsers } = await import('./storage.js');

  const list = root.querySelector('#access-list');
  const status = root.querySelector('#access-status');
  const inviteForm = root.querySelector('#invite-form');
  if (!list || !status || !inviteForm) {
    throw new Error('Access management controls are unavailable.');
  }

  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) throw new Error('Your session could not be verified. Sign in again.');
  const currentUserId = user.id;
  let users = [];

  const setStatus = (message, state = 'neutral') => {
    status.textContent = message;
    status.dataset.state = state;
    status.hidden = !message;
  };

  const render = () => {
    list.removeAttribute('aria-busy');
    list.replaceChildren();
    for (const row of sortUsers(users, currentUserId)) {
      list.append(userCard(row, currentUserId, {
        onRoleChange: applyRole,
        onActiveChange: applyActive,
        onInviteResend: applyInviteResend,
        onProfileSave: applyProfile,
        onRemove: applyRemove,
      }));
    }
  };

  const renderLoading = () => {
    list.setAttribute('aria-busy', 'true');
    const loading = document.createElement('div');
    loading.className = 'access-list-loading';
    loading.setAttribute('role', 'status');
    loading.setAttribute('aria-label', 'Loading members');
    for (let index = 0; index < 2; index += 1) {
      const row = document.createElement('span');
      row.className = 'access-loading-row';
      row.setAttribute('aria-hidden', 'true');
      loading.append(row);
    }
    list.replaceChildren(loading);
  };

  const refresh = async () => {
    setStatus('');
    renderLoading();
    const data = await manageInventoryUsers({ action: 'list' });
    users = Array.isArray(data.users) ? data.users : [];
    setStatus(users.length ? '' : 'No users yet. Invite someone with email and role.');
    render();
  };

  const applyRole = async (target, nextRole, select) => {
    const guard = canChangeRole(target, nextRole, currentUserId);
    if (!guard.ok) {
      setStatus(guard.reason);
      select.value = target.role;
      return;
    }
    setStatus('');
    select.setAttribute('aria-busy', 'true');
    select.disabled = true;
    try {
      const data = await manageInventoryUsers({ action: 'set-role', userId: target.id, role: nextRole });
      Object.assign(target, data.profile ?? { role: nextRole });
      setStatus(`${formatUserName(target)} is now ${nextRole}.`, 'success');
      render();
    } catch (error) {
      setStatus(error.message, 'error');
      select.value = target.role;
      select.disabled = false;
      select.removeAttribute('aria-busy');
    }
  };

  const applyActive = async (target, nextActive, button) => {
    const guard = canSetActive(target, nextActive, currentUserId);
    if (!guard.ok) {
      setStatus(guard.reason);
      return;
    }
    setStatus('');
    setButtonBusy(button, true, nextActive ? 'Restoring' : 'Revoking');
    try {
      const data = await manageInventoryUsers({
        action: 'set-active',
        userId: target.id,
        is_active: nextActive,
      });
      Object.assign(target, data.profile ?? { is_active: nextActive });
      setStatus(nextActive
        ? `${formatUserName(target)} can use inventory again.`
        : `${formatUserName(target)} access revoked.`, 'success');
      render();
    } catch (error) {
      setStatus(error.message, 'error');
      setButtonBusy(button, false);
    }
  };

  const applyProfile = async (target, fields, form) => {
    setStatus('');
    const submit = form?.querySelector('[type="submit"]');
    setButtonBusy(submit, true, 'Saving');
    try {
      const data = await manageInventoryUsers({
        action: 'update-profile',
        userId: target.id,
        first_name: fields.first_name,
        last_name: fields.last_name,
        department: fields.department,
        availability: fields.availability,
      });
      Object.assign(target, data.profile ?? fields);
      setStatus(`Saved profile for ${formatUserName(target)}.`, 'success');
      render();
    } catch (error) {
      setStatus(error.message, 'error');
      if (submit) {
        setButtonBusy(submit, false);
        submit.focus();
      }
    }
  };

  const applyInviteResend = async (target, button) => {
    const guard = canResendInvite(target);
    if (!guard.ok) {
      setStatus(guard.reason);
      return;
    }
    setStatus('');
    setButtonBusy(button, true, 'Sending');
    try {
      const data = await manageInventoryUsers({
        action: 'resend-invite',
        userId: target.id,
        redirect_to: new URL('accept-invite.html', window.location.href).href,
      });
      if (data.user) Object.assign(target, data.user);
      setStatus(`New invitation sent to ${target.email}.`, 'success');
      render();
    } catch (error) {
      setStatus(error.message, 'error');
      setButtonBusy(button, false);
    }
  };

  const applyRemove = async (target, button) => {
    const guard = canRemoveUser(target, currentUserId);
    if (!guard.ok) {
      setStatus(guard.reason);
      return;
    }
    const confirmed = window.confirm(
      `Remove ${formatUserName(target)} (${target.email})? This permanently deletes the account and its directory profile.`
    );
    if (!confirmed) return;

    setStatus('');
    setButtonBusy(button, true, 'Removing');
    try {
      await manageInventoryUsers({
        action: 'remove-user',
        userId: target.id,
        confirm_email: target.email,
      });
      users = users.filter((row) => row.id !== target.id);
      setStatus(`${formatUserName(target)} removed.`, 'success');
      render();
    } catch (error) {
      setStatus(error.message, 'error');
      setButtonBusy(button, false);
    }
  };

  inviteForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const formData = new FormData(inviteForm);
    const role = String(formData.get('role') ?? 'viewer');
    const guard = canInvite(String(formData.get('email') ?? ''), role);
    if (!guard.ok) {
      setStatus(guard.reason);
      return;
    }

    const payload = {
      action: 'invite',
      email: guard.email,
      role,
      redirect_to: new URL('accept-invite.html', window.location.href).href,
      first_name: normalizeName(String(formData.get('first_name') ?? '')),
      last_name: normalizeName(String(formData.get('last_name') ?? '')),
      department: normalizeDepartment(String(formData.get('department') ?? '')),
    };

    setStatus('');
    const submit = inviteForm.querySelector('[type="submit"]');
    setButtonBusy(submit, true, 'Sending invite');
    try {
      const data = await manageInventoryUsers(payload);
      if (data.user) users = [data.user, ...users.filter((row) => row.id !== data.user.id)];
      inviteForm.reset();
      const roleSelect = inviteForm.querySelector('#invite-role');
      if (roleSelect) roleSelect.value = 'viewer';
      setStatus(`Invite sent to ${payload.email} as ${role}.`, 'success');
      render();
    } catch (error) {
      setStatus(error.message, 'error');
    } finally {
      setButtonBusy(submit, false);
    }
  });

  try {
    await refresh();
  } catch (error) {
    list.removeAttribute('aria-busy');
    list.replaceChildren();
    setStatus(error.message, 'error');
  }

  return { refresh };
}

function userCard(user, currentUserId, handlers) {
  const card = document.createElement('article');
  card.className = 'access-user';
  card.dataset.userId = user.id;
  card.dataset.active = String(user.is_active !== false);

  const header = document.createElement('div');
  header.className = 'access-user-header';

  const identity = document.createElement('div');
  identity.className = 'access-user-identity';

  const name = document.createElement('p');
  name.className = 'access-user-name';
  name.textContent = formatUserName(user);
  if (user.id === currentUserId) {
    const you = document.createElement('span');
    you.className = 'access-you-badge';
    you.textContent = 'You';
    name.append(you);
  }

  const email = document.createElement('p');
  email.className = 'access-user-email';
  email.textContent = user.email || 'No email';

  const meta = document.createElement('p');
  meta.className = 'access-user-meta';
  const activeLabel = user.is_active === false ? 'Revoked' : 'Active';
  const confirmedLabel = user.confirmed ? 'Confirmed' : 'Invite pending';
  const active = document.createElement('span');
  active.className = 'access-state';
  active.dataset.active = String(user.is_active !== false);
  active.textContent = activeLabel;
  const separator = document.createElement('span');
  separator.className = 'access-meta-separator';
  separator.textContent = '·';
  const confirmed = document.createElement('span');
  confirmed.textContent = confirmedLabel;
  meta.append(active, separator, confirmed);

  identity.append(name, email, meta);

  const controls = document.createElement('div');
  controls.className = 'access-user-controls';

  const roleSelect = document.createElement('select');
  roleSelect.className = 'access-role-select';
  roleSelect.setAttribute('aria-label', `Role for ${formatUserName(user)}`);
  for (const role of ROLE_OPTIONS) {
    const option = new Option(role.charAt(0).toUpperCase() + role.slice(1), role);
    option.selected = role === user.role;
    roleSelect.append(option);
  }
  const selfAdmin = user.id === currentUserId && user.role === 'admin';
  if (selfAdmin) {
    roleSelect.disabled = true;
    roleSelect.title = 'You cannot remove your own admin access.';
  }
  roleSelect.addEventListener('change', () => {
    handlers.onRoleChange(user, roleSelect.value, roleSelect);
  });

  const activeButton = document.createElement('button');
  activeButton.type = 'button';
  activeButton.className = user.is_active === false ? 'btn btn-secondary' : 'btn btn-danger';
  activeButton.textContent = user.is_active === false ? 'Restore access' : 'Revoke access';
  if (user.id === currentUserId) {
    activeButton.disabled = true;
    activeButton.title = 'You cannot revoke your own access.';
  }
  activeButton.addEventListener('click', () => {
    if (user.is_active === false) {
      handlers.onActiveChange(user, true, activeButton);
      return;
    }
    const confirmed = window.confirm(
      `Revoke access for ${formatUserName(user)}? They will not be able to sign in or use inventory until restored.`
    );
    if (confirmed) handlers.onActiveChange(user, false, activeButton);
  });

  controls.append(roleSelect);
  if (canResendInvite(user).ok) {
    const resendButton = document.createElement('button');
    resendButton.type = 'button';
    resendButton.className = 'btn btn-secondary access-resend-button';
    resendButton.textContent = 'Resend invite';
    resendButton.addEventListener('click', () => {
      handlers.onInviteResend(user, resendButton);
    });
    controls.append(resendButton);
  }
  controls.append(activeButton);
  header.append(identity, controls);

  const details = document.createElement('details');
  details.className = 'access-user-details';

  const summary = document.createElement('summary');
  summary.textContent = 'Edit profile';
  summary.setAttribute('aria-label', `Edit profile for ${formatUserName(user)}`);

  const form = document.createElement('form');
  form.className = 'access-user-form';
  form.append(
    profileField({ id: `access-fn-${user.id}`, name: 'first_name', label: 'First name', maxLength: 60 }),
    profileField({ id: `access-ln-${user.id}`, name: 'last_name', label: 'Last name', maxLength: 60 }),
    profileField({ id: `access-dept-${user.id}`, name: 'department', label: 'Department', maxLength: 120, autocomplete: 'organization' }),
    profileField({ id: `access-avail-${user.id}`, name: 'availability', label: 'Availability', options: AVAILABILITY_OPTIONS }),
  );
  const profileSubmit = document.createElement('button');
  profileSubmit.type = 'submit';
  profileSubmit.className = 'btn btn-secondary';
  profileSubmit.textContent = 'Save profile';
  const formActions = document.createElement('div');
  formActions.className = 'access-user-form-actions';
  formActions.append(profileSubmit);
  if (canRemoveUser(user, currentUserId).ok) {
    const removeButton = document.createElement('button');
    removeButton.type = 'button';
    removeButton.className = 'btn btn-danger access-remove-button';
    removeButton.textContent = 'Remove user';
    removeButton.addEventListener('click', () => {
      handlers.onRemove(user, removeButton);
    });
    formActions.append(removeButton);
  }
  form.append(formActions);
  const firstNameInput = form.elements.namedItem('first_name');
  const lastNameInput = form.elements.namedItem('last_name');
  const departmentInput = form.elements.namedItem('department');
  const availabilityInput = form.elements.namedItem('availability');
  if (firstNameInput) firstNameInput.value = user.first_name ?? '';
  if (lastNameInput) lastNameInput.value = user.last_name ?? '';
  if (departmentInput) departmentInput.value = user.department ?? '';
  if (availabilityInput) {
    availabilityInput.value = AVAILABILITY_OPTIONS.includes(user.availability)
      ? user.availability
      : 'free';
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    handlers.onProfileSave(user, {
      first_name: normalizeName(firstNameInput?.value ?? ''),
      last_name: normalizeName(lastNameInput?.value ?? ''),
      department: normalizeDepartment(departmentInput?.value ?? ''),
      availability: availabilityInput?.value ?? 'free',
    }, form);
  });

  details.append(summary, form);
  card.append(header, details);
  return card;
}

function profileField({ id, name, label, maxLength = null, autocomplete = 'off', options = null }) {
  const field = document.createElement('div');
  field.className = 'account-field';

  const fieldLabel = document.createElement('label');
  fieldLabel.htmlFor = id;
  fieldLabel.textContent = label;

  let control;
  if (options) {
    control = document.createElement('select');
    for (const value of options) {
      const option = new Option(value.charAt(0).toUpperCase() + value.slice(1), value);
      control.append(option);
    }
  } else {
    control = document.createElement('input');
    control.type = 'text';
    control.autocomplete = autocomplete;
    if (maxLength) control.maxLength = maxLength;
  }
  control.id = id;
  control.name = name;

  field.append(fieldLabel, control);
  return field;
}
