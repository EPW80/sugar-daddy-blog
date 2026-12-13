import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createManifest, sanityClient } from './content.mjs';
import { extractIssue, importDrafts, ref } from './import.mjs';

// Bump the version when the seeded copy changes, so a re-run cannot be mistaken for an older seed.
const seedVersion = 'sections-v1';

const articles = [
  {
    slug: 'when-stress-becomes-burnout',
    section: 'daddy-issues',
    title: 'When stress becomes burnout',
    dek: 'Busy weeks pass. Burnout doesn’t. How to tell the difference and what to do next.',
    requiresMedicalReview: true,
    body: [
      [
        'normal',
        'Most men can name a stretch of work that flattened them. A launch, a bad quarter, a new baby on top of a full calendar. You got through it, slept for a weekend and felt like yourself again. Burnout is what happens when the weekend stops working.',
      ],
      ['h2', 'What burnout actually is'],
      [
        'normal',
        'The World Health Organization describes burnout as the result of chronic workplace stress that has not been successfully managed. It shows up in three ways: feeling drained most of the time, feeling distant or cynical about your job, and feeling like you’re no longer good at it.',
      ],
      [
        'normal',
        'That last one catches people off guard. You can still be doing the work, still hitting deadlines, and quietly believe it doesn’t matter and you aren’t any good at it anymore.',
      ],
      ['h2', 'Signs to take seriously'],
      [
        'normal',
        'Stress tends to come with a finish line. Burnout tends to feel like a fog with no edge. Pay attention if you’re dreading Monday by Saturday afternoon, snapping at people you like, using a drink or your phone to switch off every night, or struggling to sleep even when you’re exhausted.',
      ],
      ['h2', 'Small moves that help'],
      [
        'normal',
        'Start with the body. Regular sleep and wake times, a walk most days and meals that aren’t eaten at your desk do more than they get credit for. Then look at the work itself: one meeting you can drop, one task you can hand off, one evening a week that is fully off.',
      ],
      [
        'normal',
        'Tell someone. A partner, a friend, a brother. Saying it out loud is often the point where it stops being a private failure and becomes a problem you can solve.',
      ],
      ['h2', 'When to get help'],
      [
        'normal',
        'If the fog has lasted more than a few weeks, or it’s getting in the way of work, sleep or the people at home, talk to your doctor or a mental health professional. Burnout overlaps with depression and anxiety, and those are treatable.',
      ],
      [
        'blockquote',
        'If you are thinking about harming yourself, call or text 988 in the US to reach the Suicide and Crisis Lifeline, or call your local emergency number.',
      ],
    ],
    sources: [
      [
        'WHO · Burn-out an “occupational phenomenon”',
        'https://www.who.int/news/item/28-05-2019-burn-out-an-occupational-phenomenon-international-classification-of-diseases',
      ],
      [
        'NIMH · I’m so stressed out! fact sheet',
        'https://www.nimh.nih.gov/health/publications/so-stressed-out-fact-sheet',
      ],
      ['NIMH · Help for mental illnesses', 'https://www.nimh.nih.gov/health/find-help'],
    ],
  },
  {
    slug: 'a-five-minute-skin-routine',
    section: 'sugar-coat',
    title: 'A five-minute skin routine',
    dek: 'Wash, moisturize, sunscreen. The routine that covers most of what your face needs.',
    requiresMedicalReview: false,
    body: [
      [
        'normal',
        'You don’t need a shelf of products. Most of what keeps skin looking healthy comes down to three steps you can do while the coffee brews.',
      ],
      ['h2', 'Wash, gently'],
      [
        'normal',
        'Use a mild, non-abrasive cleanser and lukewarm water, not hot. Apply it with your fingertips, rinse and pat your face dry with a clean towel instead of scrubbing. Wash in the morning, at night and after a workout.',
      ],
      [
        'normal',
        'Skip the gritty scrubs and the bar of soap from the shower. Both can strip the skin and leave it tight, red or flaky.',
      ],
      ['h2', 'Moisturize'],
      [
        'normal',
        'Put on a simple moisturizer while your skin is still slightly damp. If your skin is oily, look for one labelled oil-free or non-comedogenic. After shaving, the same moisturizer does the job of an aftershave without the sting.',
      ],
      ['h2', 'Sunscreen, every morning'],
      [
        'normal',
        'This is the step that matters most over the long run. Choose a broad-spectrum sunscreen with SPF 30 or higher and apply it to your face, ears and the back of your neck. If you’re sweating or swimming, use a water-resistant formula and reapply.',
      ],
      [
        'normal',
        'Plenty of moisturizers include SPF 30, which turns two steps into one on a busy morning.',
      ],
      ['h3', 'When to see a dermatologist'],
      [
        'normal',
        'Book an appointment if you have acne or a rash that won’t settle, or a spot that is new, changing, itching or bleeding.',
      ],
    ],
    sources: [
      [
        'AAD · Face washing 101',
        'https://www.aad.org/public/everyday-care/skin-care-basics/care/face-washing-101',
      ],
      [
        'AAD · How to select a sunscreen',
        'https://www.aad.org/public/everyday-care/sun-protection/shade-clothing-sunscreen/how-to-select-sunscreen',
      ],
    ],
  },
];

export function seedDocuments() {
  return articles.map(({ slug, section, title, dek, requiresMedicalReview, body, sources }) => ({
    _id: `drafts.sd-article-${slug}`,
    _type: 'article',
    slug: { _type: 'slug', current: slug },
    migrationSource: `seed:${seedVersion}:${slug}`,
    title,
    dek,
    byline: 'Sugar Daddy Editorial',
    section: ref('section', section),
    body: body.map(([style, text], index) => ({
      _type: 'block',
      _key: `block-${index}`,
      style,
      markDefs: [],
      children: [{ _type: 'span', _key: 'text', text, marks: [] }],
    })),
    seo: { description: dek, ogTitle: title, ogDescription: dek },
    requiresMedicalReview,
    sources: sources.map(([label, url], index) => ({
      _type: 'source',
      _key: `source-${index}`,
      label,
      url,
    })),
  }));
}

// Validate against the imported sections so a typo in a section reference fails before writing.
export function preflight(documents) {
  return createManifest(
    [...extractIssue(), ...documents].map((doc) => ({ ...doc, _rev: 'seed-preflight' })),
    'preview',
  );
}

async function main() {
  const { values } = parseArgs({
    options: { apply: { type: 'boolean' }, output: { type: 'string' } },
  });
  const documents = seedDocuments();
  preflight(documents);
  if (values.output) {
    await writeFile(values.output, JSON.stringify(documents, null, 2), { flag: 'wx', mode: 0o600 });
  }
  const result = values.apply
    ? await importDrafts(sanityClient(process.env.SANITY_WRITE_TOKEN, 'raw'), documents)
    : { dryRun: true };
  const mapping = documents.map(({ _id, migrationSource }) => ({
    id: _id,
    source: migrationSource,
  }));
  console.log(JSON.stringify({ ...result, mapping }, null, 2));
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    if (Number.isInteger(error?.statusCode))
      console.error(`Sanity seed failed (${error.statusCode}).`);
    else console.error(error.message);
    process.exitCode = 1;
  }
}
