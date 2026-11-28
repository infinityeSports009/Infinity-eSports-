// Usage: node set-domain.mjs https://yoursite.com   (run once, before uploading)
import { readFileSync, writeFileSync } from 'node:fs';
const url = (process.argv[2] || '').replace(/\/+$/, '');
if (!/^https:\/\/[^\s]+$/.test(url)) { console.error('Give your https:// site address.'); process.exit(1); }
for (const file of ['index.html', 'robots.txt', 'sitemap.xml']) {
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, text.replaceAll('https://YOUR-DOMAIN.example', url));
  console.log(file, 'updated');
}
