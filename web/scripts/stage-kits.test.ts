import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { KITS, stageKits } from "./stage-kits.ts";

const made: string[] = [];
afterEach(async () => {
  for (const directory of made.splice(0)) await rm(directory, { recursive: true, force: true });
});
const temporary = async () => {
  const directory = await mkdtemp(join(tmpdir(), "arpg-kits-"));
  made.push(directory);
  return directory;
};

test("setup copies the entries the game draws, and a broken kit keeps the last copy", async () => {
  const web = await temporary();
  const from = await temporary();
  const kit = { name: "crypt", keys: ["a"] };
  const target = join(web, "public", "kits", "crypt");
  const entry = (key: string) => ({
    key,
    variant: "default",
    files: [`${key}.gltf`],
    textures: ["shared.ktx2"],
  });
  await mkdir(join(from, "crypt"));
  const write = (name: string, text: string) => writeFile(join(from, "crypt", name), text);
  await write("crypt.index.json", JSON.stringify({ entries: [entry("a"), entry("b")] }));
  for (const name of ["a.gltf", "b.gltf", "shared.ktx2"]) await write(name, name);
  await stageKits({ web, kits: [kit], from });
  expect((await readdir(target)).sort()).toEqual(["a.gltf", "manifest.json", "shared.ktx2"]);
  await write("a.gltf", "changed");
  await stageKits({ web, kits: [kit], from });
  expect(await readFile(join(target, "a.gltf"), "utf8")).toBe("changed");
  await rm(join(from, "crypt", "shared.ktx2"));
  await expect(stageKits({ web, kits: [kit], from })).rejects.toThrow();
  expect(await readFile(join(target, "a.gltf"), "utf8")).toBe("changed");
});

test("the repository has every monster and the halls", async () => {
  const web = await temporary();
  await stageKits({ web, from: resolve(import.meta.dirname, "../../assets/kits") });
  for (const { name, keys } of KITS) {
    const staged = await readdir(join(web, "public", "kits", name));
    for (const key of keys) expect(staged).toContain(`${key}.default.gltf`);
  }
});
