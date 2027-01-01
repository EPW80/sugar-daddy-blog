import { createClient } from '@sanity/client';

export const apiVersion = '2025-02-19';
// topics and description match the section cards on the home page.
export const sections = {
  'raw-sugar': {
    image: 'sd-c1.svg',
    link: 'Read the training story',
    topics: 'Fitness, strength and training',
    description:
      'Real programs and heavier lifts. Workouts built for men with jobs, kids and bad knees.',
  },
  'sugar-levels': {
    image: 'sd-c2.svg',
    topics: 'Nutrition, metabolism and bloodwork',
    description: 'Know your numbers. Eat like an adult. What your labs are actually telling you.',
  },
  'daddy-issues': {
    image: 'sd-c3.svg',
    topics: 'Mental health, stress and mindset',
    description:
      'Stress, burnout, anger, loneliness. The stuff men don’t talk about, talked about.',
  },
  'sweet-dreams': {
    image: 'sd-c4.svg',
    link: 'Read the sleep story',
    topics: 'Sleep, recovery and longevity',
    description:
      'Better sleep, faster recovery, and the habits that keep you in the game longer.',
  },
  'sugar-coat': {
    image: 'sd-c5.svg',
    link: 'Read the skin story',
    topics: 'Grooming, skin and style',
    description:
      'Skin, hair, beard and fit. Look like you have your life together, then actually do.',
  },
};
export const sampleIssueSlug = '01';

export function escapeHtml(value) {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character],
  );
}

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

function text(value, label) {
  requireValue(typeof value === 'string' && value.trim(), `Missing ${label}.`);
  return value.trim();
}

function date(value, label) {
  requireValue(
    typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().startsWith(value),
    `Invalid ${label}.`,
  );
}

export function safeLink(value, external = false) {
  requireValue(
    typeof value === 'string' && value === value.trim() && !/[\\\s]/.test(value),
    'Invalid editorial URL.',
  );
  if (!external && /^(?:\/(?!\/)|#)/.test(value)) return value;
  const url = URL.parse(value);
  requireValue(
    url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password,
    'Editorial URL must use HTTP or HTTPS.',
  );
  return url.href;
}

const formats = {
  normal: 'p',
  h2: 'h2',
  h3: 'h3',
  blockquote: 'blockquote',
};
const decorators = { strong: 'strong', em: 'em', code: 'code' };

function renderSpan(span, links) {
  requireValue(span?._type === 'span' && typeof span.text === 'string', 'Unsupported body span.');
  let html = escapeHtml(span.text).replaceAll('\n', '<br>');
  for (const mark of span.marks ?? []) {
    if (links.has(mark)) html = `<a href="${escapeHtml(links.get(mark))}">${html}</a>`;
    else {
      const tag = Object.hasOwn(decorators, mark) && decorators[mark];
      requireValue(tag, 'Unsupported body mark.');
      html = `<${tag}>${html}</${tag}>`;
    }
  }
  return html;
}

function renderBody(blocks) {
  requireValue(Array.isArray(blocks) && blocks.length, 'Missing article body.');
  return blocks
    .map((block) => {
      const style = block?.style ?? 'normal';
      const tag = Object.hasOwn(formats, style) && formats[style];
      requireValue(
        block?._type === 'block' &&
          tag &&
          !block.listItem &&
          Array.isArray(block.children) &&
          block.children.length,
        'Unsupported body block.',
      );
      const links = new Map(
        (block.markDefs ?? []).map((definition) => {
          requireValue(definition._type === 'link', 'Unsupported body annotation.');
          return [definition._key, safeLink(definition.href)];
        }),
      );
      return `<${tag}>${block.children.map((span) => renderSpan(span, links)).join('')}</${tag}>`;
    })
    .join('\n');
}

const baseId = (id) => id?.replace(/^drafts\./, '');
const referenceId = (reference) => baseId(reference?._ref);

function common(doc, mode) {
  const slug = doc.slug?.current;
  requireValue(
    typeof slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug),
    'Invalid slug.',
  );
  requireValue(
    typeof doc._id === 'string' && typeof doc._rev === 'string',
    'Missing document identity.',
  );
  requireValue(!doc._id.startsWith('versions.'), 'Unexpected release version.');
  const draft = (doc._originalId ?? doc._id).startsWith('drafts.');
  requireValue(mode !== 'published' || !draft, 'Draft returned for published build.');
  return { ...doc, slug, draft, title: text(doc.title, 'title') };
}

function article(doc, sectionById, mode) {
  const section = sectionById.get(referenceId(doc.section));
  requireValue(section, 'Missing referenced section.');
  text(doc.dek, 'dek');
  text(doc.byline, 'byline');
  requireValue(
    typeof doc.requiresMedicalReview === 'boolean',
    'Choose whether medical review is required.',
  );
  if (mode === 'published' || doc.publicationDate) date(doc.publicationDate, 'publication date');
  requireValue(Array.isArray(doc.sources) && doc.sources.length, 'Missing sources.');
  const sources = doc.sources.map((source) => ({
    label: text(source.label, 'source label'),
    url: safeLink(source.url, true),
  }));
  if (doc.reviewer || (doc.requiresMedicalReview && mode === 'published')) {
    text(doc.reviewer?.name, 'reviewer name');
    text(doc.reviewer?.credentials, 'reviewer credentials');
    date(doc.reviewer?.reviewedAt, 'review date');
  }
  const corrections = (doc.corrections ?? []).map((correction) => {
    date(correction.date, 'correction date');
    text(correction.note, 'correction note');
    return correction;
  });
  return {
    ...doc,
    section,
    sources,
    corrections,
    bodyHtml: renderBody(doc.body),
    path: `/articles/${doc.slug}/`,
  };
}

function issue(doc, articleById, mode) {
  text(doc.dek, 'dek');
  if (mode === 'published' || doc.publicationDate) date(doc.publicationDate, 'publication date');
  requireValue(Array.isArray(doc.stories) && doc.stories.length, 'Missing issue stories.');
  const seen = new Set();
  const stories = doc.stories.map((story) => {
    const id = referenceId(story.article);
    const storyArticle = articleById.get(id);
    requireValue(storyArticle, 'Missing referenced issue story.');
    requireValue(!seen.has(id), 'Duplicate issue story.');
    seen.add(id);
    return { article: storyArticle, teaser: text(story.teaser, 'issue teaser') };
  });
  const lead = articleById.get(referenceId(doc.lead));
  requireValue(lead && seen.has(baseId(lead._id)), 'Lead story must be in the issue.');
  return { ...doc, lead, stories, path: `/issues/${doc.slug}/` };
}

function validate(doc, operation) {
  try {
    return operation();
  } catch (error) {
    throw new Error(`Editorial document ${doc?._id ?? '(missing id)'}: ${error.message}`, {
      cause: error,
    });
  }
}

export function createManifest(documents, mode) {
  requireValue(Array.isArray(documents), 'Invalid Sanity response.');
  const slugs = new Set();
  const ids = new Set();
  const normalized = documents.map((doc) =>
    validate(doc, () => {
      const record = common(doc, mode);
      const key = `${doc._type}/${record.slug}`;
      const id = baseId(doc._id);
      requireValue(!slugs.has(key), `Duplicate slug ${record.slug}.`);
      requireValue(!ids.has(id), 'Duplicate document ID.');
      slugs.add(key);
      ids.add(id);
      return record;
    }),
  );
  const sectionById = new Map();
  for (const doc of normalized.filter((doc) => doc._type === 'section')) {
    requireValue(Object.hasOwn(sections, doc.slug), `Unknown section ${doc.slug}.`);
    sectionById.set(baseId(doc._id), { ...doc, ...sections[doc.slug] });
  }
  if (mode !== 'hidden') {
    requireValue(sectionById.size === Object.keys(sections).length, 'Missing editorial sections.');
  }
  const articles = normalized
    .filter((doc) => doc._type === 'article')
    .map((doc) => validate(doc, () => article(doc, sectionById, mode)));
  // A section gets its own page once it has a story, so no empty page is published.
  const sectionPages = [...sectionById.values()].filter((section) =>
    articles.some((doc) => doc.section === section),
  );
  for (const section of sectionPages) {
    section.path = `/sections/${section.slug}/`;
    section.articles = articles.filter((doc) => doc.section === section);
  }
  const articleById = new Map(articles.map((doc) => [baseId(doc._id), doc]));
  const issues = normalized
    .filter((doc) => doc._type === 'issue')
    .map((doc) => validate(doc, () => issue(doc, articleById, mode)))
    .sort((left, right) => right.slug.localeCompare(left.slug, 'en', { numeric: true }));
  return {
    articles,
    issues,
    sections: sectionPages,
    pages: [...issues, ...articles, ...sectionPages],
    currentIssue: issues[0],
    sampleIssue: issues.find(({ slug }) => slug === sampleIssueSlug),
    articleById,
    revisions: Object.fromEntries(normalized.map((doc) => [doc._originalId ?? doc._id, doc._rev])),
  };
}

export function sanityClient(token, perspective) {
  const { SANITY_PROJECT_ID: projectId, SANITY_DATASET: dataset } = process.env;
  requireValue(
    projectId && dataset && token,
    'Set SANITY_PROJECT_ID, SANITY_DATASET and the Sanity token.',
  );
  return createClient({
    projectId,
    dataset,
    token,
    apiVersion,
    useCdn: false,
    perspective,
    timeout: 15000,
  });
}

export async function assertPrivateDataset(client) {
  let datasets;
  try {
    datasets = await client.datasets.list();
  } catch {
    throw new Error('Could not verify Sanity dataset visibility.');
  }
  const dataset = datasets.find(({ name }) => name === process.env.SANITY_DATASET);
  requireValue(dataset?.aclMode === 'private', 'The editorial dataset must be private.');
}

// Fetch only the fields createManifest validates or renders. Portable Text,
// references, and nested objects are passed through as Sanity supplies them.
export const editorialQuery =
  '*[_type in ["section", "article", "issue"]]{_id,_rev,_type,_originalId,slug,title,dek,byline,body,sources,reviewer,corrections,publicationDate,stories,lead,section,related,requiresMedicalReview,seo}';

export async function loadManifest(mode, source, clientFactory = sanityClient) {
  if (mode === 'hidden') return createManifest([], mode);
  if (source === 'fixture') {
    const { fixtures } = await import('./fixture.mjs');
    return createManifest(fixtures(mode), mode);
  }
  const client = await clientFactory(
    process.env.SANITY_READ_TOKEN,
    mode === 'preview' ? 'drafts' : 'published',
  );
  await assertPrivateDataset(client);
  let documents;
  try {
    documents = await client.fetch(editorialQuery);
  } catch (error) {
    // Provider errors can contain request details. Log only the safe status code.
    const status = Number.isInteger(error?.statusCode) ? ` (${error.statusCode})` : '';
    throw new Error(`Sanity content request failed${status}.`);
  }
  return createManifest(documents, mode);
}
