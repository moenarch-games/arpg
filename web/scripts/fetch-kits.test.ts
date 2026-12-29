import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KITS, prepareKits } from "./fetch-kits.ts";
import { MONSTER_BUNDLE } from "../src/monster-bundles.js";

const made: string[] = [];
afterEach(async () => {
  for (const directory of made.splice(0)) await rm(directory, { recursive: true, force: true });
});

const kit = { release: "crypt", index: "https://example.test/crypt/crypt.index.json", keys: ["a"] };
function release(mark = "one") {
  const entry = (key: string) => ({
    key,
    variant: "default",
    files: [`${key}.gltf`, `${key}.bin`],
    textures: ["shared.ktx2"],
  });
  const asked: string[] = [];
  const files: Record<string, string> = {
    "crypt.index.json": JSON.stringify({
      schema: "asset-downloads-v1",
      entries: [entry("a"), entry("b")],
    }),
    "export.ref.json": mark,
    "a.gltf": `a ${mark}`,
    "a.bin": "bin",
    "b.gltf": "b",
    "shared.ktx2": "texture",
  };
  const fetchImpl = (async (url: string) => {
    const name = String(url).split("/").at(-1)!;
    asked.push(name);
    return name in files ? new Response(files[name]) : new Response("", { status: 404 });
  }) as unknown as typeof fetch;
  return { asked, files, fetchImpl };
}

test("setup copies the entries the game draws, once per release", async () => {
  const web = await mkdtemp(join(tmpdir(), "arpg-kits-"));
  made.push(web);
  const target = join(web, "public", "kits", "crypt");
  const first = release();
  expect(await prepareKits({ web, kits: [kit], fetchImpl: first.fetchImpl })).toEqual(["crypt"]);
  expect((await readdir(target)).sort()).toEqual([
    "a.bin",
    "a.gltf",
    "manifest.json",
    "shared.ktx2",
  ]);
  const again = release();
  expect(await prepareKits({ web, kits: [kit], fetchImpl: again.fetchImpl })).toEqual([]);
  expect(again.asked.sort()).toEqual(["crypt.index.json", "export.ref.json"]);
  // A new upload under the same names is taken.
  await prepareKits({ web, kits: [kit], fetchImpl: release("two").fetchImpl });
  expect(await readFile(join(target, "a.gltf"), "utf8")).toBe("a two");
  // A broken one is not.
  const broken = release("three");
  delete broken.files["a.bin"];
  await expect(prepareKits({ web, kits: [kit], fetchImpl: broken.fetchImpl })).rejects.toThrow(
    "404",
  );
  expect(await readFile(join(target, "a.gltf"), "utf8")).toBe("a two");
});

test("the monsters' release is one of the kits", () => {
  const monsters = KITS.find(({ release: name }) => name === MONSTER_BUNDLE.release)!;
  expect(monsters.keys).toHaveLength(Object.keys(MONSTER_BUNDLE.figures).length);
});
