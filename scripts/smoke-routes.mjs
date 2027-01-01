import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse, parseFragment } from 'parse5';
import { assertProtected, stagingAccess } from './editorial/access.mjs';

const originalPages = [
  { path: '/issues/01/', title: 'Issue No. 01' },
  { path: '/articles/sunday-wind-down/', title: 'The Sunday wind-down' },
  { path: '/articles/training-on-a-busy-week/', title: 'Training on a busy week' },
  { path: '/articles/questions-before-bloodwork/', title: 'What to ask before bloodwork' },
  { path: '/sections/raw-sugar/', title: 'Raw Sugar' },
  { path: '/sections/sugar-levels/', title: 'Sugar Levels' },
  { path: '/sections/sweet-dreams/', title: 'Sweet Dreams' },
];
// The fixture's draft-only story exists in preview builds, where its section page links to it.
const previewPages = [{ path: '/articles/preview-only/', title: 'Draft-only fixture' }];

function editorialLinks(node) {
  const href = node.tagName === 'a' && node.attrs.find(({ name }) => name === 'href')?.value;
  return [
    ...(href && /^\/(issues|articles|sections)\//.test(href) ? [href] : []),
    ...(node.childNodes ?? []).flatMap(editorialLinks),
  ];
}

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
      'Usage: npm run smoke:routes -- <http(s)://host> [--cloudflare] [--signup-enabled] [--staging] [--access] [--editorial=hidden|preview|published]',
    );
  }

  const release = process.env.SD_EDITORIAL_RELEASE_FILE
    ? JSON.parse(await readFile(process.env.SD_EDITORIAL_RELEASE_FILE, 'utf8'))
    : undefined;
  if (release) assert.equal(release.mode, editorial, 'Smoke mode must match the release manifest.');
  const fixturePages = {
    hidden: [],
    preview: [...originalPages, ...previewPages],
    published: originalPages,
  };
  const editorialPages = release?.pages ?? fixturePages[editorial];
  const access = process.argv.includes('--access');
  const accessHeaders = access ? stagingAccess(baseUrl) : {};
  if (access) await assertProtected(baseUrl, ['/', ...editorialPages.map(({ path }) => path)]);

  function request(path, accept = 'text/html', options = {}) {
    const url = new URL(path, baseUrl);
    assert.equal(url.origin, baseUrl.origin, 'Smoke requests must stay on the tested origin.');
    return fetch(url, {
      ...options,
      headers: { ...accessHeaders, Accept: accept, ...options.headers },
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
  assert.match(homeHtml, /href="\/projects\/">Projects<\/a>/);
  const projects = await expectStatus('/projects/', 200);
  const projectsHtml = await projects.text();
  assert.match(projectsHtml, /<h1>Projects<\/h1>/);
  assert.match(
    projectsHtml,
    /decentralized-todo-app-frontend\.vercel\.app\/\?utm_source=sugar_daddy/,
  );
  assert.match(projectsHtml, /moltenpour\.fly\.dev\/\?utm_source=sugar_daddy/);
  const offer = await expectStatus('/sunday-reset/', 200);
  const offerHtml = await offer.text();
  assert.match(offerHtml, /<h1>Sunday Reset Kit<\/h1>/);
  const worksheet = await expectStatus(
    '/downloads/sunday-reset-checklist.pdf',
    200,
    'application/pdf',
  );
  assert.match(worksheet.headers.get('content-type') ?? '', /^application\/pdf\b/);
  assert.match(await worksheet.text(), /^%PDF-/);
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
  let sitemapText;
  if (robotsText.includes('Sitemap:')) {
    const sitemap = await expectStatus('/sitemap.xml', 200, 'application/xml');
    sitemapText = await sitemap.text();
    assert.match(sitemapText, /<urlset\b/);
    assert.ok(sitemapText.includes('/projects/</loc>'), 'Projects is missing from the sitemap');
    assert.ok(
      sitemapText.includes('/sunday-reset/</loc>'),
      'Sunday Reset is missing from the sitemap',
    );
  }
  if (staging || editorial === 'preview') {
    assert.match(robotsText, /^Disallow: \/$/m);
    await (await expectStatus('/sitemap.xml', 404, 'application/xml')).body?.cancel();
  }
  if (staging) {
    for (const [path, html] of [
      ['/', homeHtml],
      ['/inner-circle/', signupHtml],
      ['/projects/', projectsHtml],
      ['/sunday-reset/', offerHtml],
      ['/editorial-standards/', standardsHtml],
      ['/privacy/', privacyHtml],
      ['/terms/', termsHtml],
    ])
      assert.match(html, /<meta\b[^>]*\bnoindex\b/i, `${path} should be noindex on staging`);
  }

  const allowed = new Set(editorialPages.map(({ path }) => path));
  const entryPages = [homeHtml, signupHtml, standardsHtml, offerHtml];
  const editorialHtml = [];
  for (const { path, title } of editorialPages) {
    assert.match(path, /^\/(issues|articles|sections)\/[a-z0-9-]+\/$/);
    const page = await expectStatus(path, 200);
    const html = await page.text();
    assert.match(html, /href="\/projects\/">Projects<\/a>/);
    const heading = /<h1>([^<]*)<\/h1>/.exec(html)?.[1];
    assert.ok(heading, `${path} heading is missing`);
    const rawHeading = parseFragment(heading).childNodes[0]?.value;
    assert.equal(rawHeading, title, `${path} heading`);
    assert.equal(/<meta\b[^>]*\bnoindex\b/i.test(html), staging || editorial === 'preview', path);
    if (editorial === 'published' && !staging) {
      assert.match(html, /rel="canonical"/);
      assert.ok(sitemapText?.includes(`${path}</loc>`), `${path} missing from sitemap`);
    }
    editorialHtml.push(html);
  }
  for (const { path } of originalPages.filter(({ path }) => !allowed.has(path))) {
    // Verify that omitted legacy routes still return the recovery page.
    const page = await expectStatus(path, 404);
    assert.match(await page.text(), /class="sd-not-found\b/, path);
    assert.ok(!sitemapText?.includes(`${path}</loc>`), `${path} must be omitted from sitemap`);
  }
  for (const html of [...entryPages, ...editorialHtml]) {
    for (const href of editorialLinks(parse(html))) {
      const path = new URL(href, baseUrl).pathname;
      assert.ok(allowed.has(path), `Editorial link points outside the released routes: ${path}`);
    }
  }
  const issues = editorialPages.filter(({ path }) => path.startsWith('/issues/'));
  if (issues.length)
    assert.ok(editorialLinks(parse(homeHtml)).some((href) => href.startsWith('/issues/')));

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
    const fontPath = homeHtml.match(/<link\b[^>]*\bhref="(\/assets\/[^"]+\.woff2)"/i)?.[1];
    assert.ok(fontPath, 'The homepage font preload is missing');
    const fontResponse = await expectStatus(fontPath, 200, 'font/woff2');
    assert.match(
      fontResponse.headers.get('cache-control') ?? '',
      /\bimmutable\b/,
      'Fonts should be immutable',
    );
    await fontResponse.body?.cancel();
    const script = homeHtml.match(/<script\b[^>]*\bsrc="(\/assets\/[^"]+\.js)"/i)?.[1];
    assert.ok(script, 'The homepage script is missing');
    const scriptResponse = await expectStatus(script, 200, 'application/javascript');
    assert.doesNotMatch(
      scriptResponse.headers.get('cache-control') ?? '',
      /\bimmutable\b/,
      'Scripts must revalidate so a deploy cannot pin a cached 404',
    );
    await scriptResponse.body?.cancel();
    const health = await expectStatus('/api/newsletter/health', 200, 'application/json');
    const healthBody = await health.json();
    assert.equal(healthBody.signup, signupEnabled, 'Health should report signup readiness');
    if (signupEnabled)
      assert.deepEqual(healthBody.checks, { d1: true, provider: true }, 'Health checks');

    const endpoint = '/api/newsletter/subscribe';
    const get = await expectStatus(endpoint, 405, 'application/json');
    assert.equal(get.headers.get('Allow'), 'POST');
    await get.body?.cancel();
    const invalid = await request(endpoint, 'application/json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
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
