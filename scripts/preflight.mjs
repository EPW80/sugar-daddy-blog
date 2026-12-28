import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const baseRef = process.argv[2] ?? 'origin/main';
const git = (args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });

const securityPaths =
  /^(?:\.github\/(?:workflows\/|CODEOWNERS$)|worker\/|migrations\/|cloudflare\.config\.ts$|\.env\.example$)|(?:^|[/._-])(?:access|auth|credentials?|secrets?|signup|newsletter)(?:[/._-]|$)/i;
const testPath = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const coverageAreas = [
  ['Worker and D1', /^(?:worker|migrations)\//, /^scripts\/newsletter\.test\.mjs$/],
  [
    'Editorial pages and Studio schema',
    /^(?:scripts\/editorial\/|studio\/schemaTypes\/|src\/editorial\.css$)/,
    /^(?:scripts\/editorial\/editorial\.test\.mjs|tests\/flows\.spec\.js)$/,
  ],
  [
    'Signup experience',
    /^(?:src\/signup-modal\.js$|src\/main\.js$|inner-circle\/)/,
    /^tests\/(?:signup(?:\.webkit)?|newsletter)\.spec\.js$/,
  ],
];

try {
  const base = git(['rev-parse', '--verify', '--end-of-options', `${baseRef}^{commit}`]).trim();
  const changed = git(['diff', '--no-renames', '--name-only', '-z', `${base}...HEAD`, '--'])
    .split('\0')
    .filter(Boolean);

  console.log(`Preflight for committed changes against ${baseRef}`);
  const scan = spawnSync(process.execPath, ['scripts/check-secrets.mjs'], {
    cwd: repo,
    stdio: 'inherit',
  });
  if (scan.status !== 0) {
    console.error('Tracked-file secret scan failed.');
    process.exitCode = 1;
  }

  const merge = spawnSync('git', ['merge-tree', '--write-tree', base, 'HEAD'], {
    cwd: repo,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  if (merge.status === 0) {
    console.log('Committed branch merges cleanly with the base.');
  } else {
    console.error(
      merge.status === 1
        ? 'Merge conflicts detected against the base.'
        : 'Merge dry run failed. Preflight requires Git 2.38 or newer.',
    );
    process.exitCode = 1;
  }

  if (changed.length === 0) {
    console.log('No committed branch changes to route.');
  } else {
    const reviews = ['correctness'];
    if (changed.some((file) => securityPaths.test(file)))
      reviews.push('security / technical admin');
    if (changed.some((file) => /(^|\/)package(?:-lock)?\.json$/.test(file))) {
      reviews.push('dependencies');
    }
    if (changed.some((file) => /^(?:worker\/|migrations\/|studio\/schemaTypes\/)/.test(file))) {
      reviews.push('contract compatibility');
    }
    if (changed.some((file) => file.endsWith('.md'))) reviews.push('documentation');
    console.log(`Review signals: ${reviews.join(', ')}.`);

    const changedTests = changed.filter((file) => testPath.test(file));
    const changedSources = changed.filter((file) => !testPath.test(file));
    for (const [area, source, tests] of coverageAreas) {
      if (
        changedSources.some((file) => source.test(file)) &&
        !changedTests.some((file) => tests.test(file))
      ) {
        console.log(
          `Test review: ${area} changed without a corresponding test edit. Check existing coverage.`,
        );
      }
    }
  }
} catch {
  console.error(
    `Could not compare the branch with ${baseRef}. Verify the base ref and its history.`,
  );
  process.exitCode = 1;
}
