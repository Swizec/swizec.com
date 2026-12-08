import assert from 'node:assert/strict';
import test from 'node:test';
import { createNewsletter, newsletterOptions } from '../scripts/create-newsletter.mjs';
import { createNewsletterDraft } from '../scripts/newsletter/kit.mjs';

const article = 'pages/blog/example/index.mdx';
const newsletter = {
  articleUrl: 'https://swizec.com/blog/example/',
  subject: 'A newsletter subject',
  html: '<p>The rendered newsletter.</p>',
  previewText: 'An article description',
  preview: '/tmp/newsletter-preview.html',
};
const draft = { id: 42, url: 'https://app.kit.com/broadcasts/42', created: true };

function mockDependencies({ envError, prepareError, draftError, result = draft } = {}) {
  const events = [];
  const logs = [];
  return {
    events,
    logs,
    dependencies: {
      async loadEnv() {
        events.push(['env']);
        if (envError) throw envError;
      },
      async prepare(options) {
        events.push(['prepare', options]);
        if (prepareError) throw prepareError;
        return newsletter;
      },
      async createDraft(value) {
        events.push(['draft', value]);
        if (draftError) throw draftError;
        return result;
      },
      log: (message) => logs.push(message),
    },
  };
}

test('newsletter CLI accepts the latest article, a positional path, or --article', () => {
  assert.deepEqual(newsletterOptions([]), {});
  assert.deepEqual(newsletterOptions([article]), { article });
  assert.deepEqual(newsletterOptions(['--article', article]), { article });
});

test('newsletter CLI rejects incomplete, repeated, and unsupported arguments', () => {
  for (const args of [['--article'], ['--article', '--help'], [article, article], ['--article', article, article], ['--unknown'], [''], ['--article', '']]) {
    assert.throws(() => newsletterOptions(args), /Usage: pnpm newsletter/);
  }
});

test('newsletter help never loads credentials, prepares assets, or calls Kit', async () => {
  for (const argument of ['--help', '-h']) {
    const mock = mockDependencies();
    await createNewsletter(newsletterOptions([argument]), mock.dependencies);
    assert.deepEqual(mock.events, []);
    assert.match(mock.logs[0], /Usage: pnpm newsletter/);
    assert.match(mock.logs[0], /does not download article images, index articles, commit, or push/);
  }
});

test('standalone newsletter loads environment and prepares HTML before creating the draft', async () => {
  const mock = mockDependencies();
  assert.deepEqual(await createNewsletter({ article }, mock.dependencies), draft);
  assert.deepEqual(mock.events, [['env'], ['prepare', { article }], ['draft', newsletter]]);
  const output = mock.logs.join('\n');
  assert.match(output, /Subject: A newsletter subject/);
  assert.match(output, /Preview: \/tmp\/newsletter-preview.html/);
  assert.match(output, /must be committed and deployed/);
  assert.match(output, /Created newsletter draft: https:\/\/app.kit.com\/broadcasts\/42/);
});

test('omitting the article delegates latest-article selection to preparation', async () => {
  const mock = mockDependencies();
  await createNewsletter({}, mock.dependencies);
  assert.deepEqual(mock.events[1], ['prepare', { article: undefined }]);
});

test('an environment failure prevents preparation and Kit requests', async () => {
  const mock = mockDependencies({ envError: new Error('Unreadable environment file') });
  await assert.rejects(createNewsletter({}, mock.dependencies), /Unreadable environment file/);
  assert.deepEqual(mock.events, [['env']]);
});

test('an asset preparation failure prevents Kit draft creation', async () => {
  const mock = mockDependencies({ prepareError: new Error('Missing article image') });
  await assert.rejects(createNewsletter({ article }, mock.dependencies), /Missing article image/);
  assert.deepEqual(mock.events.map(([event]) => event), ['env', 'prepare']);
});

test('Kit failures preserve the preview and explain the standalone retry command', async () => {
  const mock = mockDependencies({ draftError: new Error('Kit request timed out') });
  await assert.rejects(createNewsletter({}, mock.dependencies), /Newsletter draft failed: Kit request timed out[\s\S]*Rerun the same pnpm newsletter command/);
  assert.match(mock.logs.join('\n'), /Preview: \/tmp\/newsletter-preview.html/);
});

test('standalone reruns reuse an existing Kit broadcast without creating or updating one', async () => {
  const mock = mockDependencies();
  const requests = [];
  mock.dependencies.createDraft = (value) => createNewsletterDraft({
    ...value,
    apiKey: 'mock-key',
    emailTemplateId: 29838,
    fetchImpl: async (url, init) => {
      requests.push({ url, method: init.method });
      return new Response(JSON.stringify({
        broadcasts: [{ id: 77, status: 'draft', description: 'swizec.com article: https://swizec.com/blog/example/' }],
        pagination: { has_next_page: false },
      }));
    },
  });
  const result = await createNewsletter({}, mock.dependencies);
  assert.equal(result.id, 77);
  assert.equal(result.created, false);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].method, 'GET');
  assert.match(mock.logs.join('\n'), /Newsletter already exists: https:\/\/app.kit.com\/broadcasts\/77/);
});
