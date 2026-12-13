import test from 'node:test';
import assert from 'node:assert/strict';
import {
  apiRequest,
  ApiError,
  getAuthToken,
  setAuthToken,
  setOnUnauthorizedHandler,
} from './api';

function makeJsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('deduplicated GET 401 rejection does not leak an unhandledRejection', async () => {
  const originalFetch = globalThis.fetch;
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);

  setAuthToken('stale-token-1234567890');
  setOnUnauthorizedHandler(null);

  globalThis.fetch = (async () =>
    makeJsonResponse(401, {
      error: 'Session expired or invalid. Please sign in again.',
    })) as typeof fetch;

  try {
    await assert.rejects(
      () => apiRequest('/api/admin/dashboard'),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 401 &&
        err.message === 'Session expired or invalid. Please sign in again.'
    );

    // Yield to the event loop so any floating unhandledRejection would fire
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(unhandled.length, 0, 'Expected zero unhandled promise rejections');
  } finally {
    process.off('unhandledRejection', onUnhandled);
    globalThis.fetch = originalFetch;
    setAuthToken(null);
    setOnUnauthorizedHandler(null);
  }
});

test('concurrent 401 responses invoke onUnauthorizedHandler exactly once and clear authToken', async () => {
  const originalFetch = globalThis.fetch;
  const unauthorizedMessages: string[] = [];

  setAuthToken('expired-session-token-9999');
  setOnUnauthorizedHandler((msg) => {
    unauthorizedMessages.push(msg);
  });

  globalThis.fetch = (async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    return makeJsonResponse(401, {
      error: 'Session expired or invalid. Please sign in again.',
    });
  }) as typeof fetch;

  try {
    const results = await Promise.allSettled([
      apiRequest('/api/admin/settings'),
      apiRequest('/api/admin/activity-logs?limit=10'),
      apiRequest('/api/admin/password-requests'),
    ]);

    assert.equal(results.every((r) => r.status === 'rejected'), true);
    assert.equal(getAuthToken(), null);
    assert.deepEqual(unauthorizedMessages, [
      'Session expired or invalid. Please sign in again.',
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    setAuthToken(null);
    setOnUnauthorizedHandler(null);
  }
});

test('401 on public login endpoint does not invoke onUnauthorizedHandler', async () => {
  const originalFetch = globalThis.fetch;
  let called = 0;

  setAuthToken('some-token-before-login');
  setOnUnauthorizedHandler(() => {
    called++;
  });

  globalThis.fetch = (async () =>
    makeJsonResponse(401, {
      error: 'Invalid credentials.',
    })) as typeof fetch;

  try {
    await assert.rejects(
      () =>
        apiRequest('/api/auth/login', {
          method: 'POST',
          body: { portal: 'admin', identifier: 'admin', password: 'wrong' },
        }),
      (err: unknown) => err instanceof ApiError && err.status === 401
    );

    assert.equal(called, 0);
    assert.equal(getAuthToken(), 'some-token-before-login');
  } finally {
    globalThis.fetch = originalFetch;
    setAuthToken(null);
    setOnUnauthorizedHandler(null);
  }
});

test('late 401 from an older token does not expire a newly established session', async () => {
  const originalFetch = globalThis.fetch;
  let unauthorizedCalls = 0;

  setAuthToken('old-token-aaaa');
  setOnUnauthorizedHandler(() => {
    unauthorizedCalls++;
  });

  globalThis.fetch = (async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
    return makeJsonResponse(401, {
      error: 'Session expired or invalid. Please sign in again.',
    });
  }) as typeof fetch;

  try {
    const reqPromise = apiRequest('/api/admin/dashboard');
    // Simulate user re-authenticating before the old request finishes
    setAuthToken('fresh-token-bbbb');

    await assert.rejects(
      () => reqPromise,
      (err: unknown) => err instanceof ApiError && err.status === 401
    );

    assert.equal(unauthorizedCalls, 0);
    assert.equal(getAuthToken(), 'fresh-token-bbbb');
  } finally {
    globalThis.fetch = originalFetch;
    setAuthToken(null);
    setOnUnauthorizedHandler(null);
  }
});

test('GET deduplication shares in-flight requests and cleans up after failure', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;

  setAuthToken('valid-token-cccc');
  setOnUnauthorizedHandler(null);

  globalThis.fetch = (async () => {
    fetchCount++;
    await new Promise((resolve) => setTimeout(resolve, 10));
    if (fetchCount === 1) {
      return makeJsonResponse(500, { error: 'Temporary failure' });
    }
    return makeJsonResponse(200, { ok: true, attempt: fetchCount });
  }) as typeof fetch;

  try {
    const [r1, r2] = await Promise.allSettled([
      apiRequest('/api/admin/subjects', { maxRetries: 0 }),
      apiRequest('/api/admin/subjects', { maxRetries: 0 }),
    ]);

    assert.equal(r1.status, 'rejected');
    assert.equal(r2.status, 'rejected');
    assert.equal(fetchCount, 1, 'Concurrent identical GETs should share one fetch');

    const fresh = await apiRequest<{ ok: boolean; attempt: number }>(
      '/api/admin/subjects',
      { maxRetries: 0 }
    );
    assert.deepEqual(fresh, { ok: true, attempt: 2 });
    assert.equal(fetchCount, 2, 'Dedupe cache must clear after failure');
  } finally {
    globalThis.fetch = originalFetch;
    setAuthToken(null);
    setOnUnauthorizedHandler(null);
  }
});
