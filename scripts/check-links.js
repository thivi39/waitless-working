'use strict';
const { readdirSync, readFileSync, existsSync, statSync } = require('node:fs');
const { join, dirname, normalize } = require('node:path');
const root = process.cwd();
const htmlFiles = [];
function walk(dir) {
  for (const item of readdirSync(dir)) {
    if (['node_modules', '.firebase', 'functions'].includes(item)) continue;
    const p = join(dir, item);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (p.endsWith('.html')) htmlFiles.push(p);
  }
}
walk(root);
let broken = 0;
const attrRe = /(?:href|src)="([^"]+)"/g;
for (const file of htmlFiles) {
  const html = readFileSync(file, 'utf8');
  let match;
  while ((match = attrRe.exec(html))) {
    const url = match[1];
    if (url.startsWith('http') || url.startsWith('#') || url.startsWith('mailto:') || url.startsWith('tel:')) continue;
    const clean = url.split('?')[0].split('#')[0];
    if (!clean || clean === '/') continue;
    const full = clean.startsWith('/') ? join(root, clean) : normalize(join(dirname(file), clean));
    if (!existsSync(full)) {
      console.error(`Broken link in ${file}: ${url}`);
      broken += 1;
    }
  }
}
if (broken) process.exit(1);
console.log(`Checked links in ${htmlFiles.length} HTML files.`);
