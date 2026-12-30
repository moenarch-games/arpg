// Build the halls of ARPG's crypt (kits/crypt-halls.md): the stones, slabs, gate, lights and
// things its dungeon is laid from, every piece on one baked atlas.
//   git -C ../asset-tooling lfs pull --include="assets/canonical/poly-haven.rock-boulder-dry-*/**,assets/canonical/poly-haven.old-planks-02-diff-*/**"
//   ASSET_TOOLING_BLENDER=<blender> bun kits/crypt-halls.ts [--textures half]
// One Blender run writes every piece as a node of one GLB. It writes the bundle's tar and the meshopt and KTX2 download a browser
// takes, with `crypt-halls.index.json`.
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { Logger, NodeIO } from "asset-tooling/gltf.ts";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "asset-tooling/asset-bundle.ts";
import { storeAssetObject } from "asset-tooling/asset-store.ts";
import { TOOLING, downloadFiles, readKitRecipe, runGameKit } from "asset-tooling/game-kit.ts";
import { blenderScriptSpec } from "asset-tooling/blender-script-spec.ts";
import { canonicalJson } from "asset-tooling/canonical.ts";
import { sha256Bytes } from "asset-tooling/hash.ts";
import { buildKitPart, exportKitBundle, triangles } from "asset-tooling/kit-bundle.ts";
import { withLightingAttributes } from "asset-tooling/scripts/baked-rock-kit.ts";
import { packDownloads } from "asset-tooling/scripts/pack-downloads.ts";

/** What the kit may cost: materials, megabytes of textures on the graphics card and of download, and what one entry may. */
export const BUDGET = { materials: 2, textureMemoryMB: 30, downloadMB: 9 };
const RECIPES = path.join(import.meta.dirname, "recipes");

/** The name of the kit, in the keys and the folder. */
export const HALLS_KIT = "crypt-halls";
export const HALLS_KEY = "crypt-halls.pieces";
export const HALLS_TAR_NAME = "crypt-halls.kit.tar";
export const HALLS_DESCRIPTOR = "crypt-halls-descriptor";
const RECIPE = { script: "crypt_halls.py", nodes: "crypt_undead.py" } as const;

/** The catalogued CC0 scans the stone and the wood are painted from. */
export const HALLS_TEXTURES = {
  stoneColour: "poly-haven.rock-boulder-dry-diff-2k-jpg/rock_boulder_dry_diff_2k.jpg", stoneHeight: "poly-haven.rock-boulder-dry-disp-2k-jpg/rock_boulder_dry_disp_2k.jpg",
  woodColour: "poly-haven.old-planks-02-diff-2k-jpg/old_planks_02_diff_2k.jpg",
} as const;

export type HallsPiece = { triangles: number; bounds: { min: number[]; max: number[] }; light?: number[]; hinge?: number[] };

async function textures() {
  const root = TOOLING, storage = await readFile(path.join(root, "catalog/storage.json"), "utf8");
  return Object.fromEntries(await Promise.all(Object.entries(HALLS_TEXTURES).map(async ([name, file]) => {
    const relative = `assets/canonical/${file}`;
    if (!storage.includes(relative)) throw new Error(`${relative} is not in catalog/storage.json`);
    const bytes = new Uint8Array(await readFile(path.join(root, relative)));
    if (Buffer.from(bytes.subarray(0, 40)).toString("latin1").startsWith("version https://git-lfs")) throw new Error(`${relative} is a Git LFS pointer: run git lfs pull --include="${relative}"`);
    return [name, { file: path.basename(file), bytes, sha256: sha256Bytes(bytes) }] as const;
  })));
}

export async function buildCryptHalls({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const script = await readKitRecipe(RECIPES, RECIPE.script), nodes = await readKitRecipe(RECIPES, RECIPE.nodes), images = await textures();
  log("cut the stones and bake their atlas");
  const part = await buildKitPart(root, {
    workspace: path.join(root, "pieces"), use: "source", allowedValidatorWarnings: ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"],
    files: { [RECIPE.script]: script.bytes, [RECIPE.nodes]: nodes.bytes, ...Object.fromEntries(Object.values(images).map(({ file, bytes }) => [file, bytes])) },
    spec: blenderScriptSpec({
      assetId: HALLS_KEY, blenderVersion: script.blenderVersion, arguments: { schemaVersion: 1 }, output: "crypt-halls.glb", reproducibility: "approximate",
      inputs: {
        script: { path: RECIPE.script, sha256: script.sha256 }, nodes: { path: RECIPE.nodes, sha256: nodes.sha256 },
        ...Object.fromEntries(Object.entries(images).map(([name, { file, sha256 }]) => [name, { path: file, sha256 }])),
      },
    }),
  });
  const document = part.document.setLogger(new Logger(Logger.Verbosity.WARN));
  await withLightingAttributes(document);
  const { asset } = await storeAssetObject(root, { bytes: await new NodeIO().writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" });
  const pieces = (part.observations as { pieces: Record<string, HallsPiece> }).pieces;
  const descriptor = {
    schema: `${HALLS_DESCRIPTOR}-v1`, units: "metre", up: "+Y", facing: "+Z", handedness: "right", origin: "middle of the foot, or the hinge",
    grid: { course: 0.5, wallThickness: 0.5, wallHeight: 2, floorTile: 2, doorway: 1.8 },
    rule: "Every piece is a node of one file, at the origin. block-* are laid in half-metre courses along a wall, 0.9, 0.7 or 0.5 m long; cap-* lie on top; floor-* are 2 m squares whose top is the ground. `light` is where a flame stands above its piece, `hinge` where chest-lid turns on chest. bow has its `tips` and where the string rests at its middle (`nock`); arrow runs from its nock along the front. crypt-halls.glow is plain colour that the game lets shine.",
    pieces,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor as never)}\n`), kind: HALLS_DESCRIPTOR, mediaType: "application/json" })).asset;
  const packed = await exportKitBundle(root, {
    tarName: HALLS_TAR_NAME, log,
    invocation: {
      parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: [{ key: HALLS_KEY, variant: "default", attachments: [{ name: HALLS_DESCRIPTOR }] }] },
      inputs: { assets: [asset], attachments: [descriptorAsset] },
    },
  });
  log("pack the browser download");
  const downloads = await packDownloads({ bundleDir: packed.bundleDir, outDir: root, name: HALLS_KIT });
  log(`${Object.keys(pieces).length} pieces, ${triangles(document)} triangles`);
  return {
    ...packed, descriptor, downloads, document,
    lineage: {
      release: HALLS_KIT, descriptor: descriptorAsset, blenderVersion: script.blenderVersion,
      recipe: { [`kits/recipes/${RECIPE.script}`]: script.sha256, [`kits/recipes/${RECIPE.nodes}`]: nodes.sha256 },
      sources: Object.fromEntries(Object.entries(images).map(([name, { sha256 }]) => [name, sha256])),
    },
  };
}

if (import.meta.main) await runGameKit({ repository: path.join(import.meta.dirname, ".."), name: "crypt-halls", budget: BUDGET, files: ({ downloads }) => downloadFiles(downloads), build: buildCryptHalls });
