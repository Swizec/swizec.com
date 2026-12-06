import assert from 'node:assert/strict';
import test from 'node:test';
import { createNewsletterDraft } from '../scripts/newsletter/kit.mjs';

const options = {
  articleUrl: 'https://swizec.com/blog/test-article/',
  subject: 'An article subject',
  html: '<p>Hello {{ subscriber.first_name }}</p>',
  previewText: 'An article description',
  apiKey: 'test-key-do-not-log',
  emailTemplateId: undefined,
};
const marker = 'swizec.com article: https://swizec.com/blog/test-article/';
const list = (broadcasts = [], pagination = {}) => ({
  broadcasts,
  pagination: { has_next_page: false, ...pagination },
});
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });

function mockKit(responses) {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url, init) => {
      calls.push({ url, ...init });
      assert.ok(init.signal instanceof AbortSignal, 'HTTP requests need a timeout');
      assert.ok(responses.length, 'unexpected API request');
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return response;
    },
  };
}

test('creates a private unscheduled broadcast with template 29838, article subject, and rendered HTML', async (t) => {
  const configuredTemplate = process.env.CONVERTKIT_EMAIL_TEMPLATE_ID;
  delete process.env.CONVERTKIT_EMAIL_TEMPLATE_ID;
  t.after(() => {
    if (configuredTemplate === undefined) delete process.env.CONVERTKIT_EMAIL_TEMPLATE_ID;
    else process.env.CONVERTKIT_EMAIL_TEMPLATE_ID = configuredTemplate;
  });
  const kit = mockKit([json(list()), json({ broadcast: { id: 42 } }, 201)]);
  assert.deepEqual(await createNewsletterDraft({ ...options, ...kit }), {
    id: 42, url: 'https://app.kit.com/broadcasts/42', created: true,
  });
  assert.equal(kit.calls.length, 2);
  assert.equal(kit.calls[0].method, 'GET');
  const creation = kit.calls[1];
  assert.equal(creation.url, 'https://api.kit.com/v4/broadcasts');
  assert.equal(creation.method, 'POST');
  assert.equal(creation.headers['X-Kit-Api-Key'], options.apiKey);
  assert.deepEqual(JSON.parse(creation.body), {
    subject: options.subject,
    content: options.html,
    preview_text: options.previewText,
    description: marker,
    public: false,
    published_at: null,
    send_at: null,
    email_template_id: 29838,
  });
});

test('uses a configured email template while retaining draft-only fields', async () => {
  const kit = mockKit([json(list()), json({ broadcast: { id: 42 } }, 201)]);
  await createNewsletterDraft({ ...options, ...kit, emailTemplateId: '123' });
  const body = JSON.parse(kit.calls[1].body);
  assert.equal(body.email_template_id, 123);
  assert.equal(body.send_at, null);
  assert.equal(body.public, false);
});

for (const status of ['draft', 'scheduled', 'sending', 'completed', 'aborted']) {
  test(`retry preserves an existing ${status} broadcast, even after manual edits`, async () => {
    const kit = mockKit([json(list([{ id: 7, status, description: marker, subject: 'Manually changed' }]))]);
    const result = await createNewsletterDraft({ ...options, ...kit });
    assert.equal(result.id, 7);
    assert.equal(result.created, false);
    assert.equal(kit.calls.length, 1);
    assert.equal(kit.calls[0].method, 'GET');
    assert.equal(new URL(kit.calls[0].url).searchParams.has('status'), false);
  });
}

test('looks through every page and normalizes the article URL before deduplicating', async () => {
  const kit = mockKit([
    json(list([{ id: 8, description: 'Other newsletter' }], { has_next_page: true, end_cursor: 'a+/?=' })),
    json(list([{ id: 7, description: marker }])),
  ]);
  const result = await createNewsletterDraft({ ...options, ...kit, articleUrl: 'https://swizec.com/blog/test-article?utm=foo#feedback' });
  assert.equal(result.id, 7);
  assert.equal(result.created, false);
  assert.equal(new URL(kit.calls[1].url).searchParams.get('after'), 'a+/?=');
});

test('fails before API access for missing credentials, empty content, or invalid template IDs', async () => {
  const fetchImpl = () => assert.fail('must not call the API');
  await assert.rejects(createNewsletterDraft({ ...options, fetchImpl, apiKey: '' }), /CONVERTKIT_APIKEY_V4/);
  await assert.rejects(createNewsletterDraft({ ...options, fetchImpl, html: '' }), /rendered HTML/);
  await assert.rejects(createNewsletterDraft({ ...options, fetchImpl, subject: ' ' }), /subject/);
  await assert.rejects(createNewsletterDraft({ ...options, fetchImpl, emailTemplateId: 'invalid' }), /positive integer/);
});

test('listing errors prevent creation and do not reveal response or request secrets', async () => {
  const kit = mockKit([json({ errors: [options.apiKey] }, 401)]);
  await assert.rejects(createNewsletterDraft({ ...options, ...kit }), (error) => {
    assert.match(error.message, /HTTP 401/);
    assert.doesNotMatch(error.message, /test-key-do-not-log/);
    return true;
  });
  assert.equal(kit.calls.length, 1);
});

test('malformed lists and pagination fail instead of risking duplicate creation', async () => {
  for (const response of [{}, { broadcasts: [] }, list([], { has_next_page: true })]) {
    const kit = mockKit([json(response)]);
    await assert.rejects(createNewsletterDraft({ ...options, ...kit }), /invalid (broadcast list|pagination)/);
    assert.equal(kit.calls.length, 1);
  }
  const kit = mockKit([
    json(list([], { has_next_page: true, end_cursor: 'loop' })),
    json(list([], { has_next_page: true, end_cursor: 'loop' })),
  ]);
  await assert.rejects(createNewsletterDraft({ ...options, ...kit }), /invalid pagination/);
  assert.equal(kit.calls.length, 2);
});

test('never retries an ambiguous POST; the next run finds the newly created draft', async () => {
  const failed = mockKit([json(list()), new Error(`network failed: ${options.apiKey}`)]);
  await assert.rejects(createNewsletterDraft({ ...options, ...failed }), (error) => {
    assert.match(error.message, /draft may already exist/);
    assert.doesNotMatch(error.message, /test-key-do-not-log/);
    return true;
  });
  assert.equal(failed.calls.filter((call) => call.method === 'POST').length, 1);
  const retry = mockKit([json(list([{ id: 42, description: marker }]))]);
  assert.equal((await createNewsletterDraft({ ...options, ...retry })).created, false);
  assert.equal(retry.calls.length, 1);
});

test('reports invalid JSON and missing broadcast IDs as failures', async () => {
  for (const response of [new Response('not JSON'), json({ broadcast: {} })]) {
    const kit = mockKit([json(list()), response]);
    await assert.rejects(createNewsletterDraft({ ...options, ...kit }), /invalid JSON|valid ID/);
    assert.equal(kit.calls.length, 2);
  }
});
