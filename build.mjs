import { build } from 'esbuild';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const here = (path) => new URL(path, import.meta.url);
const licenses = ['three/LICENSE', 'cannon-es/LICENSE', 'peerjs/LICENSE', 'peerjs-js-binarypack/LICENSE',
  'webrtc-adapter/LICENSE.md', 'sdp/LICENSE', 'eventemitter3/LICENSE', '@msgpack/msgpack/LICENSE'];
const [bundle, model, npc, template, matchStyle, menuStyle, ringStyle, cover, notices] = await Promise.all([
  build({
    entryPoints: [fileURLToPath(here('src/game.mjs'))],
    bundle: true,
    format: 'iife',
    minify: true,
    legalComments: 'inline',
    write: false,
    target: 'es2020',
  }),
  readFile(here('photo-doll.glb')),
  readFile(here('characters/tall-doll/tall-photo-doll.glb')),
  readFile(here('src/shell.html'), 'utf8'),
  readFile(here('src/match.css'), 'utf8'),
  readFile(here('src/menu.css'), 'utf8'),
  readFile(here('src/ring.css'), 'utf8'),
  readFile(here('src/art/menu-brawl.webp')),
  Promise.all(licenses.map(async file =>
    file.slice(0, file.lastIndexOf('/')) + '\n' + await readFile(here('node_modules/' + file), 'utf8'))),
]);
const code = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = template
  .replace('</head>', () => '<style>\n' + matchStyle + '\n' + menuStyle + '\n' + ringStyle + '\n</style>\n</head>')
  .replace('__MENU_POSTER__', () => cover.toString('base64'))
  .replace('__CAMP_NPC__', () => npc.toString('base64'))
  .replace('__PHOTO_DOLL__', () => model.toString('base64'))
  .replace('__GAME_CODE__', () => code)
  .replace('</head>', () => '<!--\n' + notices.join('\n') + '-->\n</head>');
const pending = here('.index-' + process.pid + '.tmp');
try {
  await writeFile(pending, html);
  await rename(pending, here('index.html'));
} finally {
  await rm(pending, { force: true });
}
console.log(
  'Built offline game: index.html (' + (Buffer.byteLength(html) / 1024 / 1024).toFixed(2) + ' MiB)',
);
