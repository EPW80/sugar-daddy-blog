import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import { loadManifest } from './content.mjs';
import { renderEntryLinks, renderPage } from './render.mjs';

export async function editorialBuild({ root, building, serving, mode, source, siteUrl = '' }) {
  const manifest = await loadManifest(mode, source);
  const htmlByPath = new Map(
    manifest.pages.map((doc) => [doc.path, renderPage(doc, manifest, mode, siteUrl)]),
  );
  const temporaryRoot = resolve(root, '.editorial-build');
  const entries = new Map();
  let directory;

  async function cleanup() {
    if (directory) await rm(directory, { recursive: true, force: true });
  }

  if (building && htmlByPath.size) {
    await mkdir(temporaryRoot, { recursive: true, mode: 0o700 });
    directory = await mkdtemp(resolve(temporaryRoot, 'pages-'));
    try {
      for (const [path, html] of htmlByPath) {
        const output = `${path.slice(1)}index.html`;
        const filename = resolve(directory, output);
        await mkdir(dirname(filename), { recursive: true });
        await writeFile(filename, html);
        entries.set(relative(root, filename).replaceAll('\\', '/'), { path, output });
      }
    } catch (error) {
      await cleanup();
      throw error;
    }
  }

  return {
    entries,
    plugin: {
      name: 'sugar-daddy-editorial',
      applyToEnvironment: (environment) => environment.name === 'client',
      transformIndexHtml: {
        order: 'pre',
        handler: (html) => renderEntryLinks(html, manifest),
      },
      configureServer(server) {
        if (!serving) return;
        server.middlewares.use(async (request, response, next) => {
          const url = new URL(request.url, 'http://localhost');
          if (!['GET', 'HEAD'].includes(request.method)) return next();
          const canonical = url.pathname.endsWith('/')
            ? url.pathname
            : `${url.pathname.replace(/\/index\.html$/, '')}/`;
          const html = htmlByPath.get(canonical);
          if (!html) return next();
          if (url.pathname !== canonical) {
            response.writeHead(301, { Location: `${canonical}${url.search}` });
            return response.end();
          }
          try {
            const transformed = await server.transformIndexHtml(canonical, html);
            response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            response.end(request.method === 'HEAD' ? undefined : transformed);
          } catch (error) {
            next(error);
          }
        });
      },
      generateBundle: {
        order: 'post',
        async handler(_options, bundle) {
          for (const [input, { output }] of entries) {
            const asset = bundle[input];
            if (asset?.type !== 'asset') throw new Error(`Vite did not emit ${output}.`);
            if (Object.hasOwn(bundle, output)) throw new Error(`Duplicate output ${output}.`);
            delete bundle[input];
            this.emitFile({ type: 'asset', fileName: output, source: asset.source });
          }
          const releaseFile = process.env.SD_EDITORIAL_RELEASE_FILE;
          if (!releaseFile) return;
          const gitSha =
            process.env.GITHUB_SHA ??
            execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
          await writeFile(
            releaseFile,
            JSON.stringify(
              {
                gitSha,
                mode,
                source: mode === 'hidden' ? 'none' : source,
                revisions: manifest.revisions,
                pages: manifest.pages.map(({ path, title }) => ({ path, title })),
              },
              null,
              2,
            ),
            { mode: 0o600 },
          );
        },
      },
      closeBundle: cleanup,
    },
  };
}
