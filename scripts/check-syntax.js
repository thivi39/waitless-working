'use strict';
const { execFileSync } = require('node:child_process');
const { readdirSync, statSync } = require('node:fs');
const { join } = require('node:path');
const root = process.cwd();
const files = [];
function walk(dir) {
  for (const item of readdirSync(dir)) {
    if (['node_modules', '.firebase'].includes(item)) continue;
    const p = join(dir, item);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (p.endsWith('.js')) files.push(p);
  }
}
walk(root);
for (const file of files) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}
console.log(`Checked ${files.length} JavaScript files.`);
