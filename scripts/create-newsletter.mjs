import { loadNewsletterEnv, prepareNewsletter } from './newsletter/prepare.mjs';
import { createNewsletterDraft } from './newsletter/kit.mjs';

await loadNewsletterEnv();
const newsletter = await prepareNewsletter({ article: process.argv[2] });
console.log(`Subject: ${newsletter.subject}\nPreview: ${newsletter.preview}`);
console.log('Generated images and newsletter-assets.json must be committed and deployed before their swizec.com URLs work.');

const draft = await createNewsletterDraft(newsletter);
console.log(`${draft.created ? 'Created newsletter draft' : 'Newsletter already exists'}: ${draft.url}`);
