// The halls of ARPG's crypt (kits/crypt-halls.md): what a player can touch lies inside the box it stands for, everything is on one
// atlas, and a browser takes it in one small download. The build skips unless ASSET_TOOLING_BLENDER names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { verifyAssetBundleTar } from "asset-tooling/asset-bundle-pack.ts";
import { GLTF_RESOURCES_BUNDLE_PROFILE, verifyAssetBundle } from "asset-tooling/asset-bundle.ts";
import { BUDGET, HALLS_KEY, HALLS_KIT, HALLS_TEXTURES, buildCryptHalls } from "../crypt-halls.ts";
import { TOOLING, kitBudget, kitBudgetViolations, kitCost } from "asset-tooling/game-kit.ts";

/** The box each solid piece stands for: half its width and depth, and its height. */
const BOXES: Record<string, [x: number, height: number, z: number]> = {
  "block-a": [0.45, 0.5, 0.25], "block-b": [0.45, 0.5, 0.25], "block-c": [0.35, 0.5, 0.25], "block-d": [0.35, 0.5, 0.25], "block-e": [0.25, 0.5, 0.25], "block-f": [0.25, 0.5, 0.25],
  niche: [0.7, 1, 0.25], gate: [0.9, 2.01, 0.06], crate: [0.26, 1, 0.26],
};

test("the stone and the wood come from catalogued files", async () => {
  const storage = await readFile(path.join(TOOLING, "catalog/storage.json"), "utf8");
  for (const file of Object.values(HALLS_TEXTURES)) assert.ok(storage.includes(`assets/canonical/${file}`), file);
});

test("the recipe builds pieces that keep to their boxes, on one atlas", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 1_200_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "crypt-halls-"));
  try {
    const built = await buildCryptHalls({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual(manifest.assets.map((entry) => entry.key), [HALLS_KEY]);
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual([...cost.materials].sort(), ["crypt-halls", "crypt-halls.glow"]);
    assert.deepEqual(kitBudgetViolations(cost, kitBudget(BUDGET)), []);

    const pieces = built.descriptor.pieces, nodes = built.document.getRoot().listScenes()[0]!.listChildren().map((node) => node.getName());
    assert.deepEqual([...nodes].sort(), Object.keys(pieces).sort());
    for (const [name, [x, height, z]] of Object.entries(BOXES)) {
      const { min, max } = pieces[name]!.bounds;
      for (const [axis, half] of [[0, x], [2, z]] as const) {
        assert.ok(min[axis]! >= -half - 0.001 && max[axis]! <= half + 0.001, `${name} leaves its box`);
        assert.ok(max[axis]! - min[axis]! > half * 2 - 0.06 || name === "gate", `${name} leaves a gap in its box`);
      }
      assert.ok(min[1]! >= -0.001 && max[1]! <= height + 0.001, `${name} is as tall as its box`);
    }
    for (const [name, { bounds, triangles }] of Object.entries(pieces)) {
      // The floor's top is the ground.
      if (name.startsWith("floor")) assert.ok(bounds.max[1]! > -0.01 && bounds.max[1]! < 0.012, `${name} lies at ${bounds.max[1]}`);
      assert.ok(triangles <= 1300, `${name} has ${triangles} triangles`);
    }
    for (const name of ["torch", "bowl", "niche", "candles"]) assert.equal(pieces[name]!.light!.length, 3, `${name} says where it burns`);

    const index = JSON.parse(await readFile(path.join(outDir, `${HALLS_KIT}.index.json`), "utf8")) as { entries: { files: string[]; textures: string[] }[] };
    const files = index.entries.flatMap((entry) => [...entry.files, ...entry.textures]);
    const bytes = (await Promise.all(files.map(async (file) => (await stat(path.join(outDir, file))).size))).reduce((sum, size) => sum + size, 0);
    assert.ok(bytes < 3_000_000, `a browser takes ${bytes} bytes`);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
