import { escapeHtml, safeLink } from './content.mjs';

const newsletter = '<a class="sd-link" href="/inner-circle/">Get the Sunday letter</a>';

function link(record, label = record.title, css = '') {
  return `<a${css ? ` class="${css}"` : ''} href="${record.path}">${escapeHtml(label)}</a>`;
}

const longDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' });

// Content validation guarantees YYYY-MM-DD, which parses as UTC.
function time(date) {
  return `<time datetime="${date}">${longDate.format(new Date(date))}</time>`;
}

function notes(title, id, html) {
  return `<section class="sd-editorial__notes" aria-labelledby="${id}">
    <h2 id="${id}">${title}</h2>
    ${html}
  </section>`;
}

function publication(record, mode) {
  if (mode === 'preview' && record.draft) {
    return '<p class="sd-editorial__byline" data-editorial-draft>Editorial draft</p>';
  }
  if (!record.publicationDate) return '';
  return `<p class="sd-editorial__byline">Published ${time(record.publicationDate)}</p>`;
}

function renderArticle(record, manifest, issue, mode) {
  const related = (record.related ?? [])
    .map(({ _ref }) => manifest.articleById.get(_ref))
    .filter(Boolean);
  const sources = record.sources
    .map(
      ({ url, label }) =>
        `<li><a href="${escapeHtml(safeLink(url, true))}">${escapeHtml(label)}</a></li>`,
    )
    .join('\n');
  const reviewer = record.reviewer
    ? `<p class="sd-editorial__byline">Reviewed by ${escapeHtml(record.reviewer.name)}, ${escapeHtml(record.reviewer.credentials)} on ${time(record.reviewer.reviewedAt)}</p>`
    : '';
  const corrections = record.corrections
    .map(({ date, note }) => `<li>${time(date)} · ${escapeHtml(note)}</li>`)
    .join('\n');
  const byline = escapeHtml(record.byline);
  const sectionHref = record.section.path ?? `/#sd-section-${record.section.slug}`;
  return `<article>
    <header class="sd-editorial__heading">
      <p class="sd-editorial__label"><a href="${sectionHref}">${escapeHtml(record.section.title)}</a>${issue ? ` · ${link(issue)}` : ''}</p>
      <h1>${escapeHtml(record.title)}</h1>
      <p class="sd-editorial__dek">${escapeHtml(record.dek)}</p>
      <p class="sd-editorial__byline">By ${record.byline === 'Sugar Daddy Editorial' ? `<a href="/editorial-standards/#editors">${byline}</a>` : byline}</p>
      ${publication(record, mode)}
      ${reviewer}
    </header>
    <div class="sd-editorial__body">${record.bodyHtml}</div>
    ${record.slug === 'sunday-wind-down' ? '<p><a class="sd-link" href="/sunday-reset/">Try the free Sunday reset checklist</a></p>' : ''}
    ${notes('Sources', 'sources', `<ul>${sources}</ul>`)}
    ${corrections ? notes('Corrections', 'corrections', `<ul>${corrections}</ul>`) : ''}
  </article>
  ${related.length ? notes('Read next', 'related', `<ul>${related.map((other) => `<li>${link(other)}</li>`).join('')}</ul>${newsletter}`) : newsletter}`;
}

function renderIssue(issue, mode) {
  const stories = storyList(
    issue.stories.map(({ article, teaser }) => ({
      article,
      teaser,
      cover: article === issue.lead,
    })),
  );
  return `<header class="sd-editorial__heading">
    <h1>${escapeHtml(issue.title)}</h1>
    <p class="sd-editorial__dek">${escapeHtml(issue.dek)}</p>
    ${publication(issue, mode)}
  </header>
  <ul class="sd-issue__stories">${stories}</ul>
  <p>${newsletter}</p>`;
}

function storyList(items) {
  return items
    .map(({ article, teaser, cover, eager = cover }) => {
      const loading = eager ? '' : ' loading="lazy"';
      return `<li><a href="${article.path}" class="sd-issue__story">
      <img src="/assets/${article.section.image}" alt="" width="400" height="500"${loading}>
      <div>
        <p class="sd-editorial__label">${escapeHtml(article.section.title)}${cover ? ' · Cover story' : ''}</p>
        <h2>${escapeHtml(article.title)}</h2>
        <p>${escapeHtml(teaser)}</p>
      </div>
    </a></li>`;
    })
    .join('\n');
}

function renderSection(section) {
  const stories = section.articles.toSorted(newestFirst).map((article, index) => ({
    article,
    teaser: article.dek,
    eager: index === 0,
  }));
  return `<header class="sd-editorial__heading">
    <p class="sd-editorial__label">${escapeHtml(section.topics)}</p>
    <h1>${escapeHtml(section.title)}</h1>
    <p class="sd-editorial__dek">${escapeHtml(section.description)}</p>
  </header>
  <ul class="sd-issue__stories">${storyList(stories)}</ul>
  <p>${newsletter}</p>`;
}

// JSON-LD needs absolute URLs, so it is emitted only when the build knows the site URL.
function structuredData(record, siteUrl, issue) {
  if (!siteUrl) return '';
  const url = `${siteUrl}${record.path}`;
  const home = { '@type': 'ListItem', position: 1, name: 'Sugar Daddy', item: `${siteUrl}/` };
  const crumbs = (...items) => ({
    '@type': 'BreadcrumbList',
    itemListElement: [
      home,
      ...items.map(([name, path], index) => ({
        '@type': 'ListItem',
        position: index + 2,
        name,
        item: `${siteUrl}${path}`,
      })),
    ],
  });
  const publisher = { '@type': 'Organization', name: 'Sugar Daddy', url: `${siteUrl}/` };
  const list = (articles) => ({
    '@type': 'ItemList',
    itemListElement: articles.map((article, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      url: `${siteUrl}${article.path}`,
      name: article.title,
    })),
  });
  let graph;
  if (record._type === 'article') {
    const section = record.section.path ? [record.section.title, record.section.path] : null;
    const modified = [record.publicationDate, ...record.corrections.map(({ date }) => date)]
      .filter(Boolean)
      .sort()
      .at(-1);
    const page = {
      '@type': 'WebPage',
      '@id': url,
      url,
      name: record.title,
      breadcrumb: crumbs(...(section ? [section] : []), [record.title, record.path]),
    };
    if (record.reviewer) {
      page.reviewedBy = {
        '@type': 'Person',
        name: record.reviewer.name,
        description: record.reviewer.credentials,
      };
      page.lastReviewed = record.reviewer.reviewedAt;
    }
    graph = [
      page,
      {
        '@type': 'Article',
        headline: record.title,
        description: record.seo?.description || record.dek,
        mainEntityOfPage: { '@id': url },
        articleSection: record.section.title,
        image: [`${siteUrl}/assets/sd-social.png`],
        ...(record.publicationDate && { datePublished: record.publicationDate }),
        ...(modified && { dateModified: modified }),
        author:
          record.byline === 'Sugar Daddy Editorial'
            ? {
                '@type': 'Organization',
                name: record.byline,
                url: `${siteUrl}/editorial-standards/`,
              }
            : { '@type': 'Person', name: record.byline },
        publisher,
        ...(issue && {
          isPartOf: {
            '@type': 'PublicationIssue',
            name: issue.title,
            url: `${siteUrl}${issue.path}`,
          },
        }),
        citation: record.sources.map(({ label, url: source }) => ({
          '@type': 'CreativeWork',
          name: label,
          url: source,
        })),
      },
    ];
  } else {
    const articles =
      record._type === 'section'
        ? record.articles.toSorted(newestFirst)
        : record.stories.map(({ article }) => article);
    graph = [
      {
        '@type': 'CollectionPage',
        '@id': url,
        url,
        name: record.title,
        description: record._type === 'section' ? record.description : record.dek,
        publisher,
        breadcrumb: crumbs([record.title, record.path]),
        mainEntity: list(articles),
      },
    ];
  }
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph });
  // Keep user text from closing the script element.
  return `<script type="application/ld+json">${json.replaceAll('<', '\\u003c')}</script>`;
}

export function renderPage(record, manifest, mode, siteUrl = '') {
  const article = record._type === 'article';
  const section = record._type === 'section';
  const issue = article
    ? manifest.issues.find(({ stories }) => stories.some((story) => story.article === record))
    : section
      ? null
      : record;
  const title = escapeHtml(
    section
      ? `${record.title}: ${record.topics.toLowerCase()} — Sugar Daddy`
      : `${record.title} — Sugar Daddy`,
  );
  const description = escapeHtml(
    section ? record.description : record.seo?.description || record.dek,
  );
  const content = article
    ? renderArticle(record, manifest, issue, mode)
    : section
      ? renderSection(record)
      : renderIssue(record, mode);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <meta property="og:title" content="${record.seo?.ogTitle ? escapeHtml(record.seo.ogTitle) : title}">
  <meta property="og:description" content="${record.seo?.ogDescription ? escapeHtml(record.seo.ogDescription) : description}">
  <meta property="og:type" content="${article ? 'article' : 'website'}">
  ${mode === 'preview' ? '<meta name="robots" content="noindex">' : ''}
  ${structuredData(record, siteUrl, article ? issue : null)}
  <link rel="preload" href="/node_modules/@fontsource/barlow/files/barlow-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/node_modules/@fontsource/barlow/files/barlow-latin-500-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-600-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/src/fonts.css">
  <link rel="stylesheet" href="/tokens/tokens.css">
  <link rel="stylesheet" href="/src/styles.css">
  <link rel="stylesheet" href="/src/editorial.css">
</head>
<body class="sd-editorial">
  <a class="sd-skip" href="#main">Skip to content</a>
  <header class="sd-editorial__masthead sd-pin">
    <nav aria-label="Publication">
      <a href="/" class="sd-editorial__brand">Sugar Daddy</a>
      ${issue ? link(issue) : ''}
      <a href="/inner-circle/">Inner Circle</a>
    </nav>
  </header>
  <main id="main" class="sd-editorial__main" tabindex="-1">
    ${content}
  </main>
  <footer class="sd-footer sd-pin">
    <nav aria-label="Footer">
      <a href="/">Home</a>
      <a href="/editorial-standards/">Editorial standards</a>
      <a href="/projects/">Projects</a>
      <a href="/sunday-reset/">Sunday Reset Kit</a>
      <a href="/inner-circle/">Inner Circle newsletter</a>
      <a href="/privacy/">Privacy</a>
      <a href="/terms/">Terms</a>
      <a href="/privacy/#contact">Contact</a>
    </nav>
    <p>Content is for information only and is not medical advice. Talk to your doctor.</p>
  </footer>
</body>
</html>`;
}

// Newest publication date first; undated drafts last; slug breaks ties.
function newestFirst(left, right) {
  if (left.publicationDate !== right.publicationDate) {
    if (!left.publicationDate) return 1;
    if (!right.publicationDate) return -1;
    return right.publicationDate.localeCompare(left.publicationDate);
  }
  return left.slug.localeCompare(right.slug);
}

export function renderEntryLinks(html, { currentIssue, sampleIssue, articles = [] }) {
  if (!html.includes('<!-- editorial:')) return html;
  const sections = new Map();
  if (html.includes('<!-- editorial:section-')) {
    // Current issue stories lead their sections; other articles fill sections the issue skips.
    const candidates = [
      ...(currentIssue?.stories ?? []).map(({ article }) => article),
      ...articles.toSorted(newestFirst),
    ];
    for (const article of candidates) {
      if (!sections.has(article.section.slug)) sections.set(article.section.slug, article);
    }
  }
  const slots = {
    'hero-issue':
      currentIssue && link(currentIssue, `Read ${currentIssue.title}`, 'sd-btn sd-btn--ghost'),
    'masthead-issue': currentIssue && link(currentIssue),
    // Before anything is published, every section card is empty. Offer what already exists.
    'catalog-empty':
      !currentIssue &&
      !articles.length &&
      '<p class="sd-catalog__empty">First stories are on the way. Start with the <a href="/sunday-reset/">free Sunday checklist</a> or <a href="/inner-circle/#sample-letter">read a sample letter</a>.</p>',
    'sample-issue': sampleIssue && link(sampleIssue, `Read ${sampleIssue.title}`, 'sd-link'),
    'sample-story':
      sampleIssue &&
      (sampleIssue.stories.length === 3 && sampleIssue.lead.slug === 'sunday-wind-down'
        ? `<p>We put all three in ${escapeHtml(sampleIssue.title)}. Start with ${link(sampleIssue.lead)}. A notebook and a place to put the phone will do.</p>`
        : `<p>Start with ${link(sampleIssue.lead)} in ${link(sampleIssue)}.</p>`),
  };
  return html.replace(/<!-- editorial:([a-z-]+) -->/g, (_, slot) => {
    if (!slot.startsWith('section-')) return slots[slot] || '';
    const article = sections.get(slot.slice('section-'.length));
    return article
      ? link(article, article.section.link ?? article.title, 'sd-card__story sd-link')
      : '<span class="sd-card__availability">Articles coming soon</span>';
  });
}
