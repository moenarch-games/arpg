// Explicit setup only: copies the released kits the game draws into `public/kits/<release>/`, the entries it
// uses and nothing else. An unchanged release writes nothing; a failed download keeps the last copy.
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HALLS_BUNDLE } from "../src/crypt-kit.ts";
import { MONSTER_BUNDLE } from "../src/monster-bundles.js";

export type Kit = { release: string; index: string; keys: readonly string[] };
type Entry = { key: string; variant: string; files: string[]; textures: string[]; clips?: string };

export const KITS: readonly Kit[] = [
  {
    release: MONSTER_BUNDLE.release,
    index: MONSTER_BUNDLE.index,
    keys: Object.values(MONSTER_BUNDLE.figures).map(({ key }) => key),
  },
  { release: HALLS_BUNDLE.release, index: HALLS_BUNDLE.index, keys: [HALLS_BUNDLE.key] },
];

const safe = (path: string) => /^[\w.-]+$/.test(path) && path !== "." && path !== "..";
const present = (path: string) =>
  stat(path).then(
    (info) => info.isFile() && info.size > 0,
    () => false,
  );

export async function prepareKits({
  web,
  kits = KITS,
  fetchImpl = fetch,
}: {
  web: string;
  kits?: readonly Kit[];
  fetchImpl?: typeof fetch;
}) {
  const changed: string[] = [];
  for (const kit of kits) {
    const request = async (url: string) => {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error(`Downloading ${url} failed: ${response.status}`);
      return response;
    };
    // The release's own mark moves with every upload, also when no name does.
    const mark = await (await request(new URL("export.ref.json", kit.index).href)).text();
    const index = (await (await request(kit.index)).json()) as { schema: string; entries: Entry[] };
    if (index.schema !== "asset-downloads-v1") throw new Error(`${kit.release} has no index`);
    const entries = kit.keys.map((key) => {
      const found = index.entries.filter(
        (entry) => entry.key === key && entry.variant === "default",
      );
      if (found.length !== 1) throw new Error(`${kit.release} has no unique ${key}`);
      return found[0]!;
    });
    const files = [
      ...new Set(
        entries.flatMap((entry) => [
          ...entry.files,
          ...entry.textures,
          ...(entry.clips ? [entry.clips] : []),
        ]),
      ),
    ].sort();
    if (!safe(kit.release) || !files.every(safe)) throw new Error("Unsafe file name in a release");
    const target = resolve(web, "public", "kits", kit.release);
    const manifest = JSON.stringify({ ...index, entries, mark: mark.trim() }) + "\n";
    const current = await readFile(resolve(target, "manifest.json"), "utf8").catch(() => null);
    const complete = await Promise.all(files.map((path) => present(resolve(target, path))));
    if (current === manifest && complete.every(Boolean)) continue;
    const stage = `${target}.preparing`;
    await rm(stage, { recursive: true, force: true });
    await mkdir(stage, { recursive: true });
    try {
      let next = 0;
      await Promise.all(
        Array.from({ length: 6 }, async () => {
          while (next < files.length) {
            const path = files[next++]!;
            const bytes = await (await request(new URL(path, kit.index).href)).arrayBuffer();
            if (!bytes.byteLength) throw new Error(`Empty kit file ${path}`);
            await writeFile(resolve(stage, path), new Uint8Array(bytes));
          }
        }),
      );
      await writeFile(resolve(stage, "manifest.json"), manifest);
      await rm(target, { recursive: true, force: true });
      await rename(stage, target);
      changed.push(kit.release);
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }
  return changed;
}

if (import.meta.main) {
  const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  console.log({ changed: await prepareKits({ web }) });
}
