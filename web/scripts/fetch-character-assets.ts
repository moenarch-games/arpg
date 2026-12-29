// Explicit setup only. Runtime and Vite builds use the acquired per-entry files.
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CHARACTER_BUNDLES } from "../src/character-bundles.js";
import {
  type GarmentDescriptor,
  type Gltf,
  type Outfit,
  dressCharacter,
} from "./dress-character.ts";
import { readTar } from "./fetch-combat-effects.ts";
import { clipNames, trimClips } from "./trim-clips.ts";

type Bundle = {
  release: string;
  index: string;
  ref: string;
  key: string;
  variant: string;
  /** `index` and `ref` name the release the items come from, when not the character's own. */
  equipment: { index?: string; ref?: string; items: Record<string, { key: string }> };
  /** The clips the game plays; a character made at setup keeps no others. */
  animation?: unknown;
  /** The garment library release and what the character wears from it. */
  clothing?: { tar: string; descriptor: string; ref: string; outfit: Outfit };
};
type DownloadEntry = {
  key: string;
  variant: string;
  files: string[];
  textures: string[];
  clips?: string;
  bytes?: number;
};
type DownloadIndex = { schema: string; entries: DownloadEntry[] };
const safeFile = (path: string) => /^[\w.-]+$/.test(path) && path !== "." && path !== "..";
const absent = (error: NodeJS.ErrnoException) => {
  if (error.code === "ENOENT") return null;
  throw error;
};

const allPresent = async (directory: string, files: readonly string[]) =>
  (
    await Promise.all(
      files.map(async (path) => {
        const info = await stat(resolve(directory, path)).catch(absent);
        return info?.isFile() === true && info.size > 0;
      }),
    )
  ).every(Boolean);

export async function prepareCharacterAssets({
  web,
  bundles = CHARACTER_BUNDLES,
  fetchImpl = fetch,
}: {
  web: string;
  bundles?: readonly Bundle[];
  fetchImpl?: typeof fetch;
}) {
  const changes: string[] = [];
  const request = async (url: string) => {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`Downloading ${url} failed: ${response.status}`);
    return response;
  };
  for (const bundle of bundles) {
    if (!safeFile(bundle.release)) throw new Error("Invalid character release directory");
    const target = resolve(web, "public", "characters", bundle.release);
    // The items come from their own release when the bundle names one (asset-tooling #517).
    const equipmentSource =
      bundle.equipment.index && bundle.equipment.ref ? bundle.equipment : null;
    const { clothing } = bundle;
    const [indexText, refText, equipmentIndexText, equipmentRefText, clothingRef] =
      await Promise.all([
        request(bundle.index).then((r) => r.text()),
        request(bundle.ref).then((r) => r.text()),
        equipmentSource ? request(equipmentSource.index!).then((r) => r.text()) : null,
        equipmentSource ? request(equipmentSource.ref!).then((r) => r.text()) : null,
        clothing ? request(clothing.ref).then((r) => r.text()) : null,
      ]);
    const parse = (indexJson: string, refJson: string) => {
      const index = JSON.parse(indexJson) as DownloadIndex;
      const ref = JSON.parse(refJson) as { sha256: string };
      if (
        index.schema !== "asset-downloads-v1" ||
        !Array.isArray(index.entries) ||
        typeof ref.sha256 !== "string"
      )
        throw new Error("Invalid rolling release metadata");
      return index;
    };
    const index = parse(indexText, refText);
    const equipmentIndex =
      equipmentIndexText !== null && equipmentRefText !== null
        ? parse(equipmentIndexText, equipmentRefText)
        : index;
    const pick = (from: DownloadIndex, key: string, variant: string) => {
      const matches = from.entries.filter(
        (entry) => entry.key === key && entry.variant === variant,
      );
      if (matches.length !== 1) throw new Error(`Release has no unique ${key}/${variant}`);
      return matches[0]!;
    };
    const items = Object.values(bundle.equipment.items).map((item) =>
      pick(equipmentIndex, item.key, "default"),
    );
    const entries = [pick(index, bundle.key, bundle.variant), ...items];
    // Each file downloads from beside the index that lists it.
    const sources = new Map<string, string>();
    for (const [entry, base] of [
      [entries[0]!, bundle.index] as const,
      ...items.map((entry) => [entry, equipmentSource?.index ?? bundle.index] as const),
    ]) {
      for (const path of [...entry.files, ...entry.textures, ...(entry.clips ? [entry.clips] : [])])
        sources.set(path, base);
    }
    const files = [
      ...new Set(
        entries.flatMap((entry) => [
          ...entry.files,
          ...entry.textures,
          ...(entry.clips ? [entry.clips] : []),
        ]),
      ),
    ].sort();
    if (!files.every(safeFile)) throw new Error("Release contains an unsafe filename");
    const manifestText = JSON.stringify({ ...index, entries }) + "\n";
    // A dressed character's manifest names files made here, so the released one is kept in
    // `dressed.json` with what the character was dressed from.
    const plays = clipNames(bundle.animation);
    const dressedFrom =
      clothing &&
      JSON.stringify({ released: manifestText, clothingRef, outfit: clothing.outfit, plays });
    const dressed = JSON.parse(
      (await readFile(resolve(target, "dressed.json"), "utf8").catch(absent)) ?? "null",
    ) as { from: string; files: string[] } | null;
    const current =
      dressed && dressedFrom
        ? dressed.from === dressedFrom && (await allPresent(target, dressed.files))
          ? manifestText
          : null
        : dressedFrom || dressed
          ? null
          : await readFile(resolve(target, "manifest.json"), "utf8").catch(absent);
    const currentRef = await readFile(resolve(target, "export.ref.json"), "utf8").catch(absent);
    const currentEquipmentRef = await readFile(
      resolve(target, "equipment.export.ref.json"),
      "utf8",
    ).catch(absent);
    const same =
      current === manifestText &&
      currentRef === refText &&
      currentEquipmentRef === equipmentRefText;
    const missing = same
      ? (
          await Promise.all(
            files.map(async (path) => {
              const info = await stat(resolve(target, path)).catch(absent);
              return info?.isFile() && info.size > 0 ? null : path;
            }),
          )
        ).filter((path): path is string => path !== null)
      : files;
    if (same && missing.length === 0) continue;
    const stage = `${target}.preparing`;
    await rm(stage, { recursive: true, force: true });
    await mkdir(stage, { recursive: true });
    try {
      let next = 0;
      const outcomes = await Promise.allSettled(
        Array.from({ length: Math.min(6, missing.length) }, async () => {
          while (next < missing.length) {
            const path = missing[next++]!;
            const bytes = new Uint8Array(
              await (
                await request(new URL(path, sources.get(path) ?? bundle.index).href)
              ).arrayBuffer(),
            );
            if (!bytes.byteLength) throw new Error(`Empty character file ${path}`);
            await writeFile(resolve(stage, path), bytes);
          }
        }),
      );
      const failed = outcomes.find((outcome) => outcome.status === "rejected");
      if (failed?.status === "rejected") throw failed.reason;
      if (same) {
        for (const path of missing) await rename(resolve(stage, path), resolve(target, path));
      } else {
        if (clothing) {
          const [body, ...rest] = entries;
          const made = await dress(stage, body!, bundle.key, clothing, request);
          if (plays.length && body!.clips) {
            const path = resolve(stage, body!.clips);
            const all = new Uint8Array(await readFile(path));
            const kept = await trimClips(all, plays);
            await writeFile(path, kept);
            if (made.entry.bytes !== undefined) made.entry.bytes += kept.length - all.length;
            made.files.push(body!.clips);
          }
          await writeFile(
            resolve(stage, "manifest.json"),
            JSON.stringify({ ...index, entries: [made.entry, ...rest] }) + "\n",
          );
          await writeFile(
            resolve(stage, "dressed.json"),
            JSON.stringify({ from: dressedFrom, files: made.files }) + "\n",
          );
        } else await writeFile(resolve(stage, "manifest.json"), manifestText);
        await writeFile(resolve(stage, "export.ref.json"), refText);
        if (equipmentRefText !== null)
          await writeFile(resolve(stage, "equipment.export.ref.json"), equipmentRefText);
        const previous = `${target}.previous`;
        await rm(previous, { recursive: true, force: true });
        const present = await stat(target).catch(absent);
        if (present) await rename(target, previous);
        try {
          await rename(stage, target);
        } catch (error) {
          if (present) await rename(previous, target);
          throw error;
        }
        await rm(previous, { recursive: true, force: true });
      }
      changes.push(bundle.release);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }
  // Matching locally installed Three.js decoder files; no CDN or build-time fetch.
  const basis = resolve(web, "node_modules", "three", "examples", "jsm", "libs", "basis");
  const output = resolve(web, "public", "decoders", "basis");
  for (const file of ["basis_transcoder.js", "basis_transcoder.wasm"]) {
    const bytes = await readFile(resolve(basis, file));
    const current = await readFile(resolve(output, file)).catch(absent);
    if (current?.equals(bytes)) continue;
    await mkdir(output, { recursive: true });
    await writeFile(resolve(output, `${file}.tmp`), bytes);
    await rename(resolve(output, `${file}.tmp`), resolve(output, file));
    changes.push(file);
  }
  return changes;
}
// Replaces the staged body's glTF by the dressed one and adds the garments' files beside it.
async function dress(
  stage: string,
  body: DownloadEntry,
  figure: string,
  clothing: NonNullable<Bundle["clothing"]>,
  request: (url: string) => Promise<Response>,
) {
  const [descriptor, tar] = await Promise.all([
    request(clothing.descriptor).then((r) => r.json() as Promise<GarmentDescriptor>),
    request(clothing.tar).then((r) => r.arrayBuffer()),
  ]);
  const scene = body.files.find((path) => path.endsWith(".gltf"));
  if (!scene) throw new Error(`${figure} has no glTF`);
  const bufferName = scene.replace(/\.gltf$/, ".garments.bin");
  const plain = await readFile(resolve(stage, scene), "utf8");
  const made = dressCharacter({
    body: JSON.parse(plain) as Gltf,
    figure,
    outfit: clothing.outfit,
    library: { descriptor, files: readTar(new Uint8Array(tar)) },
    bufferName,
  });
  const written = new Map<string, string | Uint8Array>([
    [scene, JSON.stringify(made.document)],
    [bufferName, made.buffer],
    ...made.textures,
  ]);
  if (![...written.keys()].every(safeFile)) throw new Error("Unsafe garment filename");
  let bytes = (body.bytes ?? 0) - Buffer.byteLength(plain);
  for (const [path, data] of written) {
    await writeFile(resolve(stage, path), data);
    bytes += Buffer.byteLength(data);
  }
  return {
    entry: {
      ...body,
      files: [...body.files, bufferName],
      textures: [...body.textures, ...made.textures.keys()],
      ...(body.bytes === undefined ? {} : { bytes }),
    },
    files: [...written.keys()],
  };
}
if (import.meta.main) {
  const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  console.log({ changed: await prepareCharacterAssets({ web }) });
}
