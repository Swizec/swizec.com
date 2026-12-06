import { copyNewsletterAssets } from './newsletter/assets.mjs';

console.log(`  newsletter assets → article URLs : ${await copyNewsletterAssets()} copied`);
