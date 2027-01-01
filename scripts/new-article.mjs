// One command to run after writing a new article:
// pnpm article ["commit message"] [--article pages/blog/<slug>/index.mdx]
//
//   1. fix-images       — download remote images into the article's img/ folder
//   2. index-articles   — embed new articles in Postgres for related articles
//   3. newsletter assets — render the email, save embed text and discover earlier shares
//   4. image manifest   — refresh dimensions + LQIP, including the new images
//   5. git              — commit pages/ + the manifest and push the current branch
//   6. ConvertKit draft — create a private, unscheduled newsletter after the push
//
// Run every preparation step even if one fails, then report what needs attention.
// Image downloads and social archives are best effort. Other steps must succeed before
// committing, pushing, and creating the draft.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { loadNewsletterEnv, prepareNewsletter } from './newsletter/prepare.mjs';
import { createNewsletterDraft } from './newsletter/kit.mjs';
import { archiveSocialPosts } from './archive-social-posts.mjs';
import { syncSyndication } from './sync-syndication.mjs';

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
  archive = archiveSocialPosts,
  sync = syncSyndication,
  createDraft = createNewsletterDraft,
  log = console.log,
} = {}) {
  function command(cmd, args, options = {}) {
    const result = run(cmd, args, { stdio: 'inherit', ...options });
    if (result.error || result.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed${result.error ? `: ${result.error.message}` : ''}`);
    return result;
  }

  let newsletter;
  const steps = [
    {
      name: 'fix-images',
      cmd: ['bun', 'bin/download-images.ts'],
      optional: true,
      hint: 'remote image download failed — rerun `bun bin/download-images.ts` to retry',
    },
    {
      name: 'index-articles',
      cmd: ['bun', 'bin/index-articles.ts'],
      hint: 'needs OPENAI_API_KEY and POSTGRES_URL (bun reads .env / .env.local)',
    },
    {
      name: 'newsletter assets',
      async run() {
        newsletter = await prepare({ article });
        log(`Subject: ${newsletter.subject}\nPreview: ${newsletter.preview}`);
        try {
          await archive(newsletter.file, { log });
        } catch (error) {
          log(`⚠ Social post archive skipped: ${error.message}`);
        }
        try {
          log(`Added ${await sync({ env: process.env, log })} syndication link(s) to earlier essays.`);
        } catch (error) {
          log(`⚠ Syndication refresh skipped: ${error.message}. The next article run will retry.`);
        }
      },
      hint: 'fix the rendering error and rerun the same `pnpm article` command',
    },
    {
      name: 'image manifest',
      cmd: ['node', 'scripts/build-image-manifest.mjs'],
      hint: 'rerun `pnpm images`',
    },
  ];

  const failed = [];
  for (const step of steps) {
    log(`\n▶ ${step.name}`);
    try {
      if (step.cmd) command(step.cmd[0], step.cmd.slice(1));
      else await step.run();
    } catch (error) {
      if (step.optional) {
        log(`⚠ ${step.name} failed; continuing with existing image URLs: ${error.message} — ${step.hint}`);
      } else {
        failed.push(step);
        log(`✗ ${step.name} failed: ${error.message} — ${step.hint}`);
      }
    }
  }
  if (failed.length) {
    throw new Error(`${failed.length} of ${steps.length} steps failed: ${failed.map((step) => step.name).join(', ')}\nSkipping commit, push, and newsletter draft; fix the steps above and rerun.`);
  }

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
