import { expect, test } from "bun:test";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { HERO_BUNDLE } from "../src/character-bundles.js";
import { clipNames, trimClips } from "./trim-clips.ts";

// Two clips on two joints whose values lie interleaved in one view, as the released files have them.
function library() {
  const rows = [0, 0.1, 0.2, 0.3].map((turn, row) => [
    row / 4,
    turn,
    0,
    0,
    Math.sqrt(1 - turn ** 2),
  ]);
  const floats = new Float32Array(rows.flat());
  const accessor = (type: string, byteOffset: number, count = 4) => ({
    bufferView: 0,
    componentType: 5126,
    count,
    type,
    byteOffset,
    ...(type === "SCALAR" ? { min: [0], max: [0.75] } : {}),
  });
  const clip = (name: string, node: number, count: number) => ({
    name,
    samplers: [{ input: count * 2, output: count * 2 + 1 }],
    channels: [{ sampler: 0, target: { node, path: "rotation" } }],
  });
  const json = JSON.stringify({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "root", children: [1] }, { name: "hand" }],
    animations: [clip("Walk", 0, 0), clip("Wave", 1, 1)],
    accessors: [
      accessor("SCALAR", 0),
      accessor("VEC4", 4),
      accessor("SCALAR", 0),
      accessor("VEC4", 4),
    ],
    bufferViews: [{ buffer: 0, byteLength: floats.byteLength, byteStride: 20 }],
    buffers: [{ byteLength: floats.byteLength }],
  });
  const text = new TextEncoder().encode(json.padEnd((json.length + 3) & ~3));
  const out = new Uint8Array(28 + text.length + floats.byteLength);
  const words = new DataView(out.buffer);
  [0x46546c67, 2, out.length, text.length, 0x4e4f534a].forEach((value, index) =>
    words.setUint32(index * 4, value, true),
  );
  out.set(text, 20);
  words.setUint32(20 + text.length, floats.byteLength, true);
  words.setUint32(24 + text.length, 0x004e4942, true);
  out.set(new Uint8Array(floats.buffer), 28 + text.length);
  return out;
}

test("only the clips a game plays stay, value for value, with every joint", async () => {
  const glb = library();
  const kept = await trimClips(glb, ["Wave", "Unknown"]);
  const after = await new GLTFLoader().parseAsync(kept.slice().buffer, "");
  expect(after.animations.map(({ name }) => name)).toEqual(["Wave"]);
  const [track] = after.animations[0]!.tracks;
  expect(track!.name).toBe("hand.quaternion");
  expect([...track!.times]).toEqual([0, 0.25, 0.5, 0.75]);
  const turns = [0, 0.1, 0.2, 0.3].flatMap((turn) => [turn, 0, 0, Math.sqrt(1 - turn ** 2)]);
  expect([...track!.values]).toEqual([...new Float32Array(turns)]);
  expect(after.scene.getObjectByName("hand")).toBeDefined();
});

test("the hero's animation data names the clips he plays", () => {
  const names = clipNames(HERO_BUNDLE.animation);
  expect(names).toContain("Walk_Loop");
  expect(names).toContain("Sword_Regular_A_Rec");
  expect(names).toContain("Bow_Hold_Loop");
});
