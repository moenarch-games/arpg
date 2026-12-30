# The models

What ARPG shows from Blender is made here, and only ARPG uses it.

| Kit | What it is | Built by |
| --- | --- | --- |
| [`crypt-halls`](crypt-halls.md) | every stone and thing of the dungeon, on one atlas | `crypt-halls.ts` |
| [`crypt-undead`](crypt-undead.md) | five undead with their movements | `crypt-undead.ts` |

The recipes are in `recipes/`, the finished models in `../assets/kits/<name>`. Nobody needs Blender to build or play the game.

## Changing a model

[asset-tooling](https://github.com/moritzbrantner/asset-tooling) is the tool: a checkout beside this repository, with `bun install` done, Blender (`mise run setup:blender` there) and KTX-Software's `ktx`.

```sh
ASSET_TOOLING_BLENDER=<blender> bun kits/crypt-halls.ts
```

That builds in `target/kits/crypt-halls`, checks what the kit may cost, and writes `assets/kits/crypt-halls`. Commit the recipe and the models together. Files there are named by their contents, so a changed piece adds only itself. Do not commit pictures of the models.

`ASSET_TOOLING_BLENDER=<blender> bun test --timeout 120000 kits/test/<name>.test.ts` builds a kit and checks it. CI does not run it.

The figures are put together from asset-tooling's published bodies, garments, arms and movements; `lineage.json` beside the models names them. `crypt-halls` borrows `crypt_undead.py`'s shader arithmetic.

Building a kit again without a change gives other bytes for the halls and for three of the figures: Blender lays their texture maps out anew each time. Triangles stay the same. So commit a new build only when something was changed.

The page loads single files, so `assets/kits` holds those, with an index, and not the whole bundle. `bun run kits` in `web/` copies them to where the page finds them.

The heroes, their clothes and arms and the sounds are not here: other games use them too, so they are releases.
