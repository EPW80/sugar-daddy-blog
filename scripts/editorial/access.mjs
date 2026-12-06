import assert from 'node:assert/strict';

export function stagingAccess(baseUrl) {
  const { CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET } = process.env;
  assert.ok(
    CF_ACCESS_CLIENT_ID && CF_ACCESS_CLIENT_SECRET,
    'Configure both Access service credentials.',
  );
  assert.equal(baseUrl.protocol, 'https:', 'Cloudflare Access requests require HTTPS.');
  return {
    'CF-Access-Client-Id': CF_ACCESS_CLIENT_ID,
    'CF-Access-Client-Secret': CF_ACCESS_CLIENT_SECRET,
  };
}

export async function assertProtected(baseUrl, paths) {
  for (const path of new Set(paths)) {
    const url = new URL(path, baseUrl);
    assert.equal(url.origin, baseUrl.origin);
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    await response.body?.cancel();
    const location = response.headers.get('location') ?? '';
    assert.ok(
      [401, 403].includes(response.status) ||
        (response.status === 302 && /\/cdn-cgi\/access\/login(?:\/|\?)/.test(location)),
      `An anonymous request to ${path} was not blocked by Access (HTTP ${response.status}).`,
    );
  }
}

if (import.meta.main) {
  try {
    const baseUrl = new URL(process.argv[2]);
    const headers = stagingAccess(baseUrl);
    await assertProtected(baseUrl, ['/', '/issues/01/', '/articles/sunday-wind-down/']);
    const response = await fetch(new URL('/', baseUrl), {
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
    await response.body?.cancel();
    assert.equal(response.status, 200, 'Access service credentials should grant staging access.');
    console.log('Staging Access verified for anonymous and authenticated requests.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
