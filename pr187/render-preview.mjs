import assert from 'node:assert/strict';
import { readFile, writeFile, copyFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
const root = path.resolve(process.argv[2] ?? process.cwd());
const output = path.dirname(fileURLToPath(import.meta.url));
const { renderNewsletter } = await import(pathToFileURL(path.join(root, 'scripts/newsletter/render.mjs')));
const { renderCodeImage } = await import(pathToFileURL(path.join(root, 'scripts/newsletter/code-images.mjs')));
const markdown = await readFile(path.join(output, 'fixture.md'), 'utf8');
const articleUrl = 'https://swizec.com/blog/hillclimbing-your-prompts/';
const articleImage = 'https://swizec.com/page-assets/blog/hillclimbing-your-prompts/img/Your-function-climbs-a-hill-579a8h.png';
const assets = new Map();
assets.set(articleImage, {file: path.join(root,'pages/blog/hillclimbing-your-prompts/img/Your-function-climbs-a-hill-579a8h.png'), type:'image/png'});
const html = await renderNewsletter({
  markdown, articleUrl,
  resolveAsset: async (url) => { assert.equal(url,'./img/Your-function-climbs-a-hill-579a8h.png'); return articleImage; },
  renderCode: async (code) => {
    const image = await renderCodeImage({...code, outputDir: output, publicBaseUrl:'https://swizec.com/page-assets/blog/hillclimbing-your-prompts/img/newsletter/'});
    assets.set(image.src,{file:image.path,type:'image/png'});
    return image;
  },
});
await writeFile(path.join(output,'newsletter.html'),html);
for(const vote of ['thumbsup','thumbsdown']) assert.ok(html.includes(`href="${articleUrl}?vote=${vote}&amp;email={{ subscriber.email_address | url_encode }}#feedback"`));
assert.ok(html.includes('https://i.ytimg.com/vi/YVyjST8jhbA/hqdefault.jpg'));
assert.ok(html.includes('{% if subscriber.first_name != blank %}'));
assert.ok(!html.includes('[sparkjoy|'));
await writeFile(path.join(output,'assertions.txt'),'PASS: Both SparkJoy anchors target the article with vote, subscriber email Liquid, and #feedback.\nPASS: YouTube uses its actual hqdefault thumbnail.\nPASS: Generated newsletter retains subscriber Liquid and contains no raw SparkJoy marker.\n');
let preview = html.replace(/\{% if subscriber.first_name != blank %\}[\s\S]*?\{% endif %\}/g,'Taylor').replaceAll('{{ subscriber.email_address | url_encode }}','taylor%40example.com');
for(const [url,asset] of assets){const data=await readFile(asset.file);preview=preview.replaceAll(url,`data:${asset.type};base64,${data.toString('base64')}`);}
const thumbnailUrl='https://i.ytimg.com/vi/YVyjST8jhbA/hqdefault.jpg';
const thumbnail=await fetch(thumbnailUrl);assert.ok(thumbnail.ok);
const thumbnailData=Buffer.from(await thumbnail.arrayBuffer());await writeFile(path.join(output,'youtube-thumbnail.jpg'),thumbnailData);
preview=preview.replaceAll(thumbnailUrl,`data:image/jpeg;base64,${thumbnailData.toString('base64')}`);
const document=`<!doctype html><html><head><meta charset="utf-8"><title>Newsletter rendering preview</title><style>
*{box-sizing:border-box}body{margin:0;background:#edf1f5;color:#1e293b;font-family:Arial,sans-serif;font-size:16px;line-height:1.5}.page{width:700px;margin:24px auto;background:white;border:1px solid #dbe2ea;border-radius:10px;overflow:hidden}.preview-label{padding:12px 32px;background:#e8eefb;font-size:12px;font-weight:700;color:#38557f;letter-spacing:.06em}.subject{padding:22px 32px 18px;border-bottom:1px solid #e2e8f0}.subject span{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#64748b}.subject h1{font-size:25px;line-height:1.2;margin:5px 0 8px}.subject p{font-size:12px;line-height:1.5;color:#64748b;margin:0}.body{padding:12px 32px 8px}h2{font-size:17px;margin:22px 0 10px}p{margin:12px 0}a{color:#2169c4}img{max-width:100%;height:auto}p>img{width:600px}.body>p>a>img{margin:0 auto}.footer{padding:10px 32px 18px;color:#64748b;font-size:11px;border-top:1px solid #eef2f6}
</style></head><body><main class="page"><div class="preview-label">RENDERING PREVIEW · SAMPLE ARTICLE</div><header class="subject"><span>Subject</span><h1>A ready-to-edit newsletter draft</h1><p>Actual generated HTML in a preview shell. “Taylor” and the email address are sample personalization; images use local preview copies. This is not the Kit editor.</p></header><section class="body">${preview}</section><footer class="footer">SparkJoy links retain the article URL, vote type, subscriber email, and #feedback anchor.</footer></main></body></html>`;
await writeFile(path.join(output,'email-preview.html'),document);
console.log(JSON.stringify({output,rawHtml:'newsletter.html',preview:'email-preview.html',images:[...assets.keys()]}));
