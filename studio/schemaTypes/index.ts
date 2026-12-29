import { defineArrayMember, defineField, defineType, getDraftId, getPublishedId } from 'sanity';

const title = () =>
  defineField({ name: 'title', type: 'string', validation: (rule) => rule.required() });
const slug = () =>
  defineField({
    name: 'slug',
    type: 'slug',
    options: { source: 'title' },
    validation: (rule) =>
      rule
        .required()
        .custom((value) =>
          !value?.current || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.current)
            ? true
            : 'Use lowercase letters, numbers and hyphens.',
        ),
  });
const dek = () =>
  defineField({ name: 'dek', type: 'text', rows: 2, validation: (rule) => rule.required() });
const date = () =>
  defineField({
    name: 'publicationDate',
    type: 'date',
    group: 'publishing',
    validation: (rule) => rule.required(),
  });
const seo = () =>
  defineField({
    name: 'seo',
    title: 'Search and social metadata',
    type: 'object',
    group: 'publishing',
    fields: [
      defineField({ name: 'description', type: 'string' }),
      defineField({ name: 'ogTitle', title: 'Social title', type: 'string' }),
      defineField({ name: 'ogDescription', title: 'Social description', type: 'string' }),
    ],
  });

const editorialGroups = [{ name: 'publishing', title: 'Publishing' }];

const publicationOrder = {
  name: 'publicationDate',
  title: 'Publication date, newest first',
  by: [{ field: 'publicationDate', direction: 'desc' as const }],
};

type IssueStory = { article?: { _ref?: string } };

function issueStoryIds(stories: unknown) {
  if (!Array.isArray(stories)) return [];
  return (stories as IssueStory[])
    .map((story) => story?.article?._ref)
    .filter((id): id is string => typeof id === 'string' && id.length > 0)
    .map(getPublishedId);
}

const section = defineType({
  name: 'section',
  type: 'document',
  fields: [
    title(),
    { ...slug(), readOnly: ({ document }) => Boolean(document?.migrationSource) },
    defineField({ name: 'migrationSource', type: 'string', hidden: true, readOnly: true }),
  ],
});

const article = defineType({
  name: 'article',
  type: 'document',
  groups: editorialGroups,
  orderings: [publicationOrder],
  preview: { select: { title: 'title', subtitle: 'publicationDate' } },
  fields: [
    title(),
    slug(),
    defineField({
      name: 'section',
      type: 'reference',
      to: [{ type: 'section' }],
      validation: (rule) => rule.required(),
    }),
    dek(),
    defineField({
      name: 'byline',
      type: 'string',
      group: 'publishing',
      initialValue: 'Sugar Daddy Editorial',
      validation: (rule) => rule.required(),
    }),
    date(),
    defineField({
      name: 'body',
      type: 'array',
      of: [
        defineArrayMember({
          type: 'block',
          styles: [
            { title: 'Normal', value: 'normal' },
            { title: 'Heading', value: 'h2' },
            { title: 'Subheading', value: 'h3' },
            { title: 'Quote', value: 'blockquote' },
          ],
          lists: [],
          marks: {
            decorators: [
              { title: 'Bold', value: 'strong' },
              { title: 'Italic', value: 'em' },
              { title: 'Code', value: 'code' },
            ],
            annotations: [
              defineArrayMember({
                name: 'link',
                type: 'object',
                fields: [
                  defineField({
                    name: 'href',
                    type: 'url',
                    validation: (rule) =>
                      rule.required().uri({ scheme: ['http', 'https'], allowRelative: true }),
                  }),
                ],
              }),
            ],
          },
        }),
      ],
      validation: (rule) => rule.required().min(1),
    }),
    defineField({
      name: 'sources',
      type: 'array',
      group: 'publishing',
      of: [
        defineArrayMember({
          name: 'source',
          type: 'object',
          fields: [
            defineField({ name: 'label', type: 'string', validation: (rule) => rule.required() }),
            defineField({
              name: 'url',
              type: 'url',
              validation: (rule) => rule.required().uri({ scheme: ['http', 'https'] }),
            }),
          ],
        }),
      ],
      validation: (rule) => rule.required().min(1),
    }),
    defineField({
      name: 'related',
      type: 'array',
      of: [defineArrayMember({ type: 'reference', to: [{ type: 'article' }], weak: true })],
    }),
    defineField({
      name: 'requiresMedicalReview',
      type: 'boolean',
      group: 'publishing',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'reviewer',
      type: 'object',
      group: 'publishing',
      fields: [
        defineField({ name: 'name', type: 'string', validation: (rule) => rule.required() }),
        defineField({ name: 'credentials', type: 'string', validation: (rule) => rule.required() }),
        defineField({ name: 'reviewedAt', type: 'date', validation: (rule) => rule.required() }),
      ],
      validation: (rule) =>
        rule.custom((value, { document }) =>
          document?.requiresMedicalReview && !value
            ? 'Fill in the qualified reviewer and review date before publishing.'
            : true,
        ),
    }),
    defineField({
      name: 'corrections',
      type: 'array',
      group: 'publishing',
      of: [
        defineArrayMember({
          name: 'correction',
          type: 'object',
          fields: [
            defineField({ name: 'date', type: 'date', validation: (rule) => rule.required() }),
            defineField({ name: 'note', type: 'text', validation: (rule) => rule.required() }),
          ],
        }),
      ],
    }),
    seo(),
    defineField({ name: 'migrationSource', type: 'string', hidden: true, readOnly: true }),
  ],
});

const issue = defineType({
  name: 'issue',
  type: 'document',
  groups: editorialGroups,
  orderings: [publicationOrder],
  preview: { select: { title: 'title', subtitle: 'publicationDate' } },
  fields: [
    title(),
    slug(),
    dek(),
    date(),
    defineField({
      name: 'stories',
      type: 'array',
      of: [
        defineArrayMember({
          name: 'story',
          type: 'object',
          fields: [
            defineField({
              name: 'article',
              type: 'reference',
              to: [{ type: 'article' }],
              validation: (rule) => rule.required(),
            }),
            defineField({
              name: 'teaser',
              type: 'text',
              rows: 2,
              validation: (rule) => rule.required(),
            }),
          ],
        }),
      ],
      validation: (rule) =>
        rule
          .required()
          .min(1)
          .custom((items) => {
            const ids = issueStoryIds(items);
            return ids.length === new Set(ids).size || 'Each article can appear once.';
          }),
    }),
    defineField({
      name: 'lead',
      type: 'reference',
      to: [{ type: 'article' }],
      description: 'Add articles to Stories before choosing the lead.',
      options: {
        disableNew: true,
        filter: ({ document }) => ({
          filter: '_id in $storyIds',
          params: {
            storyIds: issueStoryIds(document?.stories).flatMap((id) => [id, getDraftId(id)]),
          },
        }),
      },
      validation: (rule) =>
        rule
          .required()
          .custom(
            (lead, { document }) =>
              !lead ||
              issueStoryIds(document?.stories).includes(getPublishedId(lead._ref)) ||
              'Choose a lead article from the stories in this issue.',
          ),
    }),
    seo(),
    defineField({ name: 'migrationSource', type: 'string', hidden: true, readOnly: true }),
  ],
});

export const schemaTypes = [section, article, issue];
