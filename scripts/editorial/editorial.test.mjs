import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'vite';
import { createManifest, safeLink } from './content.mjs';
import { fixtures } from './fixture.mjs';
import { extractIssue, importDrafts } from './import.mjs';
import { renderEntryLinks, renderPage } from './render.mjs';

test('the pinned extract preserves articles, sources, and issue teasers', () => {
  const documents = extractIssue();
  const manifest = createManifest(
    documents.map((doc) => ({ ...doc, _rev: 'import' })),
    'preview',
  );
  assert.equal(documents.length, 9);
  assert.ok(documents.every(({ _id }) => _id.startsWith('drafts.')));
  assert.deepEqual(
    manifest.sampleIssue.stories.map(({ article }) => article.slug),
    ['sunday-wind-down', 'training-on-a-busy-week', 'questions-before-bloodwork'],
  );
  assert.match(manifest.articles[0].bodyHtml, /<h2>Close out the week on paper<\/h2>/);
  assert.equal(
    manifest.sampleIssue.stories[1].teaser,
    'Put training on the calendar and give yourself a shorter version for crowded days.',
  );
  assert.equal(manifest.articles[0].sources[0].label, 'NIH · Healthy sleep habits');
  assert.ok(manifest.articles.every((doc) => doc.draft));
});

test('the import is resumable and preserves existing editor changes', async (t) => {
  const originalDataset = process.env.SANITY_DATASET;
  process.env.SANITY_DATASET = 'editorial-test';
  t.after(() => {
    if (originalDataset === undefined) delete process.env.SANITY_DATASET;
    else process.env.SANITY_DATASET = originalDataset;
  });
  const documents = extractIssue();
  const original = {
    ...documents[0],
    _id: documents[0]._id.slice('drafts.'.length),
    title: 'Edited section',
  };
  const stored = new Map([[original._id, original]]);
  const client = {
    datasets: { list: async () => [{ name: 'editorial-test', aclMode: 'private' }] },
    fetch: async () => [...stored.values()],
    transaction() {
      const pending = [];
      return {
        createIfNotExists(doc) {
          pending.push(doc);
          return this;
        },
        async commit() {
          for (const doc of pending) if (!stored.has(doc._id)) stored.set(doc._id, doc);
        },
      };
    },
  };
  assert.deepEqual(await importDrafts(client, documents), { imported: 8, existing: 1 });
  assert.deepEqual(await importDrafts(client, documents), { imported: 0, existing: 9 });
  assert.equal(stored.get(original._id).title, 'Edited section');
  client.datasets.list = async () => [{ name: 'editorial-test', aclMode: 'public' }];
  await assert.rejects(importDrafts(client, documents), /must be private/);
});

test('the manifest rejects draft leakage, broken references, duplicate slugs and missing qualified review', () => {
  assert.throws(() => createManifest(fixtures('preview'), 'published'), /Draft returned/);
  const documents = fixtures('published');
  const firstArticle = documents.find(({ _type }) => _type === 'article');
  assert.throws(
    () => createManifest([...documents, { ...firstArticle, _id: 'different' }], 'published'),
    /Duplicate slug/,
  );
  assert.throws(
    () =>
      createManifest(
        documents.filter((doc) => doc !== firstArticle),
        'published',
      ),
    /Missing referenced issue story/,
  );
  delete documents.find((doc) => doc.requiresMedicalReview).reviewer;
  assert.throws(() => createManifest(documents, 'published'), /Missing reviewer name/);
  for (const href of [
    'javascript:alert(1)',
    '//external.example/',
    '/\\external.example/',
    'https://user@example.com',
  ]) {
    assert.throws(() => safeLink(href));
  }
});

test('withdrawing a story removes its route and links, and corrections render as text', () => {
  const withdrawn = 'article-training-on-a-busy-week';
  const documents = fixtures('published').filter(({ _id }) => _id !== withdrawn);
  const issue = documents.find(({ _type }) => _type === 'issue');
  issue.stories = issue.stories.filter(({ article }) => article._ref !== withdrawn);
  documents.find(({ _type }) => _type === 'article').corrections = [
    { date: '2026-11-30', note: 'Escaped <script>example</script>.' },
  ];
  const reviewed = documents.find((doc) => doc.requiresMedicalReview);
  reviewed.reviewer.reviewedAt = '2026-12-01';
  const manifest = createManifest(documents, 'published');
  assert.ok(!manifest.pages.some(({ path }) => path.includes('training-on-a-busy-week')));
  for (const page of manifest.pages) {
    assert.doesNotMatch(
      renderPage(page, manifest, 'published'),
      /href="[^"]*training-on-a-busy-week/,
    );
  }
  assert.doesNotMatch(renderEntryLinks('<!-- editorial:section-raw-sugar -->', manifest), /href=/);
  assert.match(
    renderPage(manifest.articles[0], manifest, 'published'),
    /Escaped &lt;script&gt;example/,
  );
  assert.doesNotMatch(renderEntryLinks('<!-- editorial:sample-story -->', manifest), /all three/);
});

test('Vite emits the appropriate HTML and metadata for all three modes', async (t) => {
  const previous = { ...process.env };
  t.after(() => {
    for (const key of ['SD_EDITORIAL_MODE', 'SD_EDITORIAL_SOURCE', 'SD_PRODUCTION_DOMAIN']) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  process.env.SD_EDITORIAL_SOURCE = 'fixture';
  process.env.SD_PRODUCTION_DOMAIN = 'fixture.example';
  for (const mode of ['hidden', 'preview', 'published']) {
    process.env.SD_EDITORIAL_MODE = mode;
    const result = await build({
      mode: mode === 'preview' ? 'staging' : 'production',
      logLevel: 'silent',
      build: { write: false },
    });
    const output = new Map(result.output.map((file) => [file.fileName, file.source ?? file.code]));
    const article = output.get('articles/sunday-wind-down/index.html');
    const issue = output.get('issues/01/index.html');
    const home = output.get('index.html');
    assert.equal(Boolean(article && issue), mode !== 'hidden');
    assert.equal(output.has('articles/preview-only/index.html'), mode === 'preview');
    assert.equal(/href="\/issues\/01\//.test(home), mode !== 'hidden');
    assert.ok(![...output.keys()].some((path) => path.startsWith('.editorial-build/')));
    assert.doesNotMatch(
      [...output.values()].filter((value) => typeof value === 'string').join(' '),
      /SANITY_READ_TOKEN|api\.sanity\.io/,
    );
    if (mode === 'preview') {
      assert.match(article, /Unpublished fixture edit/);
      assert.match(article, /name="robots" content="noindex"/);
      assert.ok(!output.has('sitemap.xml'));
      assert.match(output.get('robots.txt'), /Disallow: \//);
    }
    if (mode === 'published') {
      assert.match(article, /Published fixture text/);
      assert.doesNotMatch(article, /Unpublished fixture edit|noindex/);
      assert.match(
        article,
        /rel="canonical" href="https:\/\/fixture\.example\/articles\/sunday-wind-down\//,
      );
      assert.match(output.get('sitemap.xml'), /\/issues\/01\/<\/loc>/);
      assert.doesNotMatch(output.get('sitemap.xml'), /preview-only/);
    }
  }
});

test('the Cloudflare production build cannot use editorial fixtures', async (t) => {
  const keys = [
    'SD_EDITORIAL_MODE',
    'SD_EDITORIAL_SOURCE',
    'SD_CLOUDFLARE_BUILD',
    'SD_PRODUCTION_DOMAIN',
  ];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  Object.assign(process.env, {
    SD_EDITORIAL_MODE: 'published',
    SD_EDITORIAL_SOURCE: 'fixture',
    SD_CLOUDFLARE_BUILD: '1',
    SD_PRODUCTION_DOMAIN: 'fixture.example',
  });
  await assert.rejects(
    build({ mode: 'production', logLevel: 'silent', build: { write: false } }),
    /Published Cloudflare artifacts require Sanity content/,
  );
});
