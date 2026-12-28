const signupPath = '/api/newsletter/subscribe';
const healthPath = '/api/newsletter/health';
const signupPages = {
  'homepage-popup': '/',
  'inner-circle-page': '/inner-circle/',
};
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u;

function reply(status, body, headers) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

async function readSignup(request) {
  if (
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
  )
    return null;

  const reader = request.body?.getReader();
  if (!reader) return null;

  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2048) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function counterKey(key, type, value) {
  const bytes = new TextEncoder().encode(`${type}:${value}`);
  const signature = await crypto.subtle.sign('HMAC', key, bytes);
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

async function reserveAttempt(database, key, now, windowSeconds, limit) {
  const expiresAt = (Math.floor(now / windowSeconds) + 1) * windowSeconds;
  const result = await database
    .prepare(
      `INSERT INTO signup_limits (key, expires_at, attempts)
       VALUES (?, ?, 1)
       ON CONFLICT (key, expires_at) DO UPDATE SET attempts = attempts + 1
       WHERE attempts < ?
       RETURNING attempts`,
    )
    .bind(key, expiresAt, limit)
    .first();
  return { expiresAt, retryAfter: result ? 0 : expiresAt - now };
}

async function releaseAttempt(database, key, expiresAt) {
  await database
    .prepare(
      `UPDATE signup_limits
       SET attempts = attempts - 1
       WHERE key = ? AND expires_at = ? AND attempts > 0`,
    )
    .bind(key, expiresAt)
    .run();
}

function providerConfigured(env) {
  return Boolean(
    env.SIGNUP_LIMITS &&
      env.SIGNUP_LIMIT_KEY &&
      env.MAILCHIMP_API_KEY &&
      /^[a-z0-9]+$/.test(env.MAILCHIMP_SERVER ?? '') &&
      /^[a-z0-9]+$/i.test(env.MAILCHIMP_AUDIENCE_ID ?? '') &&
      env.CONSENT_VERSION,
  );
}

function mailchimpHeaders(env, extra = {}) {
  return {
    Authorization: `Bearer ${env.MAILCHIMP_API_KEY}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

function mailchimpFetch(url, env, options = {}) {
  return fetch(url, {
    ...options,
    headers: mailchimpHeaders(env, options.headers),
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
  });
}

function membersUrl(env) {
  return `https://${env.MAILCHIMP_SERVER}.api.mailchimp.com/3.0/lists/${env.MAILCHIMP_AUDIENCE_ID}/members`;
}

function memberUrl(env, email) {
  return `${membersUrl(env)}/${encodeURIComponent(email)}`;
}

async function handleExistingMember({ env, email, respond, refund, requestId }) {
  try {
    const lookup = await mailchimpFetch(memberUrl(env, email), env);
    const member = await lookup.json().catch(() => null);
    if (!lookup.ok || !member?.status) {
      console.error('newsletter_signup', {
        requestId,
        outcome: 'member_lookup_error',
        status: lookup.status,
      });
      await refund();
      return respond(503, {
        error: 'Signup temporarily unavailable',
        code: 'provider_unavailable',
      });
    }

    if (member.status === 'subscribed' || member.status === 'pending') {
      console.log('newsletter_signup', { requestId, outcome: 'existing' });
      return respond(202, { ok: true });
    }

    if (['unsubscribed', 'cleaned', 'transactional'].includes(member.status)) {
      const update = await mailchimpFetch(memberUrl(env, email), env, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'pending' }),
      });
      const updated = await update.json().catch(() => null);
      if (update.ok && ['pending', 'subscribed'].includes(updated?.status)) {
        console.log('newsletter_signup', { requestId, outcome: 'resubscribe' });
        return respond(202, { ok: true });
      }
      if (!update.ok && update.status !== 400) {
        console.error('newsletter_signup', {
          requestId,
          outcome: 'resubscribe_unavailable',
          status: update.status,
        });
        await refund();
        return respond(503, {
          error: 'Signup temporarily unavailable',
          code: 'provider_unavailable',
        });
      }
      console.error('newsletter_signup', {
        requestId,
        outcome: 'resubscribe_error',
        status: update.status,
      });
      return respond(409, {
        error: 'Resubscribe required',
        code: 'resubscribe_required',
      });
    }

    console.error('newsletter_signup', {
      requestId,
      outcome: 'unmailable_member',
      status: member.status,
    });
    return respond(409, {
      error: 'Resubscribe required',
      code: 'resubscribe_required',
    });
  } catch (error) {
    console.error('newsletter_signup', {
      requestId,
      outcome: 'member_lookup_unavailable',
      message: error?.message,
    });
    await refund();
    return respond(503, {
      error: 'Signup temporarily unavailable',
      code: 'provider_unavailable',
    });
  }
}

async function subscribe(request, env) {
  const requestId = crypto.randomUUID();
  const respond = (status, body, headers) =>
    reply(status, body, { 'X-Request-Id': requestId, ...headers });

  if (env.SIGNUP_ENABLED !== 'true')
    return respond(503, { error: 'Signup unavailable', code: 'disabled' });

  const data = await readSignup(request);
  if (!data || typeof data !== 'object' || Array.isArray(data))
    return respond(422, { error: 'Invalid signup' });
  if (typeof data.website === 'string' && data.website.trim())
    return respond(400, { error: 'Invalid request' });

  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
  if (
    !email ||
    email.length > 254 ||
    !emailPattern.test(email) ||
    typeof data.source !== 'string' ||
    !Object.hasOwn(signupPages, data.source) ||
    data.page !== signupPages[data.source]
  ) {
    return respond(422, { error: 'Invalid signup' });
  }

  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip) {
    console.error('newsletter_signup', { requestId, outcome: 'missing_client_ip' });
    return respond(503, { error: 'Signup unavailable', code: 'unavailable' });
  }
  if (!providerConfigured(env)) {
    console.error('newsletter_signup', { requestId, outcome: 'configuration_error' });
    return respond(503, { error: 'Signup unavailable', code: 'disabled' });
  }

  let ipKey;
  let emailKey;
  let ipExpiresAt;
  let emailExpiresAt;
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(env.SIGNUP_LIMIT_KEY),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const now = Math.floor(Date.now() / 1000);
    ipKey = await counterKey(key, 'ip', ip);
    const ipReservation = await reserveAttempt(env.SIGNUP_LIMITS, ipKey, now, 600, 10);
    if (ipReservation.retryAfter)
      return respond(
        429,
        { error: 'Try again later', code: 'rate_limited' },
        { 'Retry-After': ipReservation.retryAfter },
      );
    ipExpiresAt = ipReservation.expiresAt;

    emailKey = await counterKey(key, 'email', email);
    const emailReservation = await reserveAttempt(env.SIGNUP_LIMITS, emailKey, now, 3600, 3);
    if (emailReservation.retryAfter) {
      // The email limit rejected this request, so give back the IP attempt it
      // consumed. The email counter and its Retry-After stay untouched.
      try {
        await releaseAttempt(env.SIGNUP_LIMITS, ipKey, ipExpiresAt);
      } catch (error) {
        console.error('newsletter_signup', {
          requestId,
          outcome: 'ip_refund_error',
          message: error?.message,
        });
      }
      return respond(
        429,
        { error: 'Try again later', code: 'rate_limited' },
        { 'Retry-After': emailReservation.retryAfter },
      );
    }
    emailExpiresAt = emailReservation.expiresAt;
  } catch (error) {
    console.error('newsletter_signup', {
      requestId,
      outcome: 'rate_limit_error',
      message: error?.message,
    });
    return respond(503, {
      error: 'Signup temporarily unavailable',
      code: 'provider_unavailable',
    });
  }

  async function refund() {
    try {
      await Promise.all([
        releaseAttempt(env.SIGNUP_LIMITS, ipKey, ipExpiresAt),
        releaseAttempt(env.SIGNUP_LIMITS, emailKey, emailExpiresAt),
      ]);
    } catch (error) {
      console.error('newsletter_signup', {
        requestId,
        outcome: 'rate_limit_refund_error',
        message: error?.message,
      });
    }
  }

  try {
    const provider = await mailchimpFetch(membersUrl(env), env, {
      method: 'POST',
      body: JSON.stringify({
        email_address: email,
        status: 'pending',
        timestamp_signup: new Date().toISOString(),
        merge_fields: { SDSOURCE: data.source, SDCONSENT: env.CONSENT_VERSION },
      }),
    });
    const result = await provider.json().catch(() => null);
    if (provider.ok && result?.status === 'pending') {
      console.log('newsletter_signup', { requestId, outcome: 'created' });
      return respond(202, { ok: true });
    }
    if (provider.status === 400 && result?.title === 'Member Exists') {
      return await handleExistingMember({ env, email, respond, refund, requestId });
    }
    if (provider.status === 400 && /invalid email/i.test(result?.title ?? '')) {
      return respond(422, { error: 'Invalid signup' });
    }
    console.error('newsletter_signup', {
      requestId,
      outcome: 'provider_error',
      status: provider.status,
      title: result?.title,
    });
  } catch (error) {
    console.error('newsletter_signup', {
      requestId,
      outcome: 'provider_unavailable',
      message: error?.message,
    });
  }
  await refund();
  return respond(503, {
    error: 'Signup temporarily unavailable',
    code: 'provider_unavailable',
  });
}

async function health(env) {
  const signup = env.SIGNUP_ENABLED === 'true';
  const checks = {
    d1: Boolean(env.SIGNUP_LIMITS),
    provider: Boolean(
      env.MAILCHIMP_API_KEY &&
        /^[a-z0-9]+$/.test(env.MAILCHIMP_SERVER ?? '') &&
        /^[a-z0-9]+$/i.test(env.MAILCHIMP_AUDIENCE_ID ?? '') &&
        env.CONSENT_VERSION,
    ),
  };
  if (checks.d1) {
    try {
      const table = await env.SIGNUP_LIMITS.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'signup_limits'",
      ).first();
      checks.d1 = Boolean(table);
    } catch {
      checks.d1 = false;
    }
  }
  const ok = !signup || (checks.d1 && checks.provider);
  return reply(ok ? 200 : 503, { ok, signup, checks });
}

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/inner-circle' && ['GET', 'HEAD'].includes(request.method)) {
      url.pathname += '/';
      return Response.redirect(url, 308);
    }
    if (url.pathname === healthPath) {
      return request.method === 'GET'
        ? health(env)
        : reply(405, { error: 'Method not allowed' }, { Allow: 'GET' });
    }
    if (url.pathname === signupPath) {
      return request.method === 'POST'
        ? subscribe(request, env)
        : reply(405, { error: 'Method not allowed' }, { Allow: 'POST' });
    }
    if (url.pathname.startsWith('/api/')) return reply(404, { error: 'Not found' });
    return env.ASSETS.fetch(request);
  },
  async scheduled(_event, env) {
    if (env.SIGNUP_ENABLED !== 'true') return;
    if (!env.SIGNUP_LIMITS) {
      console.log('newsletter_signup', { outcome: 'cleanup_skipped' });
      return;
    }
    try {
      await env.SIGNUP_LIMITS.prepare('DELETE FROM signup_limits WHERE expires_at <= ?')
        .bind(Math.floor(Date.now() / 1000))
        .run();
      console.log('newsletter_signup', { outcome: 'cleanup_complete' });
    } catch (error) {
      console.error('newsletter_signup', {
        outcome: 'cleanup_error',
        message: error?.message,
      });
    }
  },
};
