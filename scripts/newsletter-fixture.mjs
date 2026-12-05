import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Miniflare, Response } from 'miniflare';

const migration = await readFile(
  new URL('../migrations/0001_signup_limits.sql', import.meta.url),
  'utf8',
);
const script = await readFile(new URL('../worker/index.js', import.meta.url), 'utf8');

const membersPath = 'https://us1.api.mailchimp.com/3.0/lists/audience/members';

export function createNewsletterFixture(overrides = {}) {
  const contacts = new Map();
  const providerRequests = [];
  const memberRequests = [];
  let providerFailure = false;
  let lookupFailure = false;
  let patchFailure = false;
  const invalidEmails = new Set();
  const runtime = new Miniflare({
    workers: [
      {
        config: {
          name: 'newsletter-test',
          compatibilityDate: '2026-11-22',
          manifest: {
            mainModule: 'index.js',
            modules: { 'index.js': { type: 'esm', contents: script } },
          },
          env: {
            SIGNUP_LIMITS: { type: 'd1', id: 'newsletter-test' },
            SIGNUP_ENABLED: { type: 'text', value: 'true' },
            SIGNUP_LIMIT_KEY: { type: 'text', value: 'local-test-key' },
            MAILCHIMP_API_KEY: { type: 'text', value: 'local-test-token' },
            MAILCHIMP_SERVER: { type: 'text', value: 'us1' },
            MAILCHIMP_AUDIENCE_ID: { type: 'text', value: 'audience' },
            CONSENT_VERSION: { type: 'text', value: 'inner-circle-v1' },
            ...Object.fromEntries(
              Object.entries(overrides.env ?? {}).map(([key, value]) => [
                key,
                typeof value === 'string' ? { type: 'text', value } : value,
              ]),
            ),
          },
        },
        dev: {
          outboundService: {
            type: 'fetcher',
            async handler(request) {
              assert.equal(request.headers.get('Authorization'), 'Bearer local-test-token');
              assert.ok(request.url.startsWith(membersPath), request.url);
              const path = new URL(request.url).pathname;
              memberRequests.push({ method: request.method, path });

              if (request.method === 'GET') {
                if (lookupFailure) throw new Error('Mock lookup timeout');
                const email = decodeURIComponent(path.split('/').pop());
                const contact = contacts.get(email);
                if (!contact)
                  return Response.json({ title: 'Resource Not Found' }, { status: 404 });
                return Response.json({
                  email_address: email,
                  status: contact.status,
                  merge_fields: contact.merge_fields,
                });
              }

              if (request.method === 'PATCH') {
                if (patchFailure) throw new Error('Mock patch timeout');
                const email = decodeURIComponent(path.split('/').pop());
                const contact = contacts.get(email);
                if (!contact)
                  return Response.json({ title: 'Resource Not Found' }, { status: 404 });
                const update = await request.json();
                if (update.status) contact.status = update.status;
                return Response.json({
                  email_address: email,
                  status: contact.status,
                  merge_fields: contact.merge_fields,
                });
              }

              assert.equal(request.method, 'POST');
              assert.equal(request.url, membersPath);
              const member = await request.json();
              providerRequests.push(member);
              if (providerFailure) throw new Error('Mock network timeout');
              if (invalidEmails.has(member.email_address))
                return Response.json({ title: 'Invalid Email Address' }, { status: 400 });
              if (contacts.has(member.email_address))
                return Response.json({ title: 'Member Exists' }, { status: 400 });
              contacts.set(member.email_address, {
                status: member.status,
                timestamp_signup: member.timestamp_signup,
                merge_fields: member.merge_fields,
              });
              return Response.json({ status: 'pending' });
            },
          },
        },
      },
    ],
  });

  return {
    runtime,
    contacts,
    providerRequests,
    memberRequests,
    setProviderFailure(value) {
      providerFailure = value;
    },
    setLookupFailure(value) {
      lookupFailure = value;
    },
    setPatchFailure(value) {
      patchFailure = value;
    },
    setInvalidEmail(email) {
      invalidEmails.add(email);
    },
    setMemberStatus(email, status) {
      const contact = contacts.get(email);
      assert.ok(contact, `Missing fixture contact: ${email}`);
      contact.status = status;
    },
    async migrate() {
      const database = await runtime.getD1Database('SIGNUP_LIMITS');
      await database.batch(
        migration
          .split(';')
          .map((statement) => statement.trim())
          .filter(Boolean)
          .map((statement) => database.prepare(statement)),
      );
      return database;
    },
  };
}
