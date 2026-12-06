import { loadNewsletterEnv, prepareNewsletter } from './newsletter/prepare.mjs';

await loadNewsletterEnv();
const result = await prepareNewsletter({ article: process.argv[2] });
console.log(`Subject: ${result.subject}\nPreview: ${result.preview}\nAssets are ready for the next article commit.`);
