import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'vite';
import { createManifest, editorialQuery, loadManifest, safeLink } from './content.mjs';
import { fixtures } from './fixture.mjs';
import { extractIssue, importDrafts } from './import.mjs';
import { renderEntryLinks, renderPage } from './render.mjs';
import { preflight, seedDocuments } from './seed.mjs';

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
  const unrelated = { _id: 'other-article', _type: 'article', slug: { current: 'other-story' } };
  const stored = new Map([
    [original._id, original],
    [unrelated._id, unrelated],
  ]);
  let commits = 0;
  const client = {
    datasets: { list: async () => [{ name: 'editorial-test', aclMode: 'private' }] },
    fetch: async (query, { ids, types, slugs }) => {
      assert.match(query, /_id in \$ids \|\| \(_type in \$types && slug\.current in \$slugs\)/);
      assert.equal(ids.length, documents.length * 2);
      assert.ok(ids.includes(original._id));
      assert.ok(ids.includes(documents[0]._id));
      assert.deepEqual(types, ['section', 'article', 'issue']);
      assert.ok(!slugs.includes(unrelated.slug.current));
      return [...stored.values()].filter(
        (doc) =>
          ids.includes(doc._id) || (types.includes(doc._type) && slugs.includes(doc.slug?.current)),
      );
    },
    transaction() {
      const pending = [];
      return {
        createIfNotExists(doc) {
          pending.push(doc);
          return this;
        },
        async commit() {
          commits += 1;
          for (const doc of pending) if (!stored.has(doc._id)) stored.set(doc._id, doc);
        },
      };
    },
  };
  assert.deepEqual(await importDrafts(client, documents), { imported: 8, existing: 1 });
  assert.deepEqual(await importDrafts(client, documents), { imported: 0, existing: 9 });
  assert.equal(stored.get(original._id).title, 'Edited section');
  stored.set('conflicting-section', { ...original, _id: 'conflicting-section' });
  await assert.rejects(importDrafts(client, documents), /already uses the identity or slug/);
  stored.delete('conflicting-section');
  stored.set(original._id, { ...original, _type: 'other', slug: undefined });
  await assert.rejects(importDrafts(client, documents), /already uses the identity or slug/);
  assert.equal(commits, 1);
  client.datasets.list = async () => [{ name: 'editorial-test', aclMode: 'public' }];
  await assert.rejects(importDrafts(client, documents), /must be private/);
});

test('seeded drafts fill the empty sections and still require editorial sign-off', () => {
  const seeded = seedDocuments();
  assert.deepEqual(
    seeded.map(({ _id }) => _id),
    [
      'drafts.sd-article-when-stress-becomes-burnout',
      'drafts.sd-article-a-five-minute-skin-routine',
    ],
  );
  const manifest = preflight(seeded);
  const home = renderEntryLinks(
    ['raw-sugar', 'sugar-levels', 'daddy-issues', 'sweet-dreams', 'sugar-coat']
      .map((slug) => `<!-- editorial:section-${slug} -->`)
      .join('\n'),
    manifest,
  );
  assert.equal(home.match(/class="sd-card__story sd-link"/g).length, 5);
  assert.match(
    home,
    /href="\/articles\/when-stress-becomes-burnout\/">When stress becomes burnout/,
  );
  assert.match(home, /href="\/articles\/a-five-minute-skin-routine\/">Read the skin story/);
  for (const doc of seeded) {
    const published = { ...doc, _id: doc._id.slice('drafts.'.length), _rev: 'seed' };
    const sections = extractIssue()
      .filter(({ _type }) => _type === 'section')
      .map((section) => ({ ...section, _id: section._id.slice('drafts.'.length), _rev: 'seed' }));
    assert.throws(
      () => createManifest([...sections, published], 'published'),
      /Invalid publication date/,
    );
    if (doc.requiresMedicalReview) {
      assert.throws(
        () =>
          createManifest(
            [...sections, { ...published, publicationDate: '2026-12-12' }],
            'published',
          ),
        /Missing reviewer name/,
      );
    }
  }
});

test('an issue story keeps its section card ahead of newer articles outside the issue', () => {
  const documents = fixtures('published');
  const newer = {
    ...documents.find(({ _id }) => _id === 'article-training-on-a-busy-week'),
    _id: 'article-newer-training',
    slug: { current: 'newer-training' },
    title: 'Newer training story',
    publicationDate: '2026-12-10',
  };
  const manifest = createManifest([...documents, newer], 'published');
  const card = renderEntryLinks('<!-- editorial:section-raw-sugar -->', manifest);
  assert.match(card, /\/articles\/training-on-a-busy-week\//);
  manifest.currentIssue.stories = manifest.currentIssue.stories.filter(
    ({ article }) => article.section.slug !== 'raw-sugar',
  );
  assert.match(
    renderEntryLinks('<!-- editorial:section-raw-sugar -->', manifest),
    /\/articles\/newer-training\//,
  );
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
  // Raw Sugar has no other story, so its section page is withdrawn too.
  assert.ok(!manifest.pages.some(({ path }) => path === '/sections/raw-sugar/'));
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
  const empty = '<!-- editorial:catalog-empty -->';
  assert.equal(renderEntryLinks(empty, { articles: manifest.articles }), '');
  assert.match(renderEntryLinks(empty, { articles: [] }), /href="\/sunday-reset\/"/);
});

test('Sanity-backed builds verify dataset privacy once, then run one projected fetch', async (t) => {
  const originalDataset = process.env.SANITY_DATASET;
  const originalToken = process.env.SANITY_READ_TOKEN;
  process.env.SANITY_DATASET = 'editorial-test';
  process.env.SANITY_READ_TOKEN = 'test-token';
  t.after(() => {
    for (const [key, original] of [
      ['SANITY_DATASET', originalDataset],
      ['SANITY_READ_TOKEN', originalToken],
    ]) {
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    }
  });
  const calls = [];
  const client = {
    datasets: {
      list: async () => {
        calls.push('visibility');
        return [{ name: 'editorial-test', aclMode: 'private' }];
      },
    },
    fetch: async (query) => {
      calls.push('fetch');
      assert.equal(query, editorialQuery);
      return fixtures('preview');
    },
  };
  const manifest = await loadManifest('preview', 'sanity', async (token, perspective) => {
    assert.ok(token);
    calls.push(`client:${perspective}`);
    return client;
  });
  assert.deepEqual(calls, ['client:drafts', 'visibility', 'fetch']);
  assert.equal(manifest.articles.length, 4);
  const draftOnly = manifest.articles.find(({ slug }) => slug === 'preview-only');
  assert.ok(draftOnly?.draft);
  assert.equal(manifest.revisions['drafts.article-sunday-wind-down'], 'fixture-draft');
});

test('a dataset that cannot be verified fails before any content fetch', async (t) => {
  const originalDataset = process.env.SANITY_DATASET;
  process.env.SANITY_DATASET = 'editorial-test';
  t.after(() => {
    if (originalDataset === undefined) delete process.env.SANITY_DATASET;
    else process.env.SANITY_DATASET = originalDataset;
  });
  let fetches = 0;
  const client = {
    datasets: { list: async () => [{ name: 'editorial-test', aclMode: 'public' }] },
    fetch: async () => {
      fetches += 1;
      return [];
    },
  };
  await assert.rejects(
    loadManifest('published', 'sanity', () => client),
    /must be private/,
  );
  client.datasets.list = async () => {
    throw new Error('network down');
  };
  await assert.rejects(
    loadManifest('published', 'sanity', () => client),
    /dataset visibility/,
  );
  assert.equal(fetches, 0);
});

test('hidden and fixture builds perform zero Sanity operations', async () => {
  let clients = 0;
  const clientFactory = () => {
    clients += 1;
    throw new Error('Sanity must not be contacted');
  };
  const hidden = await loadManifest('hidden', 'sanity', clientFactory);
  assert.deepEqual([hidden.articles, hidden.issues], [[], []]);
  await loadManifest('preview', 'fixture', clientFactory);
  await loadManifest('published', 'fixture', clientFactory);
  assert.equal(clients, 0);
});

test('the projection preserves draft labels, revisions, related links, review and SEO', () => {
  const fields = editorialQuery
    .slice(editorialQuery.indexOf('{') + 1, -1)
    .split(',')
    .map((field) => field.trim());
  for (const mode of ['preview', 'published']) {
    const documents = fixtures(mode);
    documents.find(({ _type }) => _type === 'article').seo = {
      description: 'Custom SEO description.',
      ogTitle: 'Custom OG title',
      ogDescription: 'Custom OG description.',
    };
    const projected = documents.map((doc) =>
      Object.fromEntries(
        fields.filter((field) => field in doc).map((field) => [field, doc[field]]),
      ),
    );
    const manifest = createManifest(projected, mode);
    const page = renderPage(manifest.articles[0], manifest, mode);
    assert.match(page, /Read next/);
    assert.match(page, /Custom SEO description/);
    assert.match(page, /Custom OG title/);
    assert.match(page, /Custom OG description/);
    if (mode === 'preview') {
      assert.match(page, /data-editorial-draft/);
      assert.equal(manifest.revisions['drafts.article-sunday-wind-down'], 'fixture-draft');
    } else {
      assert.doesNotMatch(page, /data-editorial-draft/);
      assert.equal(manifest.revisions['article-sunday-wind-down'], 'fixture-published');
      assert.ok(Object.keys(manifest.revisions).every((id) => !id.startsWith('drafts.')));
      delete projected.find((doc) => doc.requiresMedicalReview).reviewer;
      assert.throws(() => createManifest(projected, mode), /Missing reviewer name/);
    }
  }
});

test('sections with stories get their own page, linked from their articles', () => {
  const manifest = createManifest(fixtures('published'), 'published');
  assert.deepEqual(
    manifest.sections.map(({ path }) => path),
    ['/sections/raw-sugar/', '/sections/sugar-levels/', '/sections/sweet-dreams/'],
  );
  assert.ok(manifest.pages.includes(manifest.sections[0]));
  const page = renderPage(manifest.sections[0], manifest, 'published');
  assert.match(page, /<title>Raw Sugar: fitness, strength and training — Sugar Daddy<\/title>/);
  assert.match(page, /<h1>Raw Sugar<\/h1>/);
  assert.match(page, /href="\/articles\/training-on-a-busy-week\/"/);
  assert.doesNotMatch(page, /Cover story/);
  const article = renderPage(manifest.articles[1], manifest, 'published');
  assert.match(article, /<a href="\/sections\/raw-sugar\/">Raw Sugar<\/a>/);
});

test('structured data describes each page and needs the site URL', () => {
  const documents = fixtures('published');
  const reviewed = documents.find((doc) => doc.requiresMedicalReview);
  reviewed.title = 'Questions </script><script>alert(1)</script>';
  reviewed.corrections = [{ date: '2026-12-02', note: 'Updated a source.' }];
  const manifest = createManifest(documents, 'published');
  const siteUrl = 'https://fixture.example';
  const data = (record) => {
    const html = renderPage(record, manifest, 'published', siteUrl);
    const scripts = html.match(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g);
    assert.equal(scripts.length, 1);
    const json = scripts[0].replace(/^<script[^>]*>|<\/script>$/g, '');
    assert.doesNotMatch(json, /</);
    return JSON.parse(json)['@graph'];
  };
  for (const page of manifest.pages) {
    assert.doesNotMatch(renderPage(page, manifest, 'published'), /application\/ld\+json/);
  }
  const [webPage, article] = data(
    manifest.articles.find(({ slug }) => slug === 'questions-before-bloodwork'),
  );
  assert.equal(article['@type'], 'Article');
  assert.equal(article.datePublished, '2026-11-29');
  assert.equal(article.dateModified, '2026-12-02');
  assert.equal(article.author.url, `${siteUrl}/editorial-standards/`);
  assert.equal(article.isPartOf.url, `${siteUrl}/issues/01/`);
  assert.equal(article.citation[0].url, 'https://example.com/source');
  assert.equal(webPage.reviewedBy.name, 'Example Reviewer');
  assert.equal(webPage.lastReviewed, '2026-11-27');
  assert.deepEqual(
    webPage.breadcrumb.itemListElement.map(({ item }) => item),
    [
      `${siteUrl}/`,
      `${siteUrl}/sections/sugar-levels/`,
      `${siteUrl}/articles/questions-before-bloodwork/`,
    ],
  );
  const [unreviewed] = data(manifest.articles[0]);
  assert.ok(!('reviewedBy' in unreviewed));
  const [collection] = data(manifest.sections[0]);
  assert.equal(collection['@type'], 'CollectionPage');
  assert.deepEqual(
    collection.mainEntity.itemListElement.map(({ url }) => url),
    [`${siteUrl}/articles/training-on-a-busy-week/`],
  );
  const [issue] = data(manifest.currentIssue);
  assert.equal(issue.mainEntity.itemListElement.length, 3);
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
    const section = output.get('sections/sweet-dreams/index.html');
    assert.equal(Boolean(article && issue && section), mode !== 'hidden');
    assert.equal(output.has('articles/preview-only/index.html'), mode === 'preview');
    assert.equal(/href="\/issues\/01\//.test(home), mode !== 'hidden');
    assert.equal(/First stories are on the way/.test(home), mode === 'hidden');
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
      assert.doesNotMatch(article, /application\/ld\+json/);
    }
    if (mode === 'published') {
      assert.match(article, /Published fixture text/);
      assert.match(article, /Published <time datetime="2026-11-29">November 29, 2026<\/time>/);
      assert.doesNotMatch(article, /Unpublished fixture edit|noindex/);
      assert.match(
        article,
        /rel="canonical" href="https:\/\/fixture\.example\/articles\/sunday-wind-down\//,
      );
      assert.match(output.get('sitemap.xml'), /\/issues\/01\/<\/loc>/);
      assert.doesNotMatch(output.get('sitemap.xml'), /preview-only/);
      assert.match(output.get('sitemap.xml'), /\/sections\/sweet-dreams\/<\/loc>/);
      assert.match(
        section,
        /rel="canonical" href="https:\/\/fixture\.example\/sections\/sweet-dreams\//,
      );
      assert.match(article, /"@type":"Article"/);
      assert.match(home, /"@type":"WebSite"/);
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
