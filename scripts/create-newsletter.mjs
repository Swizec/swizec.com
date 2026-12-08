// Render an article and create its Kit draft without running article publishing.
import { pathToFileURL } from 'node:url';
import { loadNewsletterEnv, prepareNewsletter } from './newsletter/prepare.mjs';
import { createNewsletterDraft } from './newsletter/kit.mjs';

const usage = 'Usage: pnpm newsletter [pages/blog/<slug>/index.mdx]\n       pnpm newsletter --article pages/blog/<slug>/index.mdx';
const help = `${usage}\n\nCreates a private, unscheduled Kit draft for the latest dated article or the given path.\nReuses an existing newsletter for that article. Prints the subject, local HTML preview, and Kit URL.\nGenerated images and newsletter-assets.json must be committed and deployed for their swizec.com URLs to work.\nThis command does not download article images, index articles, commit, or push.`;

export function newsletterOptions(args) {
  if (args.length === 0) return {};
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return { help: true };
  if (args.length === 1 && args[0] && !args[0].startsWith('-')) return { article: args[0] };
  if (args.length === 2 && args[0] === '--article' && args[1] && !args[1].startsWith('-')) return { article: args[1] };
  throw new Error(usage);
}

export async function createNewsletter({ article, help: showHelp = false } = {}, {
  loadEnv = loadNewsletterEnv,
  prepare = prepareNewsletter,
  createDraft = createNewsletterDraft,
  log = console.log,
} = {}) {
  if (showHelp) {
    log(help);
    return;
  }
  await loadEnv();
  const newsletter = await prepare({ article });
  log(`Subject: ${newsletter.subject}\nPreview: ${newsletter.preview}`);
  log('Generated images and newsletter-assets.json must be committed and deployed before their swizec.com URLs work.');
  let draft;
  try {
    draft = await createDraft(newsletter);
  } catch (error) {
    throw new Error(`Newsletter draft failed: ${error.message}\nRerun the same pnpm newsletter command to retry; an existing broadcast will be reused.`, { cause: error });
  }
  log(`${draft.created ? 'Created newsletter draft' : 'Newsletter already exists'}: ${draft.url}`);
  return draft;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await createNewsletter(newsletterOptions(process.argv.slice(2)));
  } catch (error) {
    console.error(`\n✗ ${error.message}`);
    process.exitCode = 1;
  }
}
