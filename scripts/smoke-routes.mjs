import assert from 'node:assert/strict';

async function main() {
  const baseUrl = URL.parse(process.argv[2] ?? '');
  const cloudflare = process.argv.includes('--cloudflare');
  const signupEnabled = process.argv.includes('--signup-enabled');
  const staging = process.argv.includes('--staging');
  const editorial =
    process.argv.find((argument) => argument.startsWith('--editorial='))?.split('=')[1] ?? 'hidden';
  if (!['hidden', 'preview', 'published'].includes(editorial))
    throw new Error('Use --editorial=hidden, --editorial=preview, or --editorial=published.');
  if (!baseUrl || !['http:', 'https:'].includes(baseUrl.protocol)) {
    throw new Error(
      'Usage: npm run smoke:routes -- <http(s)://host> [--cloudflare] [--signup-enabled] [--staging] [--editorial=hidden|preview|published]',
    );
  }

  function request(path, accept = 'text/html') {
    return fetch(new URL(path, baseUrl), {
      headers: { Accept: accept },
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
  }

  async function expectStatus(path, status, accept) {
    const response = await request(path, accept);
    assert.equal(response.status, status, `${path} should return HTTP ${status}`);
    return response;
  }

  const home = await expectStatus('/', 200);
  const homeHtml = await home.text();
  assert.match(homeHtml, /A little more discipline/, 'Homepage content is missing');
  const signup = await expectStatus('/inner-circle/', 200);
  const signupHtml = await signup.text();
  assert.match(signupHtml, /id="sd-signup-email"/, 'Inner Circle form is missing');
  const standards = await expectStatus('/editorial-standards/', 200);
  const standardsHtml = await standards.text();
  assert.match(standardsHtml, /<h1>Editorial standards and corrections<\/h1>/);
  const privacy = await expectStatus('/privacy/', 200);
  const privacyHtml = await privacy.text();
  assert.match(privacyHtml, /<h1>Privacy notice<\/h1>/);
  const terms = await expectStatus('/terms/', 200);
  const termsHtml = await terms.text();
  assert.match(termsHtml, /<h1>Terms of use<\/h1>/);
  const robots = await expectStatus('/robots.txt', 200, 'text/plain');
  const robotsText = await robots.text();
  if (robotsText.includes('Sitemap:')) {
    const sitemap = await expectStatus('/sitemap.xml', 200, 'application/xml');
    assert.match(await sitemap.text(), /<urlset\b/);
  }
  if (staging) {
    for (const [path, html] of [
      ['/', homeHtml],
      ['/inner-circle/', signupHtml],
      ['/editorial-standards/', standardsHtml],
      ['/privacy/', privacyHtml],
      ['/terms/', termsHtml],
    ])
      assert.match(html, /<meta\b[^>]*\bnoindex\b/i, `${path} should be noindex on staging`);
  }

  for (const [path, title] of [
    ['/issues/01/', 'Issue No. 01'],
    ['/articles/sunday-wind-down/', 'The Sunday wind-down'],
    ['/articles/training-on-a-busy-week/', 'Training on a busy week'],
    ['/articles/questions-before-bloodwork/', 'What to ask before bloodwork'],
  ]) {
    const page = await expectStatus(path, editorial === 'hidden' ? 404 : 200);
    const html = await page.text();
    if (editorial === 'hidden') assert.match(html, /class="sd-not-found\b/, path);
    else {
      assert.ok(html.includes(`<h1>${title}</h1>`), `${path} heading is missing`);
      const noindex = /<meta\b[^>]*\bnoindex\b/i.test(html);
      assert.equal(noindex, editorial === 'preview', `${path} robots status`);
    }
  }
  for (const html of [homeHtml, signupHtml, standardsHtml]) {
    assert.equal(/href="\/issues\/01\//.test(html), editorial !== 'hidden');
    if (editorial === 'hidden') assert.doesNotMatch(html, /href="\/articles\//);
  }

  const redirect = await request('/inner-circle?from=review');
  const location = redirect.headers.get('location');
  await redirect.body?.cancel();
  assert.ok([301, 308].includes(redirect.status), '/inner-circle should redirect permanently');
  assert.ok(location, 'The redirect has no Location header');
  assert.equal(
    new URL(location, baseUrl).href,
    new URL('/inner-circle/?from=review', baseUrl).href,
    'The redirect should add a trailing slash and preserve the query',
  );

  const missingPage = await expectStatus('/__sugar-daddy-smoke__/missing?from=review', 404);
  assert.match(missingPage.headers.get('content-type') ?? '', /^text\/html\b/i);
  const html = await missingPage.text();
  assert.match(html, /class="sd-not-found\b/, 'The 404 recovery page is missing');
  const stylesheet = html.match(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/i)?.[1];
  assert.ok(stylesheet, 'The recovery page stylesheet is missing');
  const css = await expectStatus(new URL(stylesheet, missingPage.url), 200, 'text/css');
  assert.match(css.headers.get('content-type') ?? '', /^text\/css\b/i);
  await css.body?.cancel();

  for (const [path, accept] of [
    ['/assets/__sugar-daddy-smoke__.js', 'application/javascript'],
    ['/api/__sugar-daddy-smoke__', 'application/json'],
  ]) {
    const response = await expectStatus(path, 404, accept);
    if (cloudflare && path.startsWith('/api/'))
      assert.deepEqual(await response.json(), { error: 'Not found' });
    else await response.body?.cancel();
  }

  if (cloudflare) {
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(home.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(home.headers.get('x-frame-options'), 'DENY');
    assert.match(home.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.match(home.headers.get('permissions-policy') ?? '', /geolocation=\(\)/);
    const health = await expectStatus('/api/newsletter/health', 200, 'application/json');
    const healthBody = await health.json();
    assert.equal(healthBody.signup, signupEnabled, 'Health should report signup readiness');
    if (signupEnabled)
      assert.deepEqual(healthBody.checks, { d1: true, provider: true }, 'Health checks');

    const endpoint = '/api/newsletter/subscribe';
    const get = await expectStatus(endpoint, 405, 'application/json');
    assert.equal(get.headers.get('Allow'), 'POST');
    await get.body?.cancel();
    const invalid = await fetch(new URL(endpoint, baseUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(invalid.status, signupEnabled ? 422 : 503);
    assert.match(invalid.headers.get('content-type') ?? '', /^application\/json\b/i);
    await invalid.body?.cancel();
  }
  console.log(`Route smoke checks passed for ${baseUrl.origin}`);
}

try {
  await main();
} catch (error) {
  console.error(`Route smoke check failed: ${error.message}`);
  process.exitCode = 1;
}
