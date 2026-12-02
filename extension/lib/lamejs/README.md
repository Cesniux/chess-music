# lamejs (MP3 encoder)

This folder holds `lame.min.js` from the npm package **lamejs 1.2.1**, unchanged.

- What it is: a JavaScript port of the LAME MP3 encoder. Chess Music uses it only to
  turn the finished song into an MP3 file when you press download.
- Source: https://github.com/zhuker/lamejs (npm: https://www.npmjs.com/package/lamejs)
- LAME project: https://lame.sourceforge.net
- Licence: GNU Lesser General Public License, version 3 (LGPL-3.0).
  See `COPYING.LESSER.txt` and `COPYING.txt` in this folder, and the short note
  from the lamejs authors in `LICENSE-lamejs.txt`.
- SHA-256 of `lame.min.js`: `15d285e2587b3bdbfd18a68de6ce07cc074f7480a82c3815da2dc1c348ec6df4`

The library is kept as its own separate file, so anyone can replace it with another
build of lamejs. To refresh it from npm: `npm install`, then `node tools/vendor-lamejs.mjs`.
