export const AVAILABILITY_OPTIONS = Object.freeze(['free', 'busy', 'away']);
export const INVITE_PASSWORD_MIN_LENGTH = 8;

export function normalizeName(value, maxLength = 60) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

export function normalizeDepartment(value) {
  return normalizeName(value, 120);
}

export function normalizeAvailability(value) {
  if (typeof value !== 'string') return 'free';
  const cleaned = value.trim().toLowerCase();
  return AVAILABILITY_OPTIONS.includes(cleaned) ? cleaned : 'free';
}

export function emailLocalLabel(email) {
  const localPart = String(email ?? '').split('@')[0] ?? '';
  if (!localPart) return '';
  return localPart
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function formatProfileName(profile, fallbackEmail = '') {
  const name = `${profile?.firstName ?? profile?.first_name ?? ''} ${profile?.lastName ?? profile?.last_name ?? ''}`.trim();
  if (name) return name;
  const email = profile?.email || fallbackEmail || '';
  return emailLocalLabel(email) || email || 'Account';
}

export function profileInitials(profile, fallbackEmail = '') {
  const first = (profile?.firstName ?? profile?.first_name ?? '').trim();
  const last = (profile?.lastName ?? profile?.last_name ?? '').trim();
  if (first || last) {
    return `${first.charAt(0)}${last.charAt(0) || first.charAt(1) || ''}`.toUpperCase() || '?';
  }
  const email = profile?.email || fallbackEmail;
  const localPart = String(email).split('@')[0] ?? '';
  const parts = localPart.split(/[._-]+/).filter(Boolean);
  const initials = parts.slice(0, 2).map((part) => part.charAt(0)).join('');
  return (initials || localPart.charAt(0) || '?').toUpperCase();
}

export function availabilityLabel(value) {
  const cleaned = normalizeAvailability(value);
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function validatePasswordPair(password, confirmation) {
  if (typeof password !== 'string' || password.length < INVITE_PASSWORD_MIN_LENGTH) {
    return { ok: false, reason: `Use at least ${INVITE_PASSWORD_MIN_LENGTH} characters.` };
  }
  if (password !== confirmation) {
    return { ok: false, reason: 'Passwords do not match.' };
  }
  return { ok: true, reason: '' };
}
