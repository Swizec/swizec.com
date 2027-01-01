import assert from 'node:assert/strict';
import test from 'node:test';
import { articleOptions, publishArticle } from '../scripts/new-article.mjs';

const article = 'pages/blog/a-new-article/index.mdx';
const newsletter = {
  file: article,
  subject: 'A new article',
  html: '<p>The new article.</p>',
  articleUrl: 'https://swizec.com/blog/a-new-article/',
  preview: '/tmp/newsletter.html',
};
const draft = { id: 123, url: 'https://app.kit.com/broadcasts/123', created: true };

function pipeline({ branch = 'master', staged = 1, failure, prepareError, draftError } = {}) {
  const events = [];
  const logs = [];
  const dependencies = {
    async archive() {},
    async sync() { return 0; },
    run(cmd, args, options) {
      events.push({ kind: 'command', cmd, args, options });
      if (failure?.(cmd, args)) return { status: 1, stdout: '' };
      if (cmd === 'git' && args[0] === 'rev-parse') return { status: 0, stdout: `${branch}\n` };
      if (cmd === 'git' && args[0] === 'diff') return { status: staged, stdout: '' };
      return { status: 0, stdout: '' };
    },
    async prepare(options) {
      events.push({ kind: 'prepare', options });
      if (prepareError) throw prepareError;
      return newsletter;
    },
    async createDraft(value) {
      events.push({ kind: 'draft', newsletter: value });
      if (draftError) throw draftError;
      return draft;
    },
    log(message) { logs.push(message); },
  };
  return { events, logs, dependencies };
}

test('prepares newsletter assets before the manifest and commit; creates the draft only after pushing', async () => {
  const mock = pipeline();
  assert.deepEqual(await publishArticle({ message: 'Publish my article', article }, mock.dependencies), draft);
  assert.deepEqual(mock.events.map((event) => event.kind === 'command' ? [event.cmd, ...event.args] : event.kind), [
    ['bun', 'bin/download-images.ts'],
    ['bun', 'bin/index-articles.ts'],
    'prepare',
    ['node', 'scripts/build-image-manifest.mjs'],
    ['git', 'rev-parse', '--abbrev-ref', 'HEAD'],
    ['git', 'add', 'pages', 'lib/image-manifest.json'],
    ['git', 'diff', '--cached', '--quiet', '--', 'pages', 'lib/image-manifest.json'],
    ['git', 'commit', '-m', 'Publish my article', '--', 'pages', 'lib/image-manifest.json'],
    ['git', 'push', 'origin', 'master'],
    'draft',
  ]);
  assert.deepEqual(mock.events.find((event) => event.kind === 'prepare').options, { article });
  assert.equal(mock.events.find((event) => event.kind === 'draft').newsletter, newsletter);
});

test('social archives use the selected article before commit and fail independently', async () => {
  const mock = pipeline();
  mock.dependencies.archive = async file => {
    mock.events.push({ kind: 'archive', file });
    throw new Error('archive unavailable');
  };
  assert.deepEqual(await publishArticle({}, mock.dependencies), draft);
  const position = mock.events.findIndex(event => event.kind === 'archive');
  assert.equal(mock.events[position].file, newsletter.file);
  assert.equal(mock.events[position - 1].kind, 'prepare');
  assert.equal(mock.events[position + 1].args[0], 'scripts/build-image-manifest.mjs');
  assert.match(mock.logs.join('\n'), /Social post archive skipped: archive unavailable/);
});

test('refreshes syndication before staging pages and continues if Bluesky is unavailable', async () => {
  const mock = pipeline();
  mock.dependencies.sync = async () => {
    mock.events.push({ kind: 'sync' });
    throw new Error('offline');
  };
  assert.deepEqual(await publishArticle({}, mock.dependencies), draft);
  const sync = mock.events.findIndex(event => event.kind === 'sync');
  assert.ok(sync >= 0 && sync < mock.events.findIndex(event => event.args?.[0] === 'add'));
  assert.match(mock.logs.join('\n'), /Syndication refresh skipped: offline/);
});

test('commit uses explicit output pathspecs, leaving unrelated staged changes alone', async () => {
  const mock = pipeline();
  await publishArticle({}, mock.dependencies);
  const commit = mock.events.find((event) => event.cmd === 'git' && event.args[0] === 'commit');
  assert.deepEqual(commit.args, ['commit', '-m', 'Update articles', '--', 'pages', 'lib/image-manifest.json']);
  assert.equal(mock.events.some((event) => event.args?.includes('--all') || event.args?.includes('-A')), false);
});

test('a retry with no staged changes still pushes and looks up the draft', async () => {
  const mock = pipeline({ staged: 0 });
  const result = await publishArticle({}, mock.dependencies);
  assert.equal(result.id, 123);
  assert.equal(mock.events.some((event) => event.args?.[0] === 'commit'), false);
  assert.deepEqual(mock.events.slice(-2).map((event) => event.kind === 'command' ? event.args : event.kind), [
    ['push', 'origin', 'master'], 'draft',
  ]);
});

test('feature branch publishing pushes that branch and explains production asset availability', async () => {
  const mock = pipeline({ branch: 'codex/new-article' });
  await publishArticle({}, mock.dependencies);
  const push = mock.events.find((event) => event.args?.[0] === 'push');
  assert.deepEqual(push.args, ['push', 'origin', 'codex/new-article']);
  assert.match(mock.logs.join('\n'), /codex\/new-article.*deploys to production/);
});

test('failed image downloads warn but still index, prepare, commit, push, and create the draft', async () => {
  const mock = pipeline({ failure: (cmd, args) => cmd === 'bun' && args[0] === 'bin/download-images.ts' });
  assert.deepEqual(await publishArticle({}, mock.dependencies), draft);
  assert.match(mock.logs.join('\n'), /fix-images failed; continuing with existing image URLs/);
  assert.match(mock.logs.join('\n'), /rerun `bun bin\/download-images.ts`/);
  assert.deepEqual(mock.events.map((event) => event.kind === 'command' ? event.args[0] : event.kind), [
    'bin/download-images.ts', 'bin/index-articles.ts', 'prepare', 'scripts/build-image-manifest.mjs',
    'rev-parse', 'add', 'diff', 'commit', 'push', 'draft',
  ]);
});

for (const script of ['bin/index-articles.ts']) {
  test(`${script} failure still runs remaining preparation steps, but prevents commits, pushes, and drafts`, async () => {
    const mock = pipeline({ failure: (cmd, args) => cmd === 'bun' && args[0] === script });
    await assert.rejects(publishArticle({}, mock.dependencies), /Skipping commit, push, and newsletter draft/);
    assert.deepEqual(mock.events.map((event) => event.kind === 'command' ? [event.cmd, ...event.args] : event.kind), [
      ['bun', 'bin/download-images.ts'],
      ['bun', 'bin/index-articles.ts'],
      'prepare',
      ['node', 'scripts/build-image-manifest.mjs'],
    ]);
  });
}

test('newsletter asset failure still refreshes the manifest, but prevents commit, push, and draft creation', async () => {
  const mock = pipeline({ prepareError: new Error('Cannot render code image') });
  await assert.rejects(publishArticle({}, mock.dependencies), /1 of 4 steps failed: newsletter assets/);
  assert.match(mock.logs.join('\n'), /Cannot render code image/);
  assert.deepEqual(mock.events.map((event) => event.kind), ['command', 'command', 'prepare', 'command']);
  assert.deepEqual(mock.events.at(-1).args, ['scripts/build-image-manifest.mjs']);
});

test('preparation failures retain recovery hints and a combined summary before git is skipped', async () => {
  const mock = pipeline({
    failure: (cmd) => cmd === 'bun' || cmd === 'node',
    prepareError: new Error('Cannot render code image'),
  });
  await assert.rejects(publishArticle({}, mock.dependencies), /3 of 4 steps failed: index-articles, newsletter assets, image manifest/);
  const logs = mock.logs.join('\n');
  assert.match(logs, /rerun `bun bin\/download-images.ts`/);
  assert.match(logs, /fix-images failed; continuing/);
  assert.match(logs, /OPENAI_API_KEY and POSTGRES_URL/);
  assert.match(logs, /Cannot render code image/);
  assert.match(logs, /rerun `pnpm images`/);
  assert.equal(mock.events.some((event) => event.cmd === 'git' || event.kind === 'draft'), false);
});

for (const [name, failure] of [
  ['image manifest', (cmd) => cmd === 'node'],
  ['branch lookup', (cmd, args) => cmd === 'git' && args[0] === 'rev-parse'],
  ['git add', (cmd, args) => cmd === 'git' && args[0] === 'add'],
  ['git commit', (cmd, args) => cmd === 'git' && args[0] === 'commit'],
  ['git push', (cmd, args) => cmd === 'git' && args[0] === 'push'],
]) {
  test(`${name} failure prevents draft creation`, async () => {
    const mock = pipeline({ failure });
    await assert.rejects(publishArticle({}, mock.dependencies), /failed/);
    assert.equal(mock.events.some((event) => event.kind === 'draft'), false);
    if (name !== 'git push') assert.equal(mock.events.some((event) => event.args?.[0] === 'push'), false);
  });
}

test('git diff errors are failures, not a clean working tree', async () => {
  const mock = pipeline({ staged: 128 });
  await assert.rejects(publishArticle({}, mock.dependencies), /Could not check staged article changes/);
  assert.equal(mock.events.some((event) => event.args?.[0] === 'push' || event.kind === 'draft'), false);
});

test('a detached HEAD cannot commit, push, or create a draft', async () => {
  const mock = pipeline({ branch: 'HEAD' });
  await assert.rejects(publishArticle({}, mock.dependencies), /detached HEAD/);
  assert.equal(mock.events.some((event) => ['add', 'commit', 'push'].includes(event.args?.[0]) || event.kind === 'draft'), false);
});

test('draft errors explain that the article is already pushed and the same command can recover', async () => {
  const mock = pipeline({ draftError: new Error('Kit timeout') });
  await assert.rejects(publishArticle({}, mock.dependencies), /Article pushed, but the newsletter draft failed: Kit timeout[\s\S]*Rerun the same pnpm article command/);
  assert.equal(mock.events.at(-1).kind, 'draft');
  assert.equal(mock.events.at(-2).args[0], 'push');
});

test('CLI accepts the existing optional commit message and an explicit article in either order', () => {
  assert.deepEqual(articleOptions([]), { message: 'Update articles' });
  assert.deepEqual(articleOptions(['Publish this']), { message: 'Publish this' });
  assert.deepEqual(articleOptions(['--article', article]), { message: 'Update articles', article });
  assert.deepEqual(articleOptions(['Publish this', '--article', article]), { message: 'Publish this', article });
  assert.deepEqual(articleOptions(['--article', article, 'Publish this']), { message: 'Publish this', article });
});

test('CLI rejects missing paths, unsupported switches, and extra positional arguments', () => {
  for (const args of [['--article'], ['--article', '--other']]) {
    assert.throws(() => articleOptions(args), /--article needs/);
  }
  for (const args of [['--unknown'], ['first message', 'another message']]) {
    assert.throws(() => articleOptions(args), /Usage:/);
  }
});
