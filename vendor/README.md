# vendor/

Third-party scripts GainPath loads **on demand** (never at startup), served from
the app's own origin instead of a CDN. They are the exact files the app used to
load from cdnjs / jsDelivr: each was checked against the `sha384` integrity value
that `index.html` carried, and they match byte for byte. jsPDF 4.2.1 is
`dist/jspdf.umd.min.js` from the npm package, checked against the registry's `sha512`.

| File | Library | Version | Licence | sha384 |
|---|---|---|---|---|
| `chart-4.4.1.min.js` | Chart.js | 4.4.1 | MIT | `bs/nf9FbdNouRbMiFcrcZfLXYPKiPaGVGplVbv7dLGECccEXDW+S3zjqSKR5ZEaD` |
| `jspdf-4.2.1.min.js` | jsPDF | 4.2.1 | MIT | `qovJwSBbRDPP5cEjCp8S0UP66wrvnjaa60XMOGzTNanrThcrGfXfnZkvgY8N1KT3` |
| `emailjs-browser-4.4.1.min.js` | @emailjs/browser | 4.4.1 | BSD-3-Clause | `SALc35EccAf6RzGw4iNsyj7kTPr33K7RoGzYu+7heZhT8s0GZouafRiCg1qy44AS` |
| `ttf-viewer-2.2.4.min.js` | TalktoFit 3D Exercises web player + three.js (with `.gz` loader) | 2.2.4 | MIT | `KP3YKWwmOo4pT1r5X8EgwIRMiz/rI9ABXnX2cVwowq2tfvvXeg0HFRFZQybDlsAt` |

- `ttf-viewer-2.2.4.min.js` is built from the upstream TalktoFit player (`https://github.com/cihataykas/talktofit-3d-exercises`, v2.2.4) with `scripts/anim/viewer/vite.config.mjs`, replacing `asset.ts` via Vite resolve plugin so model files load from `.gz` with `DecompressionStream('gzip')`:
  `TTF_DIR=<GainPath-3d>/talktofit npx --prefix <GainPath-3d>/talktofit vite build --config scripts/anim/viewer/vite.config.mjs`
  Three.js (`three`, MIT) is bundled inside it.

- Loaded by `loadLib(name)` in `js/ui-core.js` the first time they are needed
  (Climb charts, the monthly PDF, the feedback form).
- Precached by `sw.js` (`LIB_URLS`) so they work offline, except the 3D viewer: it is kept in the image cache after its first use, so the install stays small.
- File names carry the version, so a cached copy is never stale. To upgrade a
  library, add the new file, point `LIBS` in `js/ui-core.js` and `LIB_URLS` in
  `sw.js` at it, bump `CACHE_NAME`, and delete the old file.
- To re-verify a file: `openssl dgst -sha384 -binary <file> | openssl base64 -A`.
