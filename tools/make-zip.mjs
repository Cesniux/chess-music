// Packs the extension folder into dist/chess-music-<version>.zip.
// Unpack it anywhere, then "Load unpacked" in chrome://extensions and choose the unpacked folder.
// Run with: node tools/make-zip.mjs   (needs the "zip" program)
import { cpSync, existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8')).version;
const dist = path.join(root, 'dist');
const name = `chess-music-${version}`;
mkdirSync(dist, { recursive: true });
cpSync(path.join(root, 'extension'), path.join(dist, name), { recursive: true });
const zip = path.join(dist, `${name}.zip`);
if (existsSync(zip)) unlinkSync(zip);
execFileSync('zip', ['-r', '-q', '-X', `${name}.zip`, name], { cwd: dist });
console.log(`dist/${name}.zip`);
