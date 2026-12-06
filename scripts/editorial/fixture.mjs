const sectionNames = {
  'raw-sugar': 'Raw Sugar',
  'sugar-levels': 'Sugar Levels',
  'daddy-issues': 'Daddy Issues',
  'sweet-dreams': 'Sweet Dreams',
  'sugar-coat': 'Sugar Coat',
};

const stories = [
  ['sunday-wind-down', 'The Sunday wind-down', 'sweet-dreams', 'A repeatable Sunday evening.'],
  ['training-on-a-busy-week', 'Training on a busy week', 'raw-sugar', 'Keep a slot for training.'],
  [
    'questions-before-bloodwork',
    'What to ask before bloodwork',
    'sugar-levels',
    'Write down your questions.',
  ],
];

const ref = (id) => ({ _type: 'reference', _ref: id });
const identity = (type, slug) => ({
  _type: type,
  _id: `${type}-${slug}`,
  _rev: 'fixture-published',
  slug: { current: slug },
});

export function fixtures(mode) {
  const sections = Object.entries(sectionNames).map(([slug, title]) => ({
    ...identity('section', slug),
    title,
  }));
  const articles = stories.map(([slug, title, section], index) => ({
    ...identity('article', slug),
    title,
    section: ref(`section-${section}`),
    byline: 'Sugar Daddy Editorial',
    dek: 'Synthetic article for the editorial build and route checks.',
    body: [
      {
        _type: 'block',
        style: 'h2',
        children: [{ _type: 'span', text: 'Example heading', marks: [] }],
      },
      {
        _type: 'block',
        style: 'normal',
        children: [{ _type: 'span', text: 'Published fixture text.', marks: [] }],
      },
    ],
    sources: [{ label: 'Example source', url: 'https://example.com/source' }],
    related: stories.filter(([other]) => other !== slug).map(([other]) => ref(`article-${other}`)),
    publicationDate: '2026-11-29',
    requiresMedicalReview: index === 2,
    ...(index === 2 && {
      reviewer: {
        name: 'Example Reviewer',
        credentials: 'Synthetic credential',
        reviewedAt: '2026-11-27',
      },
    }),
  }));
  const issue = {
    ...identity('issue', '01'),
    title: 'Issue No. 01',
    dek: 'A sample issue for local testing.',
    publicationDate: '2026-11-29',
    stories: stories.map(([slug, , , teaser]) => ({ article: ref(`article-${slug}`), teaser })),
    lead: ref(articles[0]._id),
  };
  if (mode === 'preview') {
    const first = articles[0];
    const draft = {
      ...first,
      ...identity('article', 'preview-only'),
      _originalId: 'drafts.article-preview-only',
      title: 'Draft-only fixture',
    };
    first._originalId = `drafts.${first._id}`;
    first._rev = 'fixture-draft';
    first.body[1].children[0].text = 'Unpublished fixture edit.';
    articles.push(draft);
  }
  return [...sections, ...articles, issue];
}
