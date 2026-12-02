// Copies the MP3 encoder (lamejs) from node_modules into the extension, unchanged.
// Run with: node tools/vendor-lamejs.mjs
// The licence texts are taken from /usr/share/common-licenses when present (Debian/Ubuntu).

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.join(root, 'node_modules', 'lamejs');
const to = path.join(root, 'extension', 'lib', 'lamejs');
mkdirSync(to, { recursive: true });

const version = JSON.parse(readFileSync(path.join(from, 'package.json'), 'utf8')).version;
copyFileSync(path.join(from, 'lame.min.js'), path.join(to, 'lame.min.js'));
copyFileSync(path.join(from, 'LICENSE'), path.join(to, 'LICENSE-lamejs.txt'));
const sha = createHash('sha256').update(readFileSync(path.join(to, 'lame.min.js'))).digest('hex');

for (const [source, name] of [['LGPL-3', 'COPYING.LESSER.txt'], ['GPL-3', 'COPYING.txt']]) {
  const file = path.join('/usr/share/common-licenses', source);
  if (existsSync(file)) copyFileSync(file, path.join(to, name));
  else console.warn(`Licence text not found on this machine: ${file} (keep the existing ${name})`);
}

writeFileSync(path.join(to, 'README.md'), `# lamejs (MP3 encoder)

This folder holds \`lame.min.js\` from the npm package **lamejs ${version}**, unchanged.

- What it is: a JavaScript port of the LAME MP3 encoder. Chess Music uses it only to
  turn the finished song into an MP3 file when you press download.
- Source: https://github.com/zhuker/lamejs (npm: https://www.npmjs.com/package/lamejs)
- LAME project: https://lame.sourceforge.net
- Licence: GNU Lesser General Public License, version 3 (LGPL-3.0).
  See \`COPYING.LESSER.txt\` and \`COPYING.txt\` in this folder, and the short note
  from the lamejs authors in \`LICENSE-lamejs.txt\`.
- SHA-256 of \`lame.min.js\`: \`${sha}\`

The library is kept as its own separate file, so anyone can replace it with another
build of lamejs. To refresh it from npm: \`npm install\`, then \`node tools/vendor-lamejs.mjs\`.
`);
console.log(`lamejs ${version} copied to extension/lib/lamejs (sha256 ${sha})`);
