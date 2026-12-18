const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const CSRF_COOKIE_NAME = 'schoovanta_csrf';
const CSRF_HEADER_NAME = 'x-csrf-token';

let refreshInFlight: Promise<boolean> | null = null;

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) {
      const value = rest.join('=');
      return value ? decodeURIComponent(value) : undefined;
    }
  }
  return undefined;
}

export async function ensureCsrfToken(): Promise<string | undefined> {
  const existing = readCookie(CSRF_COOKIE_NAME);
  if (existing) return existing;

  try {
    const response = await fetch(`${API_URL}/api/v1/auth/csrf`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!response.ok) return readCookie(CSRF_COOKIE_NAME);
    const body = (await response.json()) as { data?: { csrfToken?: string } };
    return body.data?.csrfToken ?? readCookie(CSRF_COOKIE_NAME);
  } catch {
    return readCookie(CSRF_COOKIE_NAME);
  }
}

async function refreshSession(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const csrfToken = await ensureCsrfToken();
      const headers = new Headers();
      if (csrfToken) headers.set(CSRF_HEADER_NAME, csrfToken);

      const response = await fetch(`${API_URL}/api/v1/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers,
        cache: 'no-store',
      });
      return response.ok;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

function isAuthLifecyclePath(url: string): boolean {
  return (
    url.includes('/api/v1/auth/login') ||
    url.includes('/api/v1/auth/refresh') ||
    url.includes('/api/v1/auth/logout') ||
    url.includes('/api/v1/auth/csrf') ||
    url.includes('/api/v1/auth/password-reset')
  );
}

export async function apiFetch(pathOrUrl: string, init: RequestInit = {}): Promise<Response> {
  const url = pathOrUrl.startsWith('http')
    ? pathOrUrl
    : `${API_URL}/api/v1/${pathOrUrl.replace(/^\/+/, '')}`;
  const method = (init.method ?? 'GET').toUpperCase();
  const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(method);

  const buildHeaders = async () => {
    const headers = new Headers(init.headers);
    if (isMutation) {
      const csrfToken = await ensureCsrfToken();
      if (csrfToken) {
        headers.set(CSRF_HEADER_NAME, csrfToken);
      }
    }
    return headers;
  };

  const response = await fetch(url, {
    ...init,
    method,
    credentials: 'include',
    cache: init.cache ?? 'no-store',
    headers: await buildHeaders(),
  });

  if (response.status === 401 && !isAuthLifecyclePath(url)) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return fetch(url, {
        ...init,
        method,
        credentials: 'include',
        cache: init.cache ?? 'no-store',
        headers: await buildHeaders(),
      });
    }
  }

  return response;
}
