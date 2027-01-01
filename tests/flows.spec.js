import { expect, test } from '@playwright/test';
import { lowContrastText } from './contrast.js';

const newsletter = (page) =>
  page.locator('.sd-announce').getByRole('link', { name: 'Inner Circle newsletter' });
const confirmation =
  'If your address still needs confirmation, look for a link in your inbox or spam folder. Once confirmed, you’ll receive the Sunday letter.';

test('the footer leads to both project links on mobile without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 360, height: 800 },
  });
  try {
    const page = await context.newPage();
    await page.goto('/?sd_intro=0');
    const projects = page.getByRole('contentinfo').getByRole('link', { name: 'Projects' });
    await projects.press('Enter');
    await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
    const todo = page.getByRole('link', { name: 'Open Decentralized Todo' });
    const pour = page.getByRole('link', { name: 'Try a pour' });
    for (const [link, hostname, content] of [
      [todo, 'decentralized-todo-app-frontend.vercel.app', 'todo'],
      [pour, 'moltenpour.fly.dev', 'molten_pour'],
    ]) {
      const url = new URL(await link.getAttribute('href'));
      expect(url.hostname).toBe(hostname);
      expect(Object.fromEntries(url.searchParams)).toEqual({
        utm_source: 'sugar_daddy',
        utm_medium: 'referral',
        utm_campaign: 'projects',
        utm_content: content,
      });
    }
    await todo.focus();
    await page.keyboard.press('Tab');
    await expect(pour).toBeFocused();
    await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 360);
  } finally {
    await context.close();
  }
});

test('the Sunday Reset offer serves a worksheet while checkout is unavailable', async ({
  page,
}) => {
  await page.goto('/articles/sunday-wind-down/');
  await page.getByRole('link', { name: 'Try the free Sunday reset checklist' }).click();
  await expect(page.getByRole('heading', { name: 'Sunday Reset Kit' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'The Sunday wind-down' })).toBeVisible();
  await expect(page.getByText('Checkout coming soon.', { exact: false })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Buy the kit on Gumroad' })).toHaveCount(0);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Download the free checklist (PDF)' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('sunday-reset-checklist.pdf');
  expect(await download.failure()).toBeNull();
});

test('the header and unavailable signup lead to pages that exist', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/?sd_popup=0&sd_intro=0');
  const utility = page.getByRole('navigation', { name: 'Utility' }).getByRole('link');
  await expect(utility).toHaveText(['Issue No. 01', 'Sunday Reset Kit']);
  for (const width of [768, 959, 960, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const link of await utility.all()) {
      const lines = await link.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getClientRects().length;
      });
      expect(lines, `${width}px`).toBe(1);
    }
  }
  await newsletter(page).click();
  const close = page.getByRole('button', { name: 'Close sign-up' });
  const sample = page.getByRole('link', { name: 'Read a sample letter' });
  await expect(close).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(sample).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.evaluate(() => window.SDSignup.init({ demo: true }));
  await expect(sample).toBeHidden();
  await page.evaluate(() => window.SDSignup.init());
  await newsletter(page).click();
  await sample.click();
  await expect(page).toHaveURL(/\/inner-circle\/#sample-letter$/);
  await expect(page.getByRole('heading', { name: 'A sample Sunday letter' })).toBeInViewport();
});

test('unconfigured production signup is unavailable without a misleading success', async ({
  page,
}) => {
  await page.clock.install();
  await page.goto('/?sd_intro=0');
  await page.clock.fastForward(2000);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(page.getByRole('dialog')).toBeHidden();
  const notices = page.locator('[data-signup-availability]:visible');
  await expect(notices).toHaveText(Array(3).fill('Sign-up coming soon'));
  await newsletter(page).press('Enter');
  await expect(page.locator('[data-signup-status]')).toHaveText('Sign-up coming soon');
  await expect(page.getByLabel('Email address')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Request entry', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Close sign-up' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: 'Not now' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('sd_signup_v1'))?.subscribedAt),
  ).toBeFalsy();
  await page.goto('/inner-circle/');
  await expect(page.getByRole('status')).toHaveText('Sign-up coming soon');
  await expect(page.getByLabel('Email address')).toBeDisabled();
});

for (const [name, options] of [
  ['Ctrl/Cmd-click', { modifiers: ['ControlOrMeta'] }],
  ['middle-click', { button: 'middle' }],
]) {
  test(`newsletter link supports native ${name}`, async ({ page, context }) => {
    await page.goto('/?sd_popup=0&sd_intro=0');
    const [tab] = await Promise.all([
      context.waitForEvent('page', { timeout: 5000 }),
      newsletter(page).click(options),
    ]);
    await expect(tab).toHaveURL(/\/inner-circle\/$/);
    await expect(tab.getByRole('heading', { name: 'Join the Inner Circle' })).toBeVisible();
    await expect(page.getByRole('dialog')).toBeHidden();
  });
}

test('Cmd-click remains available to the browser', async ({ page }) => {
  await page.goto('/?sd_popup=0&sd_intro=0');
  const allowed = await newsletter(page).evaluate((link) => {
    let defaultAllowed;
    document.addEventListener(
      'click',
      (event) => {
        defaultAllowed = !event.defaultPrevented;
        event.preventDefault();
      },
      { once: true },
    );
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true }));
    return defaultAllowed;
  });
  expect(allowed).toBe(true);
  await expect(page.getByRole('dialog')).toBeHidden();
});

for (const path of ['/?sd_popup=0&sd_intro=0', '/inner-circle/']) {
  test(`new and duplicate acknowledgements allow changing addresses on ${path}`, async ({
    page,
  }) => {
    const emails = [];
    await page.route('**/api/newsletter/subscribe', async (route) => {
      emails.push(route.request().postDataJSON().email);
      await route.fulfill(
        emails.length === 1
          ? { status: 202, contentType: 'application/json', body: '{"ok":true}' }
          : { status: 202, contentType: 'application/json', body: '{"ok":true}' },
      );
    });
    await page.goto(path);
    await page.evaluate(() => window.SDSignup.init({ endpoint: '/api/newsletter/subscribe' }));
    if (path.startsWith('/?')) {
      await expect(page.locator('[data-signup-availability]:visible')).toHaveCount(0);
      await newsletter(page).click();
    }
    const input = page.getByLabel('Email address');
    const submit = page.getByRole('button', { name: 'Request entry' });
    await input.fill('first@example.com');
    await submit.click();
    await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeFocused();
    await expect(page.locator('[data-success-live]')).toHaveText(confirmation);
    const acknowledgement = await page.evaluate(() => localStorage.getItem('sd_signup_v1'));
    expect(JSON.parse(acknowledgement).subscribedAt).toBeGreaterThan(0);

    await page.getByRole('button', { name: 'Use a different email' }).click();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('');
    await expect(page.getByRole('alert')).toBeEmpty();
    expect(await page.evaluate(() => localStorage.getItem('sd_signup_v1'))).toBe(acknowledgement);
    await input.fill('second@example.com');
    await submit.click();
    await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeFocused();
    await expect(page.locator('[data-success-live]')).toHaveText(confirmation);
    expect(emails).toEqual(['first@example.com', 'second@example.com']);
  });
}

test('explicit demo sends no email, stores no subscription and emits no real conversion', async ({
  page,
}) => {
  const posts = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') posts.push(request.url());
  });
  await page.goto('/inner-circle/');
  await page.evaluate(() => {
    window.signupEvents = [];
    window.addEventListener('sd:analytics', (event) => window.signupEvents.push(event.detail));
    window.SDSignup.init({ demo: true });
  });
  await expect(page.locator('[data-signup-status]')).toHaveText(
    'Demo sign-up. No email will be sent.',
  );
  await page.getByLabel('Email address').fill('reader@example.com');
  await page.getByRole('button', { name: 'Request entry', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Demo complete' })).toBeFocused();
  await expect(page.locator('[data-success-demo]')).toContainText('No email was sent');
  await expect(page.getByRole('button', { name: 'Use a different email' })).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('sd_signup_v1'))).toBeNull();
  expect(await page.evaluate(() => window.signupEvents)).toEqual([
    { name: 'signup_demo_complete', props: {} },
  ]);
  expect(posts).toEqual([]);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('link', { name: 'Skip to sign-up' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Demo complete' })).toBeVisible();
});

test('a failed script leaves a safe form and visible reload instructions', async ({ page }) => {
  const transmissions = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' || new URL(request.url()).searchParams.has('email'))
      transmissions.push(request.url());
  });
  await page.route('**/*.js', (route) => route.abort());
  await page.goto('/?sd_intro=0');
  await newsletter(page).click();
  await expect(page).toHaveURL(/\/inner-circle\/$/);
  await expect(page.locator('[data-signup-status]')).toContainText('reload this page');
  await expect(page.getByLabel('Email address')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Request entry', exact: true })).toBeDisabled();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/inner-circle\/$/);
  expect(transmissions).toEqual([]);
  await page.getByRole('link', { name: 'Back to Sugar Daddy' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('A little more discipline');
});

test('320px signup supports API success, focus return and reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let payload;
  await page.route('**/api/newsletter/subscribe', async (route) => {
    payload = route.request().postDataJSON();
    await route.fulfill({ status: 202, contentType: 'application/json', body: '{"ok":true}' });
  });
  await page.goto('/?sd_popup=0&sd_intro=0');
  await page.evaluate(() =>
    window.SDSignup.init({ endpoint: '/api/newsletter/subscribe', demo: true }),
  );
  const trigger = page
    .locator('.sd-announce')
    .getByRole('link', { name: 'Inner Circle newsletter' });
  await trigger.click();
  await expect(page.getByLabel('Email address')).toBeFocused();
  await page.getByLabel('Email address').fill('reader@example.com');
  await page.getByRole('button', { name: 'Request entry', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeFocused();
  await expect(page.locator('[data-success-demo]')).toBeHidden();
  expect(payload).toEqual({ email: 'reader@example.com', source: 'homepage-popup', page: '/' });
  const stored = await page.evaluate(() => localStorage.getItem('sd_signup_v1'));
  expect(JSON.parse(stored).subscribedAt).toBeGreaterThan(0);
  expect(stored).not.toContain('reader@example.com');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.locator('body')).not.toHaveClass(/sd-scroll-lock/);
});

test('every enabled link and fragment resolves; catalog and footer work on mobile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  for (const path of [
    '/',
    '/inner-circle/',
    '/issues/01/',
    '/articles/sunday-wind-down/',
    '/sections/sweet-dreams/',
    '/editorial-standards/',
    '/404.html',
  ]) {
    await page.goto(`${path}?sd_popup=0&sd_intro=0`);
    const links = await page
      .locator('a[href]')
      .evaluateAll((links) => links.map((link) => link.href));
    for (const href of new Set(links)) {
      const url = new URL(href);
      if (url.origin !== new URL(page.url()).origin) continue;
      const response = await page.request.get(`${url.origin}${url.pathname}`);
      expect(response.status(), href).toBe(200);
      if (url.hash) {
        const html = await response.text();
        expect(html, href).toContain(`id="${decodeURIComponent(url.hash.slice(1))}"`);
      }
    }
  }
  await page.goto('/?sd_popup=0&sd_intro=0');
  await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link')).toHaveCount(5);
  await expect(page.locator('.sd-card a')).toHaveCount(3);
  await page.getByRole('link', { name: 'Explore sections' }).click();
  await expect(page.locator('#sd-catalog-title')).toBeInViewport();
  await page
    .locator('.sd-sectionnav')
    .getByRole('link', { name: 'Raw Sugar', exact: true })
    .click();
  await expect(page.locator('#sd-section-raw-sugar')).toBeInViewport();
  await page
    .getByRole('navigation', { name: 'Footer' })
    .getByRole('link', { name: 'Inner Circle newsletter' })
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('[data-signup-status]')).toHaveText('Sign-up coming soon');
});

for (const width of [320, 390, 1199, 1200, 1440]) {
  test(`section links fit or scroll into view at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/?sd_popup=0&sd_intro=0');
    await page.evaluate(() => document.fonts.ready);
    const menu = page.getByRole('navigation', { name: 'Sections' });
    const links = await menu.getByRole('link').all();
    expect(links).toHaveLength(5);
    await expect(links[0]).toBeInViewport({ ratio: 1 });
    await links[0].focus();
    for (const [index, link] of links.entries()) {
      if (index) await page.keyboard.press('Tab');
      await expect(link).toBeFocused();
      await expect(link).toBeInViewport({ ratio: 1 });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const link of links) {
      const hash = await link.getAttribute('href');
      await link.press('Enter');
      await expect(page.locator(hash)).toBeInViewport();
      expect(new URL(page.url()).hash).toBe(hash);
    }
    await page.getByRole('link', { name: 'Explore sections' }).click();
    await expect(page.locator('#sd-catalog-title')).toBeInViewport();
  });
}

test('a directory URL without its trailing slash redirects to the page', async ({ page }) => {
  const redirect = await page.request.get('/inner-circle?from=review', { maxRedirects: 0 });
  expect(redirect.status()).toBe(301);
  expect(redirect.headers().location).toBe('/inner-circle/?from=review');
  const response = await page.goto('/inner-circle?from=review');
  expect(response.status()).toBe(200);
  await expect(page).toHaveURL(/\/inner-circle\/\?from=review$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Join the Inner Circle' }),
  ).toBeVisible();
  // Directories without an index (and plain missing paths) are still real 404s.
  expect((await page.request.get('/licenses', { maxRedirects: 0 })).status()).toBe(404);
  expect((await page.request.get('/missing-page', { maxRedirects: 0 })).status()).toBe(404);
});

test('malformed percent-encoding is a 404, not a server error', async ({ page }) => {
  for (const path of ['/%E0%A4%A', '/%', '/a/%ZZ/b', '/inner-circle%']) {
    const response = await page.request.get(path, {
      headers: { Accept: 'text/html' },
      maxRedirects: 0,
    });
    expect(response.status(), path).toBe(404);
    expect(await response.text(), path).toContain('This page isn’t on the menu.');
  }
  const asset = await page.request.get('/assets/%E0.css', { maxRedirects: 0 });
  expect(asset.status()).toBe(404);
  expect(await asset.text()).not.toContain('This page');
  const response = await page.goto('/%E0%A4%A');
  expect(response.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This page isn’t on the menu.');
});

test('missing pages return a real 404 with recovery; missing assets and API stay errors', async ({
  page,
}) => {
  const response = await page.goto('/does-not-exist/nested?from=review');
  expect(response.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This page isn’t on the menu.');
  await page
    .getByRole('navigation', { name: 'Page recovery' })
    .getByRole('link', { name: 'Back to home' })
    .click();
  await expect(page).toHaveURL(/\/$/);
  const asset = await page.request.get('/assets/missing.js');
  expect(asset.status()).toBe(404);
  expect(await asset.text()).not.toContain('This page');
  const api = await page.request.post('/api/newsletter/subscribe', {
    data: { email: 'reader@example.com' },
  });
  expect(api.status()).toBe(404);
  // Internal documentation is not part of the deployment.
  expect((await page.request.get('/README.md')).status()).toBe(404);
  expect((await page.request.get('/licenses/barlow-OFL.txt')).status()).toBe(200);
});

test('Issue No. 01 is readable at 320px and connects articles to the sample letter', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/?sd_intro=0');
  const issue = page.getByRole('link', { name: 'Read Issue No. 01' });
  await issue.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Issue No. 01' })).toBeVisible();
  const stories = page.locator('.sd-issue__story');
  await expect(stories).toHaveCount(3);
  for (const story of await stories.all()) {
    const href = await story.getAttribute('href');
    const response = await page.request.get(href);
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html).toContain('Sugar Daddy Editorial');
    expect(html).toContain('Sources');
    expect(html).toContain('Read next');
  }
  await stories.first().click();
  await expect(page.getByRole('heading', { name: 'The Sunday wind-down' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('link', { name: 'Sugar Daddy Editorial' }).click();
  await expect(
    page.getByRole('heading', { name: 'Editorial standards and corrections' }),
  ).toBeVisible();
  await page.goBack();
  await page.getByRole('link', { name: 'Get the Sunday letter' }).click();
  await expect(page.getByRole('heading', { name: 'A sample Sunday letter' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('story and newsletter links are readable on every ground', async ({ page }) => {
  for (const path of [
    '/?sd_popup=0&sd_intro=0',
    '/issues/01/',
    '/articles/sunday-wind-down/',
    '/sections/sweet-dreams/',
    '/inner-circle/',
    '/404.html',
  ]) {
    await page.goto(path);
    await expect(page.locator('.sd-link').first()).toBeVisible();
    expect(await page.evaluate(lowContrastText, '.sd-link'), path).toEqual([]);
  }
});

const everyPage = [
  '/?sd_popup=0&sd_intro=0',
  '/404.html',
  '/editorial-standards/',
  '/inner-circle/',
  '/privacy/',
  '/projects/',
  '/sunday-reset/',
  '/terms/',
  '/issues/01/',
  '/articles/sunday-wind-down/',
  '/sections/sweet-dreams/',
];

test('every page has the same footer', async ({ page }) => {
  for (const path of everyPage) {
    await page.goto(path);
    const footer = page.getByRole('contentinfo');
    const links = await footer
      .getByRole('link')
      .evaluateAll((all) => all.map((a) => [a.textContent, a.getAttribute('href')]));
    expect(links, path).toEqual([
      ['Home', '/'],
      ['Editorial standards', '/editorial-standards/'],
      ['Projects', '/projects/'],
      ['Sunday Reset Kit', '/sunday-reset/'],
      ['Inner Circle newsletter', '/inner-circle/'],
      ['Privacy', '/privacy/'],
      ['Terms', '/terms/'],
      ['Contact', '/privacy/#contact'],
    ]);
    await expect(footer).toContainText('is not medical advice');
  }
});

test('text is readable on every page', async ({ page }) => {
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of [...everyPage, '/?sd_popup=1&sd_intro=0']) {
      await page.goto(path);
      expect(await page.evaluate(lowContrastText, 'body *'), `${path} ${width}`).toEqual([]);
    }
  }
});

test('the free checklist is the first action on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/sunday-reset/');
  const download = page.getByRole('link', { name: 'Download the free checklist (PDF)' });
  await expect(download).toBeInViewport({ ratio: 1 });
  await expect(download).toHaveClass(/sd-btn--foil/);
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('reading pages share one left edge and the footer fills short pages', async ({ page }) => {
  for (const [width, height] of [
    [360, 800],
    [768, 1024],
    [1280, 900],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height });
    for (const path of ['/projects/', '/articles/sunday-wind-down/', '/privacy/']) {
      await page.goto(path);
      const edges = await page.evaluate(() =>
        ['.sd-editorial__brand', 'h1', '.sd-footer a'].map(
          (selector) => document.querySelector(selector).getBoundingClientRect().left,
        ),
      );
      for (const edge of edges)
        expect(Math.abs(edge - edges[0]), `${path} ${width}`).toBeLessThan(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    for (const path of ['/projects/', '/404.html']) {
      await page.goto(path);
      const gap = await page.evaluate(
        () => innerHeight - document.querySelector('.sd-footer').getBoundingClientRect().bottom,
      );
      expect(gap, `${path} ${width}`).toBeLessThan(1);
    }
  }
});

test('an article links back to its section page', async ({ page }) => {
  await page.goto('/articles/sunday-wind-down/');
  await page.getByRole('link', { name: 'Sweet Dreams' }).click();
  await expect(page).toHaveURL(/\/sections\/sweet-dreams\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Sweet Dreams' })).toBeVisible();
  await expect(page.getByRole('link', { name: /The Sunday wind-down/ })).toBeVisible();
});

test('a card with a story opens it from the artwork; other cards stay inert', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?sd_popup=0&sd_intro=0');
  const empty = page.locator('#sd-section-daddy-issues');
  await empty.locator('img').click();
  await expect(page).toHaveURL(/\/\?sd_popup=0&sd_intro=0$/);
  await expect(empty.locator('img')).toHaveCSS('transform', 'none');

  const card = page.locator('#sd-section-raw-sugar');
  const link = card.getByRole('link', { name: 'Read the training story' });
  await link.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await expect(link).toHaveCSS('outline-style', 'solid');
  // Reduced motion keeps the colour change and drops the lift.
  await card.hover();
  await expect(card.locator('.sd-card__title')).toHaveCSS('color', 'rgb(142, 74, 31)');
  await expect(card.locator('img')).toHaveCSS('transform', 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(card.locator('img')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, -4)');

  const box = await card.locator('img').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page).toHaveURL(/\/articles\/training-on-a-busy-week\/$/);
});

test.describe('static editorial browsing', () => {
  test.use({ javaScriptEnabled: false });

  test('the issue and article work without a Sanity request', async ({ page }) => {
    const external = [];
    page.on('request', (request) => {
      const { hostname } = new URL(request.url());
      if (hostname.endsWith('.sanity.io')) external.push(request.url());
    });
    await page.goto('/');
    await page.getByRole('link', { name: 'Read Issue No. 01', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Issue No. 01', exact: true })).toBeVisible();
    await page.getByRole('link', { name: /The Sunday wind-down/ }).click();
    await expect(
      page.getByRole('heading', { name: 'The Sunday wind-down', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sources' })).toBeVisible();
    expect(external).toEqual([]);
  });
});
