import { copyNewsletterAssets } from './newsletter/assets.mjs';

console.log(`  newsletter assets → /page-assets/ : ${await copyNewsletterAssets()} copied`);
