// The released body comes with every clip of the figure releases, several hundred; the game plays a few
// dozen. Setup keeps those, so a player does not download the rest. What stays is copied value for value.
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

type Json = Record<string, any>;
const WIDTH: Record<string, number> = { SCALAR: 1, VEC3: 3, VEC4: 4 };
const BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

/** Every clip a character's animation data names, wherever it stands in it. */
export function clipNames(animation: unknown): string[] {
  const names = new Set<string>();
  const visit = (value: unknown) => {
    if (typeof value === "string") names.add(value);
    else if (value && typeof value === "object") Object.values(value).forEach(visit);
  };
  visit(animation);
  return [...names].sort();
}

/** `glb` with only the clips `keep` names, uncompressed; all its joints stay. */
export async function trimClips(glb: Uint8Array, keep: readonly string[]): Promise<Uint8Array> {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error("The clips are not a GLB");
  const length = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length))) as Json;
  const binary = glb.subarray(28 + length);
  await MeshoptDecoder.ready;
  const views = (json.bufferViews as Json[]).map((source) => {
    const packed = source.extensions?.EXT_meshopt_compression;
    const { byteOffset = 0, byteLength } = packed ?? source;
    const bytes = binary.subarray(byteOffset, byteOffset + byteLength);
    if (!packed) return { bytes, stride: source.byteStride as number | undefined };
    const plain = new Uint8Array(packed.count * packed.byteStride);
    MeshoptDecoder.decodeGltfBuffer(
      plain,
      packed.count,
      packed.byteStride,
      bytes,
      packed.mode,
      packed.filter ?? "NONE",
    );
    return { bytes: plain, stride: packed.byteStride as number };
  });

  const wanted = new Set(keep);
  const animations = (json.animations as Json[]).filter(({ name }) => wanted.has(name));
  const accessors: Json[] = [];
  const parts: Uint8Array[] = [];
  const moved = new Map<number, number>();
  let size = 0;
  const move = (index: number) => {
    const known = moved.get(index);
    if (known !== undefined) return known;
    const { bufferView, byteOffset = 0, ...accessor } = json.accessors[index] as Json;
    const element = WIDTH[accessor.type]! * BYTES[accessor.componentType]!;
    const { bytes, stride = element } = views[bufferView]!;
    const own = new Uint8Array((accessor.count * element + 3) & ~3);
    for (let at = 0; at < accessor.count; at += 1)
      own.set(
        bytes.subarray(byteOffset + at * stride, byteOffset + at * stride + element),
        at * element,
      );
    accessors.push({ ...accessor, bufferView: 0, byteOffset: size });
    parts.push(own);
    size += own.byteLength;
    moved.set(index, accessors.length - 1);
    return accessors.length - 1;
  };
  for (const { samplers } of animations)
    for (const sampler of samplers) {
      sampler.input = move(sampler.input);
      sampler.output = move(sampler.output);
    }
  const { extensionsUsed: _used, extensionsRequired: _required, ...rest } = json;
  const text = new TextEncoder().encode(
    JSON.stringify({
      ...rest,
      animations,
      accessors,
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: size }],
      buffers: [{ byteLength: size }],
    }),
  );
  const padded = (text.byteLength + 3) & ~3;
  const out = new Uint8Array(28 + padded + size);
  const header = new DataView(out.buffer);
  for (const [at, value] of [
    [0, 0x46546c67],
    [4, 2],
    [8, out.byteLength],
    [12, padded],
    [16, 0x4e4f534a],
    [20 + padded, size],
    [24 + padded, 0x004e4942],
  ] as const)
    header.setUint32(at, value, true);
  out.fill(0x20, 20, 20 + padded);
  out.set(text, 20);
  let at = 28 + padded;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}
