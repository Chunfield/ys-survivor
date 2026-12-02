import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const here = (path) => new URL(path, import.meta.url);
const [bundle, model, npc, template, matchStyle, menuStyle, ringStyle, cover, license, physicsLicense] = await Promise.all([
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
  readFile(here('src/art/menu-harbor.webp')),
  readFile(here('node_modules/three/LICENSE'), 'utf8'),
  readFile(here('node_modules/cannon-es/LICENSE'), 'utf8'),
]);
const code = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = template
  .replace('</head>', () => '<style>\n' + matchStyle + '\n' + menuStyle + '\n' + ringStyle + '\n</style>\n</head>')
  .replace('__HARBOR_ART__', () => cover.toString('base64'))
  .replace('__CAMP_NPC__', () => npc.toString('base64'))
  .replace('__PHOTO_DOLL__', () => model.toString('base64'))
  .replace('__GAME_CODE__', () => code)
  .replace('</head>', () => '<!-- Three.js\n' + license + '\ncannon-es\n' + physicsLicense + '-->\n</head>');
await writeFile(here('index.html'), html);
console.log(
  'Built offline game: index.html (' + (Buffer.byteLength(html) / 1024 / 1024).toFixed(2) + ' MiB)',
);
