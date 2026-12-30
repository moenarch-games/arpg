# The undead of the crypt

Five figures for ARPG's crypt, seen from 18 m above at an angle: one for each of its monster kinds, told apart by their outline. The page gets one meshopt and KTX2 download per figure (listed in `crypt-undead.index.json`; 4 MB for all five).


| Key | Who | Made of | Triangles | Tall |
| --- | --- | --- | --- | --- |
| `crypt-undead.skirmisher` | bare bones in a rag, a notched falchion | the skeleton | 5,700 | 1.84 m |
| `crypt-undead.archer` | bones in a hood and a torn mantle, a long bow | the skeleton | 8,600 | 1.90 m |
| `crypt-undead.defender` | a knight in rusted plate and a tabard, a tower shield and a mace | a skull in plate | 9,200 | 1.86 m |
| `crypt-undead.bruiser` | an executioner: hooded, a leather apron, a two-handed axe | a heavy corpse | 11,100 | 2.11 m |
| `crypt-undead.brute` | a hulk with long arms and claws | a corpse in another build | 6,900 | 1.85 m |

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun kits/crypt-undead.ts
```

About a minute. It needs KTX-Software's `ktx` and the network: the figures are put together from the live releases `humanoid-body-male`, `greyhaven-monsters`, `humanoid-clothing`, `humanoid-equipment` and `humanoid-animations` ([`src/released-kit.ts`](https://github.com/moritzbrantner/asset-tooling/blob/main/src/released-kit.ts)), whose checksums go into `lineage.json`.

[`kits/recipes/crypt_undead.py`](recipes/crypt_undead.py) does one figure a run:

1. **A body.** `bones` lays the [Greyhaven skeleton](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/greyhaven-monsters.md) bone by bone on the shared humanoid's joints, so that every released clip and garment fits it. `reshaping` gives the generic man another build (`SHAPES`): each joint gets an affine, and his mesh, his rig and his clothes all go through it.
2. **What it wears and holds**, by the names of the garment library and the equipment kit (`FIGURES`), with a texture and a colour per material zone. An item gets a joint of its own (`weapon`, `shield`, `bow` with `nock`, `quiver`, `arrow`), so that it can come loose.
3. **Age** (`aged`): grave dirt from the feet up, dark creases, rust on iron, stains on bone, livor and veins on dead skin, old blood.
4. **One atlas**: the pieces' own UV islands are packed again and everything is baked onto them: colour 1024 px, normals 512 px, roughness and metal 256 px. The eyes are a second material, `crypt-undead.glow`, in plain colour: the game lets it shine.

## Movements

[`crypt-undead-clips.ts`](crypt-undead-clips.ts) cuts them from the [humanoid animation kit](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/humanoid-animations.md) with the composer of [Tidefall's figures](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/tidefall-kit.md#movements) and fits them to each figure. They stay in place; the descriptor has each one's length, the speed its feet go at and `at`, when the blow lands.

| Figure | Movements |
| --- | --- |
| `skirmisher`, `archer` | `idle`, `walk`, `run`, `attack`, `stagger` |
| `defender` | `idle`, `guard`, `walk`, `attack` (the shield), `block`, `stagger` |
| `bruiser` | `idle`, `walk`, `attack` (the axe into the ground), `stagger`, `death` |
| `brute` | `idle`, `walk`, `run`, `attack`, `stagger`, `death` |

The skeletons have no `death`: every vertex follows one joint most, so the game cuts the mesh by joint and lets the parts go. The archer's string goes with its fingers until the shot. The node `drawn-arrow` is the arrow on the string, which the game shows while the bow is drawn.

## Where it departs from the standard

- **No levels of detail.** The camera keeps its distance and a room holds a handful of them.
- **The skeleton's mesh is the Greyhaven sculpt, decimated**, from before the rule on simple wireframes ([creatures and characters](https://github.com/moritzbrantner/asset-tooling/blob/main/docs/kit-standard.md#creatures-and-characters)): its bones are rigid, so no loop has to bend.

## Adding one

An entry in `FIGURES`, its pieces in `UNDEAD_PIECES`, its movements in `UNDEAD_MOVEMENTS`. [`test/crypt-undead.test.ts`](test/crypt-undead.test.ts) builds the kit and checks the feet, the reach of the blows, the held joints and the budget.
