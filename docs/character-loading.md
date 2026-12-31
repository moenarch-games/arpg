# Character loading

Setup acquires the rolling `humanoid-body-male` producer index, the default generic body,
its shared clips, sword, shield, referenced textures and JSON attachments. It serves
these selected per-entry files locally; the browser never downloads a release tar.

The body comes in underwear. `clothing` in `character-bundles.js` names what the hero wears
from the `humanoid-clothing` garment library of moenarch-games/kit-characters: seven Ranger pieces, and a texture
and palette colour for each material zone. Setup downloads the library's tar and
`scripts/dress-character.ts` joins body and garments into one glTF once: garments bind to
the body's joints by name, covered body regions are not drawn, and the garments' morph
targets are left out. The runtime loads the result like any other entry. A newer body or
library release, a changed outfit or a missing file makes him again.

The sword and shield come from the rolling `humanoid-equipment` release there (asset-tooling
#517), which `equipment.index` and `equipment.ref` name: they download beside the
character, and a newer upload of either release refreshes the local copy.
The outfit, socket configuration and animation choices in `character-bundles.js`
remain the game’s authority for presentation.

`bun run characters` performs acquisition and copies the installed Three.js Basis
transcoder into `public/decoders/basis/`. Builds do not acquire anything. An unchanged
release performs no file writes; missing files are repaired individually. A failed
replacement retains the previous complete local release. The game canvas stays
mounted while hidden on character selection, so KTX2 capability detection uses the
same renderer that draws the world. Hidden canvases do not render frames.

The release holds several hundred clips in one file. Setup keeps the ones `animation` in
`character-bundles.js` names (`scripts/trim-clips.ts`, value for value), which takes the file
from 5.0 MB to 0.4 MB.

## The crypt and its monsters

`bun run kits` (part of `bun run setup`) copies the entries the game draws from the two kits of this
repository ([`kits/`](../kits/README.md)) into `public/kits/`: `crypt-halls` (2.1 MB, every stone and thing of the dungeon) and `crypt-undead`
(3.9 MB, five figures). They load after the hero, the room first, then one monster after another. The game never
waits for them: until a model is there, or if it fails, its plain stand-in is drawn.

| File | What it does |
| --- | --- |
| `monster-bundles.js` | which figure an arpg-core monster definition is, its gaits and where its blow lands in the clip |
| `monster-layer.ts` | what a monster's state means to the character layer it shares with the heroes; its defeat |
| `bone-debris.ts` | cuts a figure of bones by joint and lets the parts fly, settle and go; at most 120 |
| `crypt-layout.ts` | lays walls, posts, floor, fires and litter from the snapshot's boxes, the same way every time |
| `crypt-layer.ts` | draws them in instanced batches, cuts down walls that hide a fight, moves gates, chests and arrows, and gives the nearest four fires real light |
| `detail.ts` | steps down for good when the page runs slower than about 24 frames a second: first no firelight, mirrors and shadows, then the plain boxes |

A browser that draws WebGL in software starts with the plain crypt and does not download the kits; `?detail=full`,
`lean` or `plain` picks a level by hand.

Measured on 2026-12-29 on an RTX 3060 Ti in Chrome at 1440 × 900, processor and graphics card together per frame,
median: a room with the hero and six monsters 4.3 ms before and 8.1 ms after; two heroes in split screen 9.0 ms
before and 9.4 ms after. Both are inside the 16.7 ms of 60 frames a second.

## Observed production-build comparison (2026-10-23)

Measured with the former `humanoid-ranger-male` figure, which came ready dressed; not
repeated since.

Three paired cold Chromium 156.0.8078.4 contexts, SwiftShader, 1280×800, 40 ms network
latency and 1,250,000 bytes/s download. Both are Vite production previews without HTTP
body compression. Medians are observations of this controlled local environment;
GitHub Pages compression, cache state, real GPUs and networks may change the result.
Before: current main plus PR #244’s full-archive change, old renderer `c850bda`.
After: the same Rust/WASM build and default equipment with compressed entries and
renderer `d8130b3` (3d-lab #158; validated candidate `79ecba1`). The shared loader separately compares every one of the
52 clips at three sample times with plain Three.js on default and knight entries.

| Observation | Before | After | Reduction |
| --- | ---: | ---: | ---: |
| Character/equipment asset bodies | 14,942,522 bytes | 8,820,637 bytes | 41.0% |
| All resource transfer bytes, including HTTP overhead and codecs | 18,986,425 | 13,442,764 | 29.2% |
| Navigation → Ready | 16.82 s | 12.57 s | 25.3% |
| Navigation → entered world frame | 17.19 s | 12.92 s | 24.8% |

The complete setup tar was 32,044,544 bytes, but the old browser already fetched only
its selected unpacked resources. Therefore the tar-to-entry size ratio is not the
browser startup improvement. Codec acquisition/transcoding and application/WASM
loading remain visible in the measurements above. Leaving and re-entering the world
on the same page reuses the retained character assets without additional downloads.

Run `bun scripts/measure-character-loading.ts <built-baseline-web-root> [output-dir]`
from `web` after both setup/build steps. It owns temporary preview servers and cold
browser contexts, records per-resource encoded bodies/transfer bytes and timings,
and writes observations plus world screenshots. Ordinary CI uses offline preparation
tests and the real humanoid browser scenarios; no timing threshold is added.
