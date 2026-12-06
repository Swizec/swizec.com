// pnpm article ["commit message"] [--article pages/blog/<slug>/index.mdx]
// Prepare newsletter assets before the article commit, then create the Kit
// draft only after indexing, asset generation, commit, and push all succeed.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { loadNewsletterEnv, prepareNewsletter } from './newsletter/prepare.mjs';
import { createNewsletterDraft } from './newsletter/kit.mjs';

export function articleOptions(args) {
  const options = { message: 'Update articles' };
  let hasMessage = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--article') {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error('--article needs a pages/blog/<slug>/index.mdx path');
      options.article = args[++i];
    } else if (args[i].startsWith('--') || hasMessage) {
      throw new Error('Usage: pnpm article ["commit message"] [--article pages/blog/<slug>/index.mdx]');
    } else {
      options.message = args[i];
      hasMessage = true;
    }
  }
  return options;
}

export async function publishArticle({ message = 'Update articles', article } = {}, {
  run = spawnSync,
  prepare = prepareNewsletter,
  createDraft = createNewsletterDraft,
  log = console.log,
} = {}) {
  function command(cmd, args, options = {}) {
    const result = run(cmd, args, { stdio: 'inherit', ...options });
    if (result.error || result.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed${result.error ? `: ${result.error.message}` : ''}`);
    return result;
  }

  const failed = [];
  for (const [name, script] of [['fix-images', 'bin/download-images.ts'], ['index-articles', 'bin/index-articles.ts']]) {
    log(`\n▶ ${name}`);
    try { command('bun', [script]); } catch (error) { failed.push(error.message); }
  }
  if (failed.length) throw new Error(`${failed.join('\n')}\nSkipping commit, push, and newsletter draft; fix the steps above and rerun.`);

  log('\n▶ newsletter assets');
  const newsletter = await prepare({ article });
  log(`Subject: ${newsletter.subject}\nPreview: ${newsletter.preview}`);

  log('\n▶ image manifest');
  command('node', ['scripts/build-image-manifest.mjs']);

  log('\n▶ git');
  const branch = command('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { stdio: 'pipe', encoding: 'utf8' }).stdout.trim();
  if (branch === 'HEAD') throw new Error('Cannot publish an article from a detached HEAD; switch to a branch and rerun.');
  // Commit only pipeline outputs, preserving unrelated staged work.
  const outputs = ['pages', 'lib/image-manifest.json'];
  command('git', ['add', ...outputs]);
  const staged = run('git', ['diff', '--cached', '--quiet', '--', ...outputs]);
  if (staged.status === 1) command('git', ['commit', '-m', message, '--', ...outputs]);
  else if (staged.status !== 0) throw new Error('Could not check staged article changes');
  else log('No article changes to commit; checking push and newsletter draft.');

  // Still push when there is no new commit: this recovers a previous failed
  // push, and the draft lookup below recovers a previous failed Kit request.
  command('git', ['push', 'origin', branch]);
  if (branch !== 'master') log(`Note: pushed branch "${branch}"; newsletter image URLs will work on swizec.com after it deploys to production.`);

  log('\n▶ ConvertKit draft');
  let draft;
  try {
    draft = await createDraft(newsletter);
  } catch (error) {
    throw new Error(`Article pushed, but the newsletter draft failed: ${error.message}\nRerun the same pnpm article command to retry; an existing broadcast will be reused.`);
  }
  log(`\n✓ Article processed and pushed. ${draft.created ? 'Created newsletter draft' : 'Newsletter already exists'}: ${draft.url}`);
  return draft;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await loadNewsletterEnv();
    await publishArticle(articleOptions(process.argv.slice(2)));
  } catch (error) {
    console.error(`\n✗ ${error.message}`);
    process.exitCode = 1;
  }
}
