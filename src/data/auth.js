const apiUrl = import.meta.env.VITE_API_URL?.replace(/\/$/, '');
const authStorageKey = 'zakumbukumbu:creator-account:v1';

function emitAuthChange() {
  window.dispatchEvent(new Event('zakumbukumbu-auth-change'));
}

function readSession() {
  try {
    return JSON.parse(localStorage.getItem(authStorageKey) || 'null');
  } catch {
    localStorage.removeItem(authStorageKey);
    return null;
  }
}

function saveSession(session) {
  localStorage.setItem(authStorageKey, JSON.stringify(session));
  emitAuthChange();
}

function clearSession() {
  localStorage.removeItem(authStorageKey);
  emitAuthChange();
}

async function requestAuth(path, options = {}) {
  if (!apiUrl) throw new Error('API URL is not configured.');

  const response = await fetch(`${apiUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || 'Authentication request failed.');
  }

  if (response.status === 204) return null;

  return response.json();
}

export function getAuthSession() {
  return readSession();
}

export function getCurrentCreator() {
  return readSession()?.user || null;
}

export function authHeaders() {
  const token = readSession()?.token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function isMemorialCreator(memorial) {
  const creator = getCurrentCreator();
  return Boolean(creator?.role === 'admin' || (creator?.id && memorial?.creator_account_id === creator.id));
}

export async function registerCreatorAccount(input) {
  const session = await requestAuth('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  saveSession(session);
  return session;
}

export async function loginCreatorAccount(input) {
  const session = await requestAuth('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  saveSession(session);
  return session;
}

export async function logoutCreatorAccount() {
  try {
    if (apiUrl) {
      await requestAuth('/api/auth/logout', {
        method: 'POST',
        headers: authHeaders(),
      });
    }
  } catch {
    // Local logout should still clear the app session if the API is unavailable.
  } finally {
    clearSession();
  }
}
