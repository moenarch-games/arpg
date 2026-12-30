// Build the undead of ARPG's crypt (kits/crypt-undead.md): five skinned figures with their
// movements, each put together in Blender from released bodies, garments and arms and baked into one atlas.
//   ASSET_TOOLING_BLENDER=<blender> bun kits/crypt-undead.ts [--textures half]
// The pieces and the movements come from the live releases, which the build fetches and names in its lineage. It writes the
// bundle's tar and, for a browser, one meshopt and KTX2 download per figure with `crypt-undead.index.json`.
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";

import { Logger, NodeIO, type Document, type Node } from "asset-tooling/gltf.ts";
import { prune } from "asset-tooling/gltf.ts";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "asset-tooling/asset-bundle.ts";
import { storeAssetObject } from "asset-tooling/asset-store.ts";
import { kitGltfIO, makeBlenderReadable } from "asset-tooling/blender-readable-gltf.ts";
import { downloadFiles, pLimit, readKitRecipe, runGameKit } from "asset-tooling/game-kit.ts";
import { blenderScriptSpec } from "asset-tooling/blender-script-spec.ts";
import { canonicalJson } from "asset-tooling/canonical.ts";
import { UNDEAD_FIGURES, undeadClips, type UndeadFigure } from "./crypt-undead-clips.ts";
import { sha256Bytes } from "asset-tooling/hash.ts";
import { openAnimationKit } from "asset-tooling/humanoid-animation-fit.ts";
import { buildKitPart, documentBounds, exportKitBundle, triangles } from "asset-tooling/kit-bundle.ts";
import { releasedKit } from "asset-tooling/released-kit.ts";
import type { TidefallClip } from "asset-tooling/tidefall-clips.ts";
import { withLightingAttributes } from "asset-tooling/scripts/baked-rock-kit.ts";
import { packDownloads } from "asset-tooling/scripts/pack-downloads.ts";

/** What the kit may cost: materials, megabytes of textures on the graphics card and of download, and what one entry may. */
export const BUDGET = { materials: 6, textureMemoryMB: 38, downloadMB: 14 };
const RECIPES = path.join(import.meta.dirname, "recipes");

/** The name of the kit, in the keys and the folder. */
export const UNDEAD_KIT = "crypt-undead";
export const UNDEAD_TAR_NAME = "crypt-undead.kit.tar";
export const UNDEAD_DESCRIPTOR = "crypt-undead-descriptor";
export const UNDEAD_TRIANGLES = 12_000;
export const undeadKey = (figure: string) => `${UNDEAD_KIT}.${figure}`;
const RECIPE = "crypt_undead.py";

/** The releases the figures are made of, and each one's tar. */
const SOURCES = {
  "humanoid-body-male": "humanoid.body.male.tar", "greyhaven-monsters": "greyhaven.monsters.tar", "humanoid-clothing": "humanoid-clothing.kit.tar",
  "humanoid-equipment": "humanoid.equipment.tar", "humanoid-animations": "humanoid-animations.kit.tar",
} as const;
type Source = keyof typeof SOURCES;

/** The recipe's `needs(figure)`, read from the recipe's own table by running nothing: the build and the recipe must agree. */
export type Need = readonly [release: Source, key: string];
const wear = (...names: string[]) => names.map((name) => [`wear_${name.replaceAll(".", "_")}`, ["humanoid-clothing", `humanoid-clothing.${name}`]] as const);
const hold = (...names: string[]) => names.map((name) => [`hold_${name.replaceAll(".", "_")}`, ["humanoid-equipment", `equipment.${name}`]] as const);
const texture = (...names: string[]) => names.map((name) => [`texture_${name}`, ["humanoid-clothing", `humanoid-clothing.textures.${name}`]] as const);
const man = [["man", ["humanoid-body-male", "humanoid.body.male"]]] as const, bones = [...man, ["greyhaven", ["greyhaven-monsters", "greyhaven.monster.skeleton"]]] as const;
export const UNDEAD_PIECES: Readonly<Record<UndeadFigure, readonly (readonly [string, Need])[]>> = {
  skirmisher: [...bones, ...wear("wraps.forearm"), ...hold("sword.falchion"), ...texture("cloth")],
  archer: [...bones, ...wear("hood", "mantle.tattered", "belt.rope"), ...hold("bow.long", "quiver.back", "arrow"), ...texture("cloth", "leather", "metal")],
  defender: [...bones, ...wear("plate.helm", "plate.cuirass", "plate.pauldrons", "plate.vambraces", "plate.gauntlets", "plate.legs", "plate.sabatons", "tabard"), ...hold("mace.flanged", "shield.tower"), ...texture("cloth", "leather", "metal")],
  bruiser: [...man, ...wear("cowl", "peasant.trousers", "ranger.boots", "leather.apron", "ranger.bracers", "plate.pauldrons"), ...hold("axe.great.double"), ...texture("cloth", "leather", "metal")],
  brute: [...man, ...wear("peasant.trousers", "belt.rope"), ...texture("cloth")],
};

type Manifest = { assets: { key: string; variant: string; path: string; attachments?: { name: string; path: string }[] }[] };

/** Released entries as the self-contained GLBs Blender reads, each made once. */
function pieces(kits: Record<Source, { directory: string }>) {
  const made = new Map<string, Promise<Uint8Array>>(), manifests = new Map<Source, Promise<Manifest>>();
  const manifest = (release: Source) => {
    if (!manifests.has(release)) manifests.set(release, readFile(path.join(kits[release].directory, "manifest.json"), "utf8").then((text) => JSON.parse(text) as Manifest));
    return manifests.get(release)!;
  };
  return {
    manifest,
    piece([release, key]: Need) {
      if (!made.has(key)) made.set(key, (async () => {
        const entries = (await manifest(release)).assets.filter((entry) => entry.key === key), entry = entries.find(({ variant }) => variant === "male") ?? entries.find(({ variant }) => variant === "default");
        if (!entry) throw new Error(`${release} has no ${key}`);
        const io = await kitGltfIO(), document = (await io.read(path.join(kits[release].directory, entry.path))).setLogger(new Logger(Logger.Verbosity.WARN));
        for (const animation of document.getRoot().listAnimations()) animation.dispose();
        await makeBlenderReadable(document, { morphTargets: "drop-neutral" });
        return io.writeBinary(document);
      })());
      return made.get(key)!;
    },
  };
}

/** Leaves the joints no vertex follows out of the skin and the clips: a figure in gauntlets has no use for thirty fingers. */
export function trimSkin(document: Document) {
  const root = document.getRoot(), skins = root.listSkins(), used = new Set<string>();
  const each = (visit: (joints: number[], weights: number[], index: number, set: (joints: number[]) => void) => void) => {
    for (const primitive of root.listMeshes().flatMap((mesh) => mesh.listPrimitives())) {
      const joints = primitive.getAttribute("JOINTS_0")!, weights = primitive.getAttribute("WEIGHTS_0")!;
      for (let i = 0; i < joints.getCount(); i += 1) visit(joints.getElement(i, []), weights.getElement(i, []), i, (next) => joints.setElement(i, next));
    }
  };
  const names = skins[0]!.listJoints().map((joint) => joint.getName());
  for (const skin of skins) if (skin.listJoints().some((joint, index) => joint.getName() !== names[index])) throw new Error("the figure's skins name different joints");
  each((joints, weights) => joints.forEach((joint, slot) => { if (weights[slot]! > 0) used.add(names[joint]!); }));
  const place = new Map([...names.entries()].filter(([, name]) => used.has(name)).map(([index], next) => [index, next]));
  each((joints, weights, _, set) => set(joints.map((joint, slot) => weights[slot]! > 0 ? place.get(joint)! : 0)));
  for (const skin of skins) {
    const inverse = skin.getInverseBindMatrices()!, kept = [...place.keys()], matrices = new Float32Array(kept.length * 16);
    kept.forEach((index, next) => matrices.set(inverse.getElement(index, []), next * 16));
    skin.listJoints().forEach((joint, index) => { if (!place.has(index)) skin.removeJoint(joint); });
    skin.setInverseBindMatrices(document.createAccessor().setType("MAT4").setArray(matrices).setBuffer(root.listBuffers()[0]!));
  }
  // What moves nothing need not move.
  const moves = (node: Node): boolean => used.has(node.getName()) || node.listChildren().some(moves);
  for (const animation of root.listAnimations()) for (const channel of animation.listChannels()) {
    if (moves(channel.getTargetNode()!)) continue;
    channel.getSampler()?.dispose();
    channel.dispose();
  }
}

export async function buildCryptUndead({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  log("fetch the releases the figures are made of");
  const kits = Object.fromEntries(await Promise.all(Object.entries(SOURCES).map(async ([release, tar]) => [release, await releasedKit(release, tar)] as const))) as Record<Source, { directory: string; sha256: string }>;
  const source = pieces(kits), script = await readKitRecipe(RECIPES, RECIPE);
  const body = (await source.manifest("humanoid-body-male")).assets.find(({ key, variant }) => key === "humanoid.body.male" && variant === "default")!;
  const sockets = new Uint8Array(await readFile(path.join(kits["humanoid-body-male"].directory, body.attachments!.find(({ name }) => name === "humanoid-sockets")!.path)));

  const limit = pLimit(2), animations = await openAnimationKit(kits["humanoid-animations"].directory), io = new NodeIO();
  const figures = await Promise.all(UNDEAD_FIGURES.map((figure) => limit(async () => {
    log(`put ${figure} together and bake it`);
    const files: Record<string, Uint8Array> = { [RECIPE]: script.bytes, "sockets.json": sockets }, inputs: Record<string, { path: string; sha256: string }> = { sockets: { path: "sockets.json", sha256: sha256Bytes(sockets) } };
    for (const [name, need] of UNDEAD_PIECES[figure]) {
      const bytes = await source.piece(need);
      files[`${name}.glb`] = bytes;
      inputs[name] = { path: `${name}.glb`, sha256: sha256Bytes(bytes) };
    }
    const part = await buildKitPart(root, {
      workspace: path.join(root, "pieces", figure), files, use: "source", allowedValidatorWarnings: ["NODE_SKINNED_MESH_NON_ROOT", "MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"],
      spec: blenderScriptSpec({
        assetId: undeadKey(figure), inputs: { script: { path: RECIPE, sha256: script.sha256 }, ...inputs }, blenderVersion: script.blenderVersion,
        arguments: { schemaVersion: 1, figure }, output: `${figure}.glb`, reproducibility: "approximate",
      }),
    });
    const document: Document = part.document.setLogger(new Logger(Logger.Verbosity.WARN));
    if (triangles(document) > UNDEAD_TRIANGLES) throw new Error(`${figure} has ${triangles(document)} triangles, more than ${UNDEAD_TRIANGLES}`);
    await withLightingAttributes(document);
    const clips: TidefallClip[] = await undeadClips(animations, document, figure);
    trimSkin(document);
    await document.transform(prune({ keepLeaves: true, keepAttributes: true }));
    const { asset } = await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" });
    return { figure, asset, document, clips, observations: part.observations };
  })));

  const descriptor = {
    schema: `${UNDEAD_DESCRIPTOR}-v1`, units: "metre", up: "+Y", facing: "+Z", handedness: "right", origin: "ground-between-the-feet",
    figures: Object.fromEntries(figures.map(({ figure, document, clips, observations }) => [figure, { key: undeadKey(figure), height: observations.height, triangles: triangles(document), bounds: documentBounds(document), joints: observations.joints, clips }])),
    rule: "Clips stay in place: play a gait at speed / metresPerSecond. `at` is the second a blow lands or an arrow leaves. The skirmisher, the archer and the defender are bones: when they fall the game lets every joint's part go by itself, `weapon`, `shield`, `bow` and `quiver` among them, so they have no death clip. The node `drawn-arrow` is the arrow on the string: show it while the bow is drawn.",
    sources: { skeleton: "greyhaven-monsters (original)", man: "humanoid-body-male (Quaternius Universal Base Characters, CC0)", garments: "humanoid-clothing", arms: "humanoid-equipment", movements: "humanoid-animations" },
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor as never)}\n`), kind: UNDEAD_DESCRIPTOR, mediaType: "application/json" })).asset;
  const packed = await exportKitBundle(root, {
    tarName: UNDEAD_TAR_NAME, log,
    invocation: {
      parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: figures.map(({ figure }, index) => ({ key: undeadKey(figure), variant: "default", ...(index === 0 ? { attachments: [{ name: UNDEAD_DESCRIPTOR }] } : {}) })) },
      inputs: { assets: figures.map(({ asset }) => asset), attachments: [descriptorAsset] },
    },
  });
  log("pack one browser download per figure");
  const downloads = await packDownloads({ bundleDir: packed.bundleDir, outDir: root, name: UNDEAD_KIT });
  return {
    ...packed, descriptor, downloads, documents: Object.fromEntries(figures.map(({ figure, document }) => [figure, document])) as Record<UndeadFigure, Document>,
    lineage: {
      release: UNDEAD_KIT, recipe: { script: `kits/recipes/${RECIPE}`, sha256: script.sha256, blenderVersion: script.blenderVersion }, descriptor: descriptorAsset,
      releases: Object.fromEntries(Object.entries(kits).map(([release, { sha256 }]) => [release, sha256])),
    },
  };
}

if (import.meta.main) await runGameKit({ repository: path.join(import.meta.dirname, ".."), name: "crypt-undead", budget: BUDGET, files: ({ downloads }) => downloadFiles(downloads), build: buildCryptUndead });
