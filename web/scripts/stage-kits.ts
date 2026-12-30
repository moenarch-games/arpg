// Explicit setup only: copies the kits the game draws from `assets/kits` of this repository into `public/kits/<kit>/`,
// with their index as `manifest.json`. `kits/README.md` says how the kits are made.
import { cp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HALLS_BUNDLE } from "../src/crypt-kit.ts";
import { MONSTER_BUNDLE } from "../src/monster-bundles.js";

export type Kit = { name: string; keys: readonly string[] };
type Entry = { key: string; variant: string; files: string[]; textures: string[]; clips?: string };

export const KITS: readonly Kit[] = [
  { name: MONSTER_BUNDLE.kit, keys: Object.values(MONSTER_BUNDLE.figures).map(({ key }) => key) },
  { name: HALLS_BUNDLE.kit, keys: [HALLS_BUNDLE.key] },
];

export async function stageKits({
  web,
  kits = KITS,
  from = resolve(web, "../assets/kits"),
}: {
  web: string;
  kits?: readonly Kit[];
  from?: string;
}) {
  for (const { name, keys } of kits) {
    const source = resolve(from, name);
    const index = JSON.parse(await readFile(resolve(source, `${name}.index.json`), "utf8")) as {
      schema: string;
      entries: Entry[];
    };
    const entries = keys.map((key) => {
      const entry = index.entries.find((each) => each.key === key && each.variant === "default");
      if (!entry) throw new Error(`${name} has no ${key}`);
      return entry;
    });
    const files = new Set(
      entries.flatMap(({ files, textures, clips }) => [
        ...files,
        ...textures,
        ...(clips ? [clips] : []),
      ]),
    );
    const target = resolve(web, "public/kits", name);
    const stage = `${target}.preparing`;
    await rm(stage, { recursive: true, force: true });
    await mkdir(stage, { recursive: true });
    await Promise.all([...files].map((file) => cp(resolve(source, file), resolve(stage, file))));
    await writeFile(resolve(stage, "manifest.json"), `${JSON.stringify({ ...index, entries })}\n`);
    await rm(target, { recursive: true, force: true });
    await rename(stage, target);
  }
}

if (import.meta.main)
  await stageKits({ web: resolve(dirname(fileURLToPath(import.meta.url)), "..") });
