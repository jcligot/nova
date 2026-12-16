import { runtimeConfig } from './runtime-config';
import { userManager } from './user-manager';

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;
  constructor(message: string, status: number, body: unknown = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

async function getCurrentAccessToken(): Promise<string | null> {
  const user = await userManager.getUser();
  if (!user || user.expired) return user?.access_token ?? null;
  return user.access_token ?? null;
}

async function attemptSilentRefresh(): Promise<string | null> {
  try {
    const renewed = await userManager.signinSilent();
    return renewed?.access_token ?? null;
  } catch {
    return null;
  }
}

async function readErrorBody(res: Response): Promise<{ message: string; body: unknown }> {
  const text = await res.text();
  if (!text) return { message: res.statusText || 'API error', body: null };
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && 'message' in parsed) {
      const msg = (parsed as { message?: unknown }).message;
      return { message: typeof msg === 'string' ? msg : res.statusText, body: parsed };
    }
    return { message: res.statusText || 'API error', body: parsed };
  } catch {
    return { message: text, body: text };
  }
}

interface ApiFetchOptions extends RequestInit {
  /** When true, skip the silent renew + retry on 401. */
  noRetryOn401?: boolean;
}

/**
 * Generic JSON fetch wrapper used by every resource module.
 *
 * - Injects the current OIDC access token as `Authorization: Bearer …`.
 * - On 401, attempts ONE silent token renewal and retries the request.
 * - Throws `ApiError` on any non-2xx response, preserving the status code
 *   and the parsed response body.
 *
 * The wrapper is provider-agnostic by design: it never inspects token
 * shape or talks to the IdP directly; it delegates to the singleton
 * `UserManager` which honours the runtime configuration.
 */
export async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const url = `${runtimeConfig.apiBaseUrl}${path.startsWith('/') ? path : `/${path}`}`;
  const headers = new Headers(options.headers);
  // `FormData` is excluded on purpose: the browser must set `Content-Type`
  // itself so that it can append the multipart boundary. Forcing
  // `application/json` here would make every file upload unparseable server-side.
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (
    !headers.has('Content-Type') &&
    !isFormData &&
    options.body !== undefined &&
    options.body !== null
  ) {
    headers.set('Content-Type', 'application/json');
  }

  let token = await getCurrentAccessToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  let response = await fetch(url, { ...options, headers });

  if (response.status === 401 && !options.noRetryOn401) {
    token = await attemptSilentRefresh();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
      response = await fetch(url, { ...options, headers });
    }
  }

  if (response.status === 204) {
    return undefined as T;
  }

  if (!response.ok) {
    const { message, body } = await readErrorBody(response);
    throw new ApiError(message, response.status, body);
  }

  // Some endpoints (e.g. DELETE) return an empty body with 200 OK.
  const text = await response.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError('Invalid JSON returned by the API', response.status, text);
  }
}

/**
 * Same contract as `apiFetch`, but returns the raw body as a `Blob`.
 *
 * Needed for authenticated downloads (the import error report): a plain
 * `<a href>` cannot carry the `Authorization` header, so the file has to be
 * fetched here and handed to the browser as an object URL.
 */
export async function apiFetchBlob(
  path: string,
  options: ApiFetchOptions = {},
): Promise<Blob> {
  const url = `${runtimeConfig.apiBaseUrl}${path.startsWith('/') ? path : `/${path}`}`;
  const headers = new Headers(options.headers);

  let token = await getCurrentAccessToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  let response = await fetch(url, { ...options, headers });

  if (response.status === 401 && !options.noRetryOn401) {
    token = await attemptSilentRefresh();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
      response = await fetch(url, { ...options, headers });
    }
  }

  if (!response.ok) {
    const { message, body } = await readErrorBody(response);
    throw new ApiError(message, response.status, body);
  }

  return response.blob();
}
