// In-memory Bearer token store (never persisted to localStorage/sessionStorage)
let authToken: string | null = null;
// Super Admin inspected workspace override (never persisted; ignored/rejected by backend for non-Super-Admins)
let workspaceAdminId: number | null = null;

// Global handler invoked once when an active session receives HTTP 401
export type UnauthorizedHandler = (message: string) => void;
let onUnauthorizedHandler: UnauthorizedHandler | null = null;

// In-flight GET request deduplication map (prevents duplicate concurrent fetches)
const inFlightGets = new Map<string, Promise<any>>();

const PUBLIC_AUTH_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/admin-claim',
  '/api/auth/google-admin',
  '/api/auth/forgot-password',
  '/api/auth/admin-status',
]);

function isPublicAuthEndpoint(url: string): boolean {
  try {
    const pathname = url.startsWith('http://') || url.startsWith('https://')
      ? new URL(url).pathname
      : url.split('?')[0];
    return PUBLIC_AUTH_PATHS.has(pathname);
  } catch {
    return false;
  }
}

export function setOnUnauthorizedHandler(handler: UnauthorizedHandler | null) {
  onUnauthorizedHandler = handler;
}

export function setAuthToken(token: string | null) {
  authToken = token;
  if (!token) {
    workspaceAdminId = null;
    inFlightGets.clear();
  }
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setWorkspaceAdminId(adminId: number | null) {
  const normalized =
    adminId !== null && Number.isInteger(adminId) && adminId > 0 ? adminId : null;
  if (workspaceAdminId !== normalized) {
    workspaceAdminId = normalized;
    inFlightGets.clear();
  }
}

export function getWorkspaceAdminId(): number | null {
  return workspaceAdminId;
}

export class ApiError extends Error {
  status: number;
  retryable: boolean;

  constructor(message: string, status: number, retryable = false) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryable = retryable;
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504;
}

export async function apiRequest<T = any>(
  url: string,
  options: {
    method?: string;
    body?: any;
    isFormData?: boolean;
    timeoutMs?: number;
    maxRetries?: number;
    dedupe?: boolean;
  } = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const isGet = method === 'GET';
  const shouldDedupe = options.dedupe ?? isGet;
  const dedupeKey = shouldDedupe
    ? `${url}::${authToken ? authToken.slice(-16) : 'anon'}::ws:${workspaceAdminId ?? 'self'}`
    : '';

  if (shouldDedupe && inFlightGets.has(dedupeKey)) {
    return inFlightGets.get(dedupeKey) as Promise<T>;
  }

  const isFormData =
    Boolean(options.isFormData) ||
    (typeof FormData !== 'undefined' && options.body instanceof FormData);

  const maxRetries =
    options.maxRetries ??
    (isFormData ? 0 : isGet || method === 'PUT' ? 3 : 2);
  const timeoutMs = options.timeoutMs ?? (isFormData ? 90_000 : 18_000);

  const execute = async (): Promise<T> => {
    let attempt = 0;

    while (true) {
      const requestToken = authToken;
      const activeWorkspaceId = workspaceAdminId;
      const headers: Record<string, string> = {};
      if (requestToken) {
        headers['Authorization'] = `Bearer ${requestToken}`;
        if (activeWorkspaceId !== null && !isPublicAuthEndpoint(url)) {
          headers['X-Workspace-Admin-Id'] = String(activeWorkspaceId);
        }
      }
      if (!isFormData && options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }

      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const res = await fetch(url, {
          method,
          headers,
          signal: controller.signal,
          body:
            options.body === undefined
              ? undefined
              : isFormData
              ? options.body
              : JSON.stringify(options.body),
        });
        clearTimeout(timeoutHandle);

        const text = await res.text();
        let data: any = {};
        try {
          data = text ? JSON.parse(text) : {};
        } catch {
          data = { error: text || `Request failed (${res.status})` };
        }

        if (!res.ok) {
          const retryable = isRetryableStatus(res.status) || Boolean(data?.retryable);
          if (retryable && attempt < maxRetries) {
            attempt++;
            const retryAfterHeader = Number(res.headers.get('Retry-After') || 0);
            const baseBackoff =
              retryAfterHeader > 0
                ? retryAfterHeader * 1000
                : Math.min(4000, 250 * Math.pow(2, attempt - 1));
            const jitter = Math.floor(Math.random() * 200);
            await sleep(baseBackoff + jitter);
            continue;
          }

          const message =
            data?.error || `Request failed with status ${res.status}`;

          // Gracefully expire active client sessions once when the server rejects a stale Bearer token
          if (res.status === 401 && requestToken && !isPublicAuthEndpoint(url)) {
            if (authToken === requestToken) {
              authToken = null;
              inFlightGets.clear();
              onUnauthorizedHandler?.(message);
            }
          }

          throw new ApiError(message, res.status, retryable);
        }

        return data as T;
      } catch (err: any) {
        clearTimeout(timeoutHandle);
        const isAbort = err?.name === 'AbortError';
        const isNetwork = err instanceof TypeError || isAbort;

        if (isNetwork && attempt < maxRetries) {
          attempt++;
          const backoff = Math.min(4000, 300 * Math.pow(2, attempt - 1)) + Math.floor(Math.random() * 200);
          await sleep(backoff);
          continue;
        }

        if (err instanceof ApiError) throw err;
        if (isAbort) {
          throw new ApiError(
            'The server took too long to respond. Please check your connection and retry.',
            504,
            true
          );
        }
        throw new ApiError(
          err?.message || 'Unable to reach the server. Please retry shortly.',
          0,
          true
        );
      }
    }
  };

  // Clean up deduplication inside a single promise chain so rejecting GETs never leak an unhandled derived promise
  let currentPromise: Promise<T> | undefined;
  const promise = (async (): Promise<T> => {
    try {
      return await execute();
    } finally {
      if (
        shouldDedupe &&
        currentPromise &&
        inFlightGets.get(dedupeKey) === currentPromise
      ) {
        inFlightGets.delete(dedupeKey);
      }
    }
  })();
  currentPromise = promise;

  if (shouldDedupe) {
    inFlightGets.set(dedupeKey, promise);
  }
  return promise;
}
