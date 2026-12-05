import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const patterns = [
  ['Mailchimp API key', /\b[0-9a-f]{32}-us\d+\b/],
  ['Mailchimp/Mandrill token', /\bmd-[A-Za-z0-9_-]{20,}\b/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Private key block', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ['Cloudflare token assignment', /\bCLOUDFLARE_API_TOKEN\s*=\s*[A-Za-z0-9_-]{20,}/],
  ['Mailchimp key assignment', /\bMAILCHIMP_API_KEY\s*=\s*[A-Za-z0-9-]{10,}/],
  ['Sanity API token', /\bsk[A-Za-z0-9]{80,}\b/],
];
const skip = new Set(['scripts/check-secrets.mjs']);
const isLockfile = (file) => /(?:^|\/)package-lock\.json$/.test(file);

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)
  .filter(
    (file) =>
      !skip.has(file) &&
      !isLockfile(file) &&
      !/\.(?:png|jpe?g|gif|webp|ico|woff2?|ttf|otf|pdf)$/i.test(file),
  );

let failed = false;
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  const lines = text.split('\n');
  for (const [name, pattern] of patterns) {
    for (const [index, line] of lines.entries()) {
      if (pattern.test(line)) {
        console.error(`${file}:${index + 1}: possible ${name}`);
        failed = true;
      }
    }
  }
}

if (failed) {
  console.error(
    'Secret scan failed. Remove the credential, rotate it if it was live, and use .env/.dev.vars.',
  );
  process.exit(1);
}
console.log(`Secret scan passed for ${files.length} tracked files.`);
