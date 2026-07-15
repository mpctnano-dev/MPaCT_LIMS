import { supabase } from './supabase-client.js';
import { recordId, validateWorkspace } from './workspace-contract.js';

const THEME_KEY = 'nau_inventory_theme';

let workspace = null;
let recordMaps = emptyRecordMaps();

export async function getSession() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw publicDatabaseError('Unable to read the current session', error);
  return data.session;
}

export async function signIn(email, password) {
  if (typeof email !== 'string' || typeof password !== 'string') {
    throw new Error('Email and password are required.');
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });

  if (error) {
    logDatabaseFailure('sign-in', error);
    throw new Error(error.status === 400 ? 'Email or password is incorrect.' : 'Sign-in is unavailable. Try again.');
  }
  return data.session;
}

export async function signOut() {
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) throw publicDatabaseError('Unable to sign out', error);
  clearInventoryCache();
}

export function subscribeToAuthChanges(callback) {
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    callback(event, session);
  });
  return () => data.subscription.unsubscribe();
}

export async function loadInventory() {
  const session = await getSession();
  if (!session) {
    clearInventoryCache();
    return null;
  }

  const { data, error } = await supabase.rpc('get_inventory_workspace_v1');
  if (error) {
    throw publicDatabaseError(
      'Unable to load inventory. Confirm that this account has inventory access',
      error
    );
  }

  workspace = validateWorkspace(data);
  recordMaps = buildRecordMaps(workspace.records);
  return workspace;
}

export function getWorkspace() {
  return workspace;
}

export function getRecords(category) {
  return workspace?.records[category] ?? [];
}

export function getRecord(category, id) {
  return recordMaps[category]?.get(String(id)) ?? null;
}

export function getTheme() {
  return localStorage.getItem(THEME_KEY);
}

export function setTheme(theme) {
  localStorage.setItem(THEME_KEY, theme);
}

function buildRecordMaps(records) {
  return Object.fromEntries(
    Object.entries(records).map(([category, rows]) => [
      category,
      new Map(rows.map((record) => [recordId(category, record), record])),
    ])
  );
}

function emptyRecordMaps() {
  return { equipment: new Map(), accessory: new Map(), consumable: new Map() };
}

function clearInventoryCache() {
  workspace = null;
  recordMaps = emptyRecordMaps();
}

function publicDatabaseError(action, error) {
  logDatabaseFailure(action, error);
  return new Error(`${action}. Try again.`);
}

function logDatabaseFailure(action, error) {
  console.error(action, {
    code: error?.code ?? null,
    status: error?.status ?? null,
  });
}
