import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';

if (!config.indexnowKey || !config.siteUrl) {
  console.error('Нужны INDEXNOW_KEY и SITE_URL в .env');
  process.exit(1);
}

const sitemap = fs.readFileSync(path.join(config.root, 'docs', 'sitemap.xml'), 'utf8');
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).filter((u) => u.includes('/uk/'));
if (!urls.length) {
  console.error('В карте сайта нет украинских страниц');
  process.exit(1);
}

const keyLocation = `${config.siteUrl}/${config.indexnowKey}.txt`;
const res = await fetch('https://www.bing.com/indexnow', {
  method: 'POST',
  headers: { 'content-type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: new URL(config.siteUrl).host, key: config.indexnowKey, keyLocation, urlList: urls }),
});
console.log(`IndexNow: ${res.status} ${res.statusText}, отправлено ${urls.length} украинских страниц`);
console.log(`Ключ: ${keyLocation}`);
if (!res.ok) console.log((await res.text()).slice(0, 300));
