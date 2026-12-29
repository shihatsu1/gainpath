import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '..', '..', '..')
const ttfRoot = process.env.TTF_DIR ? resolve(process.env.TTF_DIR) : ''

if (!ttfRoot) {
  throw new Error('Set TTF_DIR to the TalktoFit repo folder (e.g. TTF_DIR=/path/to/GainPath-3d/talktofit)')
}

const playerDir = resolve(ttfRoot, 'web/src/player')
const threeDir = resolve(ttfRoot, 'node_modules/three')
const assetGzPath = resolve(here, 'asset-gz.ts')

function replaceAssetGz() {
  return {
    name: 'gp-replace-ttf-asset-with-gz',
    enforce: 'pre',
    resolveId(source, importer) {
      if (
        importer &&
        importer.startsWith(playerDir) &&
        (source === './asset' || source === './asset.ts')
      ) {
        return assetGzPath
      }
      return null
    },
  }
}

export default {
  root: here,
  publicDir: false,
  plugins: [replaceAssetGz()],
  resolve: {
    alias: [
      { find: /^@ttf-player\/(.+)$/, replacement: resolve(playerDir, '$1') },
      { find: /^three\/addons\/(.+)$/, replacement: resolve(threeDir, 'examples/jsm/$1') },
      { find: /^three$/, replacement: resolve(threeDir, 'build/three.module.js') },
    ],
    dedupe: ['three'],
  },
  build: {
    outDir: resolve(repoRoot, 'vendor'),
    emptyOutDir: false,
    lib: {
      entry: resolve(here, 'entry.ts'),
      formats: ['iife'],
      name: 'GPViewer',
      fileName: () => 'ttf-viewer-2.2.4.min.js',
    },
    minify: true,
    sourcemap: false,
  },
}
