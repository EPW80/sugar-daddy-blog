import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import worker from '../worker/index.js';
import { createNewsletterFixture } from './newsletter-fixture.mjs';

const origin = 'https://publication.test';
const endpoint = `${origin}/api/newsletter/subscribe`;
const healthEndpoint = `${origin}/api/newsletter/health`;
const {
  runtime,
  contacts,
  providerRequests,
  memberRequests,
  migrate,
  setProviderFailure,
  setLookupFailure,
  setPatchFailure,
  setMemberStatus,
  setInvalidEmail,
} = createNewsletterFixture();
let database;
let ipCounter = 0;

before(async () => {
  database = await migrate();
});
after(() => runtime.dispose());

function submit(email, { ip = `198.51.100.${++ipCounter}`, standalone = false, ...extra } = {}) {
  return runtime.dispatchFetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
    body: JSON.stringify({
      email,
      source: standalone ? 'inner-circle-page' : 'homepage-popup',
      page: standalone ? '/inner-circle/' : '/',
      ...extra,
    }),
  });
}

test('new and existing pending contacts receive the same acceptance response', async () => {
  const first = await submit(' First@Example.test ');
  assert.equal(first.status, 202);
  const firstBody = await first.json();
  assert.deepEqual(firstBody, { ok: true });

  const duplicate = await submit('first@example.test', { standalone: true });
  assert.equal(duplicate.status, 202);
  assert.deepEqual(await duplicate.json(), firstBody);

  const stored = contacts.get('first@example.test');
  assert.equal(stored.status, 'pending');
  assert.ok(!Number.isNaN(Date.parse(stored.timestamp_signup)));
  assert.deepEqual(stored.merge_fields, {
    SDSOURCE: 'homepage-popup',
    SDCONSENT: 'inner-circle-v1',
  });
});

test('a subscribed duplicate is accepted without a resubscribe patch', async () => {
  await submit('subscribed@example.test');
  setMemberStatus('subscribed@example.test', 'subscribed');
  const before = memberRequests.length;
  const response = await submit('subscribed@example.test');
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(
    memberRequests.slice(before).map(({ method }) => method),
    ['POST', 'GET'],
  );
});

test('an unsubscribed contact is opted back in and keeps the original attribution', async () => {
  await submit('returning@example.test');
  setMemberStatus('returning@example.test', 'unsubscribed');
  const beforeProviders = providerRequests.length;
  const beforeMembers = memberRequests.length;

  const response = await submit('returning@example.test');
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(providerRequests.length, beforeProviders + 1);
  assert.deepEqual(
    memberRequests.slice(beforeMembers).map(({ method }) => method),
    ['POST', 'GET', 'PATCH'],
  );
  assert.equal(contacts.get('returning@example.test').status, 'pending');
  assert.equal(contacts.get('returning@example.test').merge_fields.SDSOURCE, 'homepage-popup');
});

test('an unmailable contact gets a truthful resubscribe message, not success', async () => {
  await submit('archived@example.test');
  setMemberStatus('archived@example.test', 'archived');
  const response = await submit('archived@example.test');
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: 'Resubscribe required',
    code: 'resubscribe_required',
  });
});

test('invalid requests, malformed bodies and unsupported routes stay out of the provider', async () => {
  const before = providerRequests.length;
  assert.equal((await submit('bad')).status, 422);
  assert.equal((await submit('reader@example.test', { page: '/x/' })).status, 422);
  assert.equal((await submit('reader@example.test', { website: 'filled' })).status, 400);
  assert.equal((await submit('reader@example.test', { padding: 'x'.repeat(2048) })).status, 422);

  const nullBody = await runtime.dispatchFetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.200' },
    body: 'null',
  });
  assert.equal(nullBody.status, 422);

  const noIp = await worker.fetch(
    new Request(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'reader@example.test', source: 'homepage-popup', page: '/' }),
    }),
    { SIGNUP_ENABLED: 'true' },
  );
  assert.equal(noIp.status, 503);
  assert.equal((await noIp.json()).code, 'unavailable');

  assert.equal((await runtime.dispatchFetch(endpoint)).status, 405);
  const unknown = await runtime.dispatchFetch(`${origin}/api/missing`);
  assert.equal(unknown.status, 404);
  assert.deepEqual(await unknown.json(), { error: 'Not found' });
  assert.equal(providerRequests.length, before);
});

test('a provider-side invalid address is a validation error, not a server failure', async () => {
  setInvalidEmail('provider-reject@example.test');
  const response = await submit('provider-reject@example.test');
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { error: 'Invalid signup' });
});

test('concurrent requests enforce the shared email limit and store only hashed identifiers', async () => {
  const email = 'race@example.test';
  const responses = await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      submit(email, { ip: `192.0.2.${index + 20}`, standalone: true }),
    ),
  );
  assert.deepEqual(
    responses.map(({ status }) => status).sort(),
    [202, 202, 202, 429, 429, 429, 429, 429],
  );
  assert.equal(contacts.get(email).merge_fields.SDSOURCE, 'inner-circle-page');
  for (const response of responses.filter(({ status }) => status === 429)) {
    const seconds = Number(response.headers.get('Retry-After'));
    assert.ok(seconds > 0 && seconds <= 3600);
  }
  const { results } = await database.prepare('SELECT key FROM signup_limits').all();
  assert.ok(results.length > 0);
  for (const { key } of results) assert.match(key, /^[a-f0-9]{64}$/);
});

test('IP limit applies across unique emails and expired windows do not block new ones', async () => {
  const ip = '192.0.2.40';
  const responses = await Promise.all(
    Array.from({ length: 11 }, (_, index) => submit(`limit${index}@example.test`, { ip })),
  );
  assert.equal(responses.filter(({ status }) => status === 202).length, 10);
  assert.equal(responses.filter(({ status }) => status === 429).length, 1);
  await database.prepare('UPDATE signup_limits SET expires_at = 0').run();
  assert.equal((await submit('limit0@example.test', { ip })).status, 202);
});

test('an email-limited request refunds its IP attempt and stays out of the provider', async () => {
  const email = 'refund@example.test';
  const ip = '192.0.2.60';
  for (let attempt = 0; attempt < 3; attempt += 1)
    assert.equal((await submit(email, { ip: `192.0.2.${61 + attempt}` })).status, 202);

  const attempts = database.prepare(
    'SELECT key, expires_at, attempts FROM signup_limits WHERE attempts > 0 ORDER BY key, expires_at',
  );
  const { results: before } = await attempts.all();
  const beforeRequests = memberRequests.length;
  const rejected = await submit(email, { ip });
  assert.equal(rejected.status, 429);
  const seconds = Number(rejected.headers.get('Retry-After'));
  assert.ok(seconds > 0 && seconds <= 3600);
  assert.equal(memberRequests.length, beforeRequests);
  assert.deepEqual((await attempts.all()).results, before);
  assert.equal((await submit('fresh@example.test', { ip })).status, 202);
});

test('a failed IP refund preserves the email-limit response and records the failure', async (t) => {
  t.mock.method(Date, 'now', () => 3_601_000);
  const log = t.mock.method(console, 'error', () => {});
  const provider = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Unexpected provider request');
  });
  const refundWrite = t.mock.fn(async () => {
    throw new Error('D1 unavailable');
  });
  const reservations = [{ attempts: 1 }, null];
  const request = new Request(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.90' },
    body: JSON.stringify({
      email: 'refund-error@example.test',
      source: 'homepage-popup',
      page: '/',
    }),
  });
  const response = await worker.fetch(request, {
    SIGNUP_ENABLED: 'true',
    SIGNUP_LIMIT_KEY: 'local-test-key',
    MAILCHIMP_API_KEY: 'local-test-token',
    MAILCHIMP_SERVER: 'us1',
    MAILCHIMP_AUDIENCE_ID: 'audience',
    CONSENT_VERSION: 'inner-circle-v1',
    SIGNUP_LIMITS: {
      prepare() {
        return {
          bind() {
            return { first: async () => reservations.shift(), run: refundWrite };
          },
        };
      },
    },
  });

  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '3599');
  assert.equal((await response.json()).code, 'rate_limited');
  assert.equal(refundWrite.mock.callCount(), 1);
  assert.equal(provider.mock.callCount(), 0);
  assert.equal(log.mock.callCount(), 1);
  const [event, details] = log.mock.calls[0].arguments;
  assert.equal(event, 'newsletter_signup');
  assert.equal(details.outcome, 'ip_refund_error');
  assert.equal(details.requestId, response.headers.get('X-Request-Id'));
});

test('transient provider failures are refunded and remain retryable', async () => {
  const ip = '192.0.2.50';
  setProviderFailure(true);
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await submit('retry@example.test', { ip });
      assert.equal(response.status, 503);
      assert.equal((await response.json()).code, 'provider_unavailable');
    }
  } finally {
    setProviderFailure(false);
  }
  const success = await submit('retry@example.test', { ip });
  assert.equal(success.status, 202);
  assert.deepEqual(await success.json(), { ok: true });
});

test('a failed member lookup is refunded and a later request can succeed', async () => {
  await submit('lookup@example.test');
  setMemberStatus('lookup@example.test', 'unsubscribed');
  setLookupFailure(true);
  try {
    const failed = await submit('lookup@example.test');
    assert.equal(failed.status, 503);
    assert.equal((await failed.json()).code, 'provider_unavailable');
  } finally {
    setLookupFailure(false);
  }
  const success = await submit('lookup@example.test');
  assert.equal(success.status, 202);
  assert.equal(contacts.get('lookup@example.test').status, 'pending');
});

test('a failed resubscribe is refunded and remains retryable', async () => {
  await submit('patch@example.test');
  setMemberStatus('patch@example.test', 'unsubscribed');
  setPatchFailure(true);
  try {
    const failed = await submit('patch@example.test');
    assert.equal(failed.status, 503);
  } finally {
    setPatchFailure(false);
  }
  const success = await submit('patch@example.test');
  assert.equal(success.status, 202);
  assert.equal(contacts.get('patch@example.test').status, 'pending');
});

test('the health endpoint reports readiness without submitting an address', async () => {
  const response = await runtime.dispatchFetch(healthEndpoint);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    signup: true,
    checks: { d1: true, provider: true },
  });
  const post = await runtime.dispatchFetch(healthEndpoint, { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('Allow'), 'GET');
});

test('health stays available when signup is disabled and fails when enabled but misconfigured', async () => {
  const disabled = createNewsletterFixture({ env: { SIGNUP_ENABLED: 'false' } });
  const broken = createNewsletterFixture({ env: { MAILCHIMP_API_KEY: '' } });
  try {
    const disabledResponse = await disabled.runtime.dispatchFetch(healthEndpoint);
    assert.equal(disabledResponse.status, 200);
    assert.equal((await disabledResponse.json()).signup, false);

    const brokenResponse = await broken.runtime.dispatchFetch(healthEndpoint);
    assert.equal(brokenResponse.status, 503);
    const brokenBody = await brokenResponse.json();
    assert.equal(brokenBody.ok, false);
    assert.equal(brokenBody.checks.provider, false);
  } finally {
    await disabled.runtime.dispose();
    await broken.runtime.dispose();
  }
});

test('scheduled cleanup is guarded, reported and failure-tolerant', async () => {
  const statements = [];
  const env = {
    SIGNUP_ENABLED: 'true',
    SIGNUP_LIMITS: {
      prepare(sql) {
        return {
          bind(value) {
            statements.push({ sql, value });
            return { run: async () => {} };
          },
        };
      },
    },
  };
  await worker.scheduled({}, env);
  assert.match(statements[0].sql, /DELETE FROM signup_limits/);
  assert.equal(typeof statements[0].value, 'number');

  const before = statements.length;
  await worker.scheduled({}, { SIGNUP_ENABLED: 'false', SIGNUP_LIMITS: env.SIGNUP_LIMITS });
  assert.equal(statements.length, before);
  await worker.scheduled({}, { SIGNUP_ENABLED: 'true', SIGNUP_LIMITS: null });

  const failing = {
    prepare() {
      return {
        bind() {
          return {
            run: async () => {
              throw new Error('D1 down');
            },
          };
        },
      };
    },
  };
  await worker.scheduled({}, { SIGNUP_ENABLED: 'true', SIGNUP_LIMITS: failing });
});

test('configuration and D1 failures return a retryable 503, not a crash', async () => {
  const request = () =>
    new Request(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.90' },
      body: JSON.stringify({ email: 'dbfail@example.test', source: 'homepage-popup', page: '/' }),
    });

  const disabled = await worker.fetch(request(), { SIGNUP_ENABLED: 'false' });
  assert.equal(disabled.status, 503);
  assert.equal((await disabled.json()).code, 'disabled');

  const incomplete = await worker.fetch(request(), {
    SIGNUP_ENABLED: 'true',
    SIGNUP_LIMITS: { prepare: () => ({}) },
  });
  assert.equal(incomplete.status, 503);
  assert.equal((await incomplete.json()).code, 'disabled');

  const d1Failure = await worker.fetch(request(), {
    SIGNUP_ENABLED: 'true',
    SIGNUP_LIMIT_KEY: 'local-test-key',
    MAILCHIMP_API_KEY: 'local-test-token',
    MAILCHIMP_SERVER: 'us1',
    MAILCHIMP_AUDIENCE_ID: 'audience',
    CONSENT_VERSION: 'inner-circle-v1',
    SIGNUP_LIMITS: {
      prepare() {
        throw new Error('D1 down');
      },
    },
  });
  assert.equal(d1Failure.status, 503);
  assert.equal((await d1Failure.json()).code, 'provider_unavailable');
});

test('the canonical signup redirect preserves the query', async () => {
  const url = `${origin}/inner-circle?from=review`;
  const response = await runtime.dispatchFetch(url, { redirect: 'manual' });
  assert.equal(response.status, 308);
  assert.equal(response.headers.get('Location'), `${origin}/inner-circle/?from=review`);
});
