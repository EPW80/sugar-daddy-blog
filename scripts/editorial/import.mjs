import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { parse } from 'parse5';
import { assertPrivateDataset, createManifest, sanityClient, sections } from './content.mjs';

const sourceCommit = '817f132758dc6236c70d71aecb5bc6c6a9290d35';
const issueSlug = '01';
const get = (node, key) => node.attrs?.find(({ name }) => name === key)?.value;
const hasClass = (node, name) => get(node, 'class')?.split(/\s+/).includes(name);
const text = (node) =>
  node.nodeName === '#text' ? node.value : (node.childNodes ?? []).map(text).join('');
const plain = (node) => text(node).replace(/\s+/g, ' ').trim();

function findAll(node, predicate) {
  return [
    ...(predicate(node) ? [node] : []),
    ...(node.childNodes ?? []).flatMap((child) => findAll(child, predicate)),
  ];
}

function one(node, predicate, label) {
  const nodes = findAll(node, predicate);
  if (nodes.length !== 1) throw new Error(`Expected one ${label}, got ${nodes.length}.`);
  return nodes[0];
}

function readSource(path) {
  return parse(execFileSync('git', ['show', `${sourceCommit}:${path}`], { encoding: 'utf8' }));
}

function metadataValues(doc) {
  return ['description', 'og:title', 'og:description'].map((name) =>
    get(
      one(
        doc,
        (node) => node.tagName === 'meta' && (get(node, 'name') ?? get(node, 'property')) === name,
        name,
      ),
      'content',
    ),
  );
}

function metadata(doc) {
  const [description, ogTitle, ogDescription] = metadataValues(doc);
  return { description, ogTitle, ogDescription };
}

function identity(type, slug, source) {
  return {
    _id: `drafts.sd-${type}-${slug}`,
    _type: type,
    slug: { _type: 'slug', current: slug },
    migrationSource: `${sourceCommit}:${source}`,
  };
}

export const ref = (type, slug) => ({
  _type: 'reference',
  _ref: `sd-${type}-${slug}`,
  _weak: true,
  _strengthenOnPublish: { type },
});
const articleSlug = (path) => {
  const slug = /^\/articles\/([a-z0-9-]+)\/$/.exec(path)?.[1];
  if (!slug) throw new Error('Unexpected article path in the pinned issue.');
  return slug;
};

function body(doc) {
  const body = one(doc, (node) => hasClass(node, 'sd-editorial__body'), 'body');
  const tags = { p: 'normal', h2: 'h2', h3: 'h3', blockquote: 'blockquote' };
  return body.childNodes
    .filter((node) => node.nodeName !== '#text' || node.value.trim())
    .map((node, index) => {
      const style = Object.hasOwn(tags, node.tagName) && tags[node.tagName];
      if (!style || node.childNodes.some((child) => child.nodeName !== '#text')) {
        throw new Error('The pinned source contains unhandled body markup.');
      }
      return {
        _type: 'block',
        _key: `block-${index}`,
        style,
        markDefs: [],
        children: [{ _type: 'span', _key: 'text', text: plain(node), marks: [] }],
      };
    });
}

function readArticle(slug, section) {
  const path = `articles/${slug}/index.html`;
  const doc = readSource(path);
  const sources = one(doc, (node) => get(node, 'aria-labelledby') === 'sources', 'source notes');
  const related = one(doc, (node) => get(node, 'aria-labelledby') === 'related', 'related notes');
  return {
    ...identity('article', slug, path),
    title: plain(one(doc, (node) => node.tagName === 'h1', 'article heading')),
    dek: plain(one(doc, (node) => hasClass(node, 'sd-editorial__dek'), 'dek')),
    byline: plain(
      one(doc, (node) => get(node, 'href') === '/editorial-standards/#editors', 'byline'),
    ),
    section: ref('section', section),
    body: body(doc),
    seo: metadata(doc),
    requiresMedicalReview: slug === 'questions-before-bloodwork',
    sources: findAll(sources, (node) => node.tagName === 'a').map((node, index) => ({
      _type: 'source',
      _key: `source-${index}`,
      label: plain(node),
      url: get(node, 'href'),
    })),
    related: findAll(related, (node) => get(node, 'href')?.startsWith('/articles/')).map((node) => {
      const slug = articleSlug(get(node, 'href'));
      return { _type: 'reference', _ref: `sd-article-${slug}`, _key: slug, _weak: true };
    }),
  };
}

export function extractIssue() {
  const home = readSource('index.html');
  const sectionDocs = Object.keys(sections).map((slug) => {
    const anchor = `sd-section-${slug}`;
    const card = one(home, (node) => get(node, 'id') === anchor, anchor);
    return {
      ...identity('section', slug, `index.html#${anchor}`),
      title: plain(one(card, (node) => hasClass(node, 'sd-card__title'), 'section title')),
    };
  });
  const path = `issues/${issueSlug}/index.html`;
  const doc = readSource(path);
  const articleDocs = [];
  let lead;
  const stories = findAll(doc, (node) => hasClass(node, 'sd-issue__story')).map((node) => {
    const slug = articleSlug(get(node, 'href'));
    const label = plain(
      one(node, (child) => hasClass(child, 'sd-editorial__label'), 'story label'),
    );
    const section = sectionDocs.find(({ title }) => title === label.split(' · ')[0]);
    if (!section) throw new Error('Unrecognized issue story section.');
    if (label.endsWith(' · Cover story')) {
      if (lead) throw new Error('Multiple source cover stories.');
      lead = ref('article', slug);
    }
    articleDocs.push(readArticle(slug, section.slug.current));
    return {
      _type: 'story',
      _key: slug,
      article: ref('article', slug),
      teaser: plain(
        one(
          node,
          (child) => child.tagName === 'p' && !hasClass(child, 'sd-editorial__label'),
          'story teaser',
        ),
      ),
    };
  });
  if (articleDocs.length !== 3 || !lead) throw new Error('Unexpected source issue inventory.');
  const issue = {
    ...identity('issue', issueSlug, path),
    title: plain(one(doc, (node) => node.tagName === 'h1', 'issue heading')),
    dek: plain(one(doc, (node) => hasClass(node, 'sd-editorial__dek'), 'issue dek')),
    seo: metadata(doc),
    lead,
    stories,
  };
  const documents = [...sectionDocs, ...articleDocs, issue];
  createManifest(
    documents.map((doc) => ({ ...doc, _rev: 'import-preflight' })),
    'preview',
  );
  return documents;
}

function mapping(documents) {
  return documents.map(({ _id, migrationSource }) => ({ id: _id, source: migrationSource }));
}

export async function importDrafts(client, documents) {
  await assertPrivateDataset(client);

  const existing = await client.fetch(
    '*[_id in $ids || (_type in $types && slug.current in $slugs)]{_id, _type, slug{current}, migrationSource}',
    {
      ids: documents.flatMap(({ _id }) => [_id, _id.replace(/^drafts\./, '')]),
      types: [...new Set(documents.map(({ _type }) => _type))],
      slugs: [...new Set(documents.map(({ slug }) => slug.current))],
    },
  );
  const found = new Set();
  for (const doc of documents) {
    const publishedId = doc._id.replace(/^drafts\./, '');
    for (const record of existing) {
      const sameId = record._id === publishedId || record._id === doc._id;
      const sameSlug = record._type === doc._type && record.slug?.current === doc.slug.current;
      const sameImport =
        sameId && record._type === doc._type && record.migrationSource === doc.migrationSource;
      if ((sameId || sameSlug) && !sameImport) {
        throw new Error(`A different document already uses the identity or slug for ${doc._id}.`);
      }
      if (sameId) found.add(doc._id);
    }
  }

  const missing = documents.filter(({ _id }) => !found.has(_id));
  if (missing.length) {
    let transaction = client.transaction();
    for (const doc of missing) transaction = transaction.createIfNotExists(doc);
    await transaction.commit({ visibility: 'sync' });
  }
  return { imported: missing.length, existing: found.size };
}

async function main() {
  const { values } = parseArgs({
    options: { apply: { type: 'boolean' }, output: { type: 'string' } },
  });
  const documents = extractIssue();
  if (values.output) {
    await writeFile(values.output, JSON.stringify(documents, null, 2), { flag: 'wx', mode: 0o600 });
  }
  const result = values.apply
    ? await importDrafts(sanityClient(process.env.SANITY_WRITE_TOKEN, 'raw'), documents)
    : { dryRun: true };
  console.log(JSON.stringify({ ...result, mapping: mapping(documents) }, null, 2));
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    if (Number.isInteger(error?.statusCode))
      console.error(`Sanity import failed (${error.statusCode}).`);
    else console.error(error.message);
    process.exitCode = 1;
  }
}
