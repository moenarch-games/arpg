# The halls of the crypt

The stones and things of a crypt seen from above without its roof: what [ARPG](https://github.com/moenarch-games/arpg) lays its dungeon from. The page gets one meshopt and KTX2 download of them (listed in `crypt-halls.index.json`; 2.1 MB).


The game owns its walls, doors and crates as boxes in its own code, of any length. So the kit has no wall modules: it has single stones, and the game lays them in courses inside each box, a little stretched so that they fit. A wall can then go down to its first course where it would hide a fight. The older [crypt kit](crypt-kit.md) has whole walls on a two-metre grid, three metres high, for a camera at eye level; nothing uses it yet.

## Pieces

All are nodes of one file, `crypt-halls.pieces`, each at the origin: the middle of its foot, or the hinge of what turns. Metres, +Y up, the front looks along +Z. The descriptor has each one's triangles and bounds, `light` where a flame stands over it, the chest's `hinge`, and the bow's `tips` and `nock`.

| Pieces | For |
| --- | --- |
| `block-a` to `block-f` | wall courses: 0.9, 0.7 and 0.5 m long, 0.5 m high and deep, each length once whole and once chipped |
| `cap-a`, `cap-b` | copings, a hand wider than the wall |
| `post`, `bowl` | gate posts and corners, and the bowl of fire on a gate post |
| `niche` | a burial niche two courses high and 1.4 m wide, with skulls, bones and candles |
| `torch` | hangs on a wall's face, from the middle of its bracket |
| `floor-a`, `-b`, `-c`, `-grave` | 2 m squares of slabs whose top is the ground; the last is a ledger stone with a worn cross |
| `slab-a`, `slab-b` | paving 0.65 m square and 0.15 m thick for platforms, steps and ramps |
| `threshold`, `gate` | a slot across a 1.8 m doorway, and the iron grate that stands in it or sinks into it |
| `hatch` | the way out: a double door in the floor |
| `chest`, `chest-lid`, `chest-gold`, `gold` | a chest that opens, what is in it, and a heap of coins |
| `crate`, `splinter-a`, `splinter-b` | two crates on each other, 0.5 × 1 × 0.5 m, and what is left of them |
| `bow`, `arrow` | a long bow without its string, which the game draws, and an arrow from its nock |
| `bones-a`, `bones-b`, `candles`, `rubble` | litter for the foot of a wall |

## Look

[`kits/recipes/crypt_halls.py`](recipes/crypt_halls.py) builds plain chamfered shapes and paints them for one bake: cold grey stone from a CC0 Poly Haven scan (`rock_boulder_dry`), laid elsewhere on every stone, with worn edges, damp stains and dark joints; old planks (`old_planks_02`); rusted iron. The rounding of the edges and the relief are in the normal map, so a block has 44 triangles. Everything lies on one atlas, 2048 px for the colour and half that for the normals. Candle flames are a second material, `crypt-halls.glow`, in plain colour that the game lets shine; fires over torches and bowls are the game's.

It borrows the shader arithmetic of [the undead's recipe](crypt-undead.md) as the input `nodes`.

## Build

```sh
git -C ../asset-tooling lfs pull --include="assets/canonical/poly-haven.rock-boulder-dry-*/**,assets/canonical/poly-haven.old-planks-02-diff-*/**"
ASSET_TOOLING_BLENDER=<blender> bun kits/crypt-halls.ts
```

About a minute. It needs KTX-Software's `ktx`.

## Where it departs from the standard

- **No levels of detail.** The camera keeps its distance, and a piece has a few dozen to 1,200 triangles.
- **Normals in tangent space**, baked from the shapes' own rounding: pieces are turned, mirrored by half turns and stretched when they are laid.
- **No collision.** The boxes are the game's.

## Adding a piece

A function and a line in `PIECES`. [`test/crypt-halls.test.ts`](test/crypt-halls.test.ts) checks that a solid piece keeps to its box: add it to `BOXES`.
