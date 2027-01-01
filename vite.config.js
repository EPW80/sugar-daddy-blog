import { readFile, stat } from 'node:fs/promises';
import { extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';
import { editorialBuild } from './scripts/editorial/vite.mjs';

// Run after Vite's file handlers: missing assets and API requests stay real 404s.
function recoveryPage() {
  let config;
  const install = (server, preview) => () => {
    server.middlewares.use(async (req, res, next) => {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      const extension = extname(pathname);
      const accept = req.headers.accept || '*/*';
      if (
        !['GET', 'HEAD'].includes(req.method) ||
        (extension && extension !== '.html') ||
        (!accept.includes('text/html') && !accept.includes('*/*')) ||
        pathname.startsWith('/api/')
      )
        return next();
      try {
        const directory = resolve(config.root, preview ? config.build.outDir : '.');
        // Vite resolves directory indexes before its final HTML-serving middleware.
        let decoded = null;
        try {
          decoded = decodeURIComponent(pathname);
        } catch {
          /* A malformed escape cannot name a file. */
        }
        const candidate = decoded === null ? null : resolve(directory, `.${decoded}`);
        const found = candidate?.startsWith(`${directory}/`)
          ? await stat(candidate).catch(() => null)
          : null;
        if (found?.isFile()) return next();
        // Match static hosts: a directory with an index gets its canonical trailing slash.
        if (
          found?.isDirectory() &&
          !pathname.endsWith('/') &&
          (await stat(resolve(candidate, 'index.html')).then(
            (value) => value.isFile(),
            () => false,
          ))
        ) {
          // Collapse leading slashes so the Location can never be protocol-relative.
          res.statusCode = 301;
          res.setHeader(
            'Location',
            `/${pathname.replace(/^\/+/, '')}/${new URL(req.url, 'http://localhost').search}`,
          );
          res.end();
          return;
        }
        const file = resolve(directory, '404.html');
        let html = await readFile(file, 'utf8');
        if (!preview) html = await server.transformIndexHtml('/404.html', html);
        res.statusCode = 404;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(req.method === 'HEAD' ? undefined : html);
      } catch (error) {
        next(error);
      }
    });
  };
  return {
    name: 'sugar-daddy-recovery-page',
    configResolved(value) {
      config = value;
    },
    configureServer(server) {
      return install(server, false);
    },
    configurePreviewServer(server) {
      return install(server, true);
    },
  };
}

const sitePages = {
  'index.html': '/',
  'inner-circle/index.html': '/inner-circle/',
  'projects/index.html': '/projects/',
  'sunday-reset/index.html': '/sunday-reset/',
  'editorial-standards/index.html': '/editorial-standards/',
  'privacy/index.html': '/privacy/',
  'terms/index.html': '/terms/',
  '404.html': null,
};
const placeholderDatabaseId = '00000000-0000-4000-8000-000000000001';

function escapeAttribute(value) {
  return value.replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function siteMetadata({ pages, siteUrl, staging, editorialMode, projectsAnalytics, checkout }) {
  let root = process.cwd();
  return {
    name: 'sugar-daddy-site-metadata',
    configResolved(config) {
      root = config.root;
    },
    transformIndexHtml(html, { filename }) {
      const page = relative(root, filename).replaceAll('\\', '/');
      const path = pages.get(page);
      if (path === '/projects/') {
        html = html.replace(
          '<!-- launch:projects-analytics -->',
          projectsAnalytics
            ? `<script>
  window.plausible = window.plausible || function () {
    (window.plausible.q ||= []).push(arguments);
  };
  window.plausible.init = window.plausible.init || function (options) {
    window.plausible.o = options || {};
  };
  window.plausible.init();
</script>
<script async src="${projectsAnalytics}"></script>`
            : '',
        );
      }
      if (path === '/privacy/') {
        html = html.replace(
          '<!-- launch:projects-privacy -->',
          projectsAnalytics
            ? '<p>We use Plausible Analytics on Projects to count page visits and clicks to the apps. We use aggregate reports to see which links readers use. Newsletter data is handled separately.</p>'
            : '',
        );
        html = html.replace(
          '<!-- launch:sunday-reset-privacy -->',
          checkout
            ? '<p>Gumroad hosts checkout for the Sunday Reset Kit and handles payment and download delivery under its <a href="https://gumroad.com/privacy">privacy policy</a>. Buying the kit does not subscribe you to Inner Circle.</p>'
            : '',
        );
      }
      if (path === '/sunday-reset/') {
        html = html.replace(
          '<!-- launch:sunday-wind-down -->',
          [...pages.values()].includes('/articles/sunday-wind-down/')
            ? '<p>Read <a href="/articles/sunday-wind-down/">The Sunday wind-down</a> for a way to put the checklist to use.</p>'
            : '',
        );
        html = html.replace(
          '<!-- launch:sunday-reset-checkout -->',
          checkout
            ? `<p><a class="sd-btn sd-btn--outline" href="${escapeAttribute(checkout.href)}">Buy the kit on Gumroad</a></p>
      <p>Gumroad handles payment and sends the download. For help with an order, reply to your Gumroad receipt.</p>`
            : '<p>Checkout coming soon. The free checklist is available now. While you wait, take a look at the <a href="/inner-circle/">Inner Circle letter</a>.</p>',
        );
      }
      const title = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? 'Sugar Daddy';
      const description =
        html.match(/<meta\b[^>]*name="description"[^>]*content="([^"]*)"/i)?.[1] ?? '';
      const tags = [];
      const addMeta = (property, content) => {
        if (content && !html.includes(`property="${property}"`))
          tags.push(`<meta property="${property}" content="${escapeAttribute(content)}">`);
      };
      const addName = (name, content) => {
        if (content && !html.includes(`name="${name}"`))
          tags.push(`<meta name="${name}" content="${escapeAttribute(content)}">`);
      };
      const addLink = (rel, href, extra = '') => {
        if (href && !new RegExp(`<link\\b[^>]*rel="${rel}"`, 'i').test(html))
          tags.push(`<link rel="${rel}" href="${href}"${extra}>`);
      };

      addLink('icon', '/favicon.svg', ' type="image/svg+xml"');
      addName('theme-color', '#2b0a12');
      if (staging || editorialMode === 'preview') addName('robots', 'noindex');

      if (path === '/' && siteUrl && !html.includes('application/ld+json')) {
        const json = JSON.stringify({
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'WebSite',
              '@id': `${siteUrl}/#website`,
              url: `${siteUrl}/`,
              name: 'Sugar Daddy',
              description: description
                .replaceAll('&quot;', '"')
                .replaceAll('&#39;', "'")
                .replaceAll('&amp;', '&'),
              publisher: { '@id': `${siteUrl}/#organization` },
            },
            {
              '@type': 'Organization',
              '@id': `${siteUrl}/#organization`,
              name: 'Sugar Daddy',
              url: `${siteUrl}/`,
            },
          ],
        });
        tags.push(`<script type="application/ld+json">${json.replaceAll('<', '\\u003c')}</script>`);
      }
      if (path && siteUrl) {
        addLink('canonical', `${siteUrl}${path}`);
        addMeta('og:url', `${siteUrl}${path}`);
        addMeta('og:site_name', 'Sugar Daddy');
        addMeta('og:title', title);
        addMeta('og:description', description);
        addMeta('og:type', 'website');
        addMeta('og:image', `${siteUrl}/assets/sd-social.png`);
        addMeta('og:image:alt', 'Sugar Daddy');
        addMeta('og:image:width', '1200');
        addMeta('og:image:height', '630');
        addMeta('og:image:type', 'image/png');
        addName('twitter:card', 'summary_large_image');
        addName('twitter:title', title);
        addName('twitter:description', description);
        addName('twitter:image', `${siteUrl}/assets/sd-social.png`);
      } else if (path) {
        addMeta('og:title', title);
        addMeta('og:description', description);
        addMeta('og:type', 'website');
        addName('twitter:card', 'summary_large_image');
        addName('twitter:title', title);
        addName('twitter:description', description);
      }

      return tags.length ? html.replace(/<\/head>/i, `${tags.join('\n')}\n</head>`) : html;
    },
    generateBundle() {
      if (staging || editorialMode === 'preview' || !siteUrl) {
        this.emitFile({
          type: 'asset',
          fileName: 'robots.txt',
          source: 'User-agent: *\nDisallow: /\n',
        });
        return;
      }
      const urls = [...pages.values()].filter(Boolean).map((path) => `${siteUrl}${path}`);
      const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
        .map((url) => `  <url><loc>${url}</loc></url>`)
        .join('\n')}\n</urlset>\n`;
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap });
      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: `User-agent: *\nAllow: /\nSitemap: ${siteUrl}/sitemap.xml\n`,
      });
    },
  };
}

function signupBuildDefines(cloudflareBuild) {
  const endpoint = process.env.VITE_SIGNUP_ENDPOINT?.trim() ?? '';
  const demo = process.env.VITE_SIGNUP_DEMO ?? 'false';
  if (cloudflareBuild) {
    const enabled = process.env.SD_SIGNUP_ENABLED ?? 'false';
    const databaseId = process.env.SD_D1_DATABASE_ID ?? '';
    if (enabled !== 'true' && enabled !== 'false')
      throw new Error('Set SD_SIGNUP_ENABLED to true or false for a Cloudflare build.');
    if (demo !== 'false') throw new Error('Set VITE_SIGNUP_DEMO=false for a Cloudflare build.');
    const expectedEndpoint = enabled === 'true' ? '/api/newsletter/subscribe' : '';
    if (endpoint !== expectedEndpoint)
      throw new Error(
        enabled === 'true'
          ? 'Set VITE_SIGNUP_ENDPOINT=/api/newsletter/subscribe when SD_SIGNUP_ENABLED=true.'
          : 'Clear VITE_SIGNUP_ENDPOINT when SD_SIGNUP_ENABLED=false.',
      );
    if (
      enabled === 'true' &&
      (databaseId === placeholderDatabaseId ||
        !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(databaseId))
    )
      throw new Error(
        'Set SD_D1_DATABASE_ID to the target D1 database UUID before enabling signup.',
      );
  }
  return {
    'import.meta.env.VITE_SIGNUP_ENDPOINT': JSON.stringify(endpoint),
    'import.meta.env.VITE_SIGNUP_DEMO': JSON.stringify(demo),
  };
}

export default defineConfig(async ({ command, mode, isPreview }) => {
  const building = command === 'build';
  const product = building ? (process.env.SD_SUNDAY_RESET_GUMROAD_URL?.trim() ?? '') : '';
  const checkout = product ? URL.parse(product) : null;
  if (product) {
    if (!checkout || !/^https:\/\/[a-z\d-]+\.gumroad\.com\/l\/[\w-]+\/?$/i.test(product)) {
      throw new Error('Set SD_SUNDAY_RESET_GUMROAD_URL to the bare Gumroad product URL.');
    }
    checkout.searchParams.set('utm_source', 'sugar_daddy');
    checkout.searchParams.set('utm_medium', 'referral');
    checkout.searchParams.set('utm_campaign', 'sunday_reset');
  }
  const projectsAnalytics = building
    ? (process.env.SD_PROJECTS_PLAUSIBLE_SCRIPT?.trim() ?? '')
    : '';
  if (
    projectsAnalytics &&
    !/^https:\/\/plausible\.io\/js\/pa-[\w-]+\.js$/.test(projectsAnalytics)
  ) {
    throw new Error('Set SD_PROJECTS_PLAUSIBLE_SCRIPT to the Plausible site script URL.');
  }
  const cloudflareBuild = process.env.SD_CLOUDFLARE_BUILD === '1';
  const staging = mode === 'staging';
  const domain = process.env.SD_PRODUCTION_DOMAIN?.trim() ?? '';
  const siteUrl = domain
    ? (/^https?:\/\//i.test(domain) ? domain : `https://${domain}`).replace(/\/+$/, '')
    : '';
  const serving = command === 'serve' && !isPreview;
  const editorialMode = building
    ? (process.env.SD_EDITORIAL_MODE ?? 'hidden')
    : serving
      ? 'preview'
      : 'hidden';
  if (!['hidden', 'preview', 'published'].includes(editorialMode))
    throw new Error('Set SD_EDITORIAL_MODE to hidden, preview, or published.');
  if (building && mode === 'production' && editorialMode === 'published' && !siteUrl)
    throw new Error('Set SD_PRODUCTION_DOMAIN before building published production output.');
  const source = serving ? 'fixture' : (process.env.SD_EDITORIAL_SOURCE ?? 'sanity');
  if (!['fixture', 'sanity'].includes(source))
    throw new Error('Set SD_EDITORIAL_SOURCE to fixture or sanity.');
  if (building && cloudflareBuild && editorialMode === 'published' && source === 'fixture')
    throw new Error('Published Cloudflare artifacts require Sanity content.');
  if (
    building &&
    editorialMode === 'preview' &&
    (cloudflareBuild || source === 'sanity') &&
    !staging
  )
    throw new Error('Use --mode staging for an editorial preview build.');
  const root = fileURLToPath(new URL('.', import.meta.url));
  const editorial = await editorialBuild({
    root,
    building,
    serving,
    mode: editorialMode,
    source,
    siteUrl: staging ? '' : siteUrl,
  });
  const pages = new Map(Object.entries(sitePages));
  for (const [file, { path }] of editorial.entries) pages.set(file, path);
  return {
    appType: 'mpa',
    // Keep local credential files out of the dev server's static root.
    server: {
      fs: {
        deny: [
          'ApiKey.txt',
          '*.key',
          '*.pem',
          '*.p12',
          '.env',
          '.env.*',
          '**/.editorial-build/**',
          '**/studio/**',
        ],
      },
    },
    define: building ? signupBuildDefines(cloudflareBuild) : undefined,
    plugins: [
      cloudflareBuild ? cloudflare() : recoveryPage(),
      editorial.plugin,
      siteMetadata({
        pages,
        siteUrl: staging ? '' : siteUrl,
        staging,
        editorialMode,
        projectsAnalytics,
        checkout,
      }),
    ],
    environments: {
      client: {
        build: {
          rolldownOptions: {
            input: [...pages.keys()].map((page) => resolve(root, page)),
          },
        },
      },
    },
  };
});
