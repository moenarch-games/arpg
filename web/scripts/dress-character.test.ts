import { expect, test } from "bun:test";
import { type GarmentDescriptor, type Gltf, dressCharacter } from "./dress-character.ts";

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const joint = (name: string) => ({ name });

// The body lists its joints in another order than the garment, as nothing promises one.
const body = (): Gltf => ({
  scene: 0,
  scenes: [{ nodes: [0, 2, 3] }],
  nodes: [
    { name: "pelvis", children: [1] },
    joint("spine"),
    { name: "body.torso", mesh: 0, skin: 0 },
    { name: "body.hands", mesh: 0, skin: 0 },
  ],
  meshes: [{ name: "skin", primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
  skins: [{ joints: [0, 1], inverseBindMatrices: 1 }],
  materials: [{ name: "skin" }],
  accessors: [{ bufferView: 0 }, { bufferView: 0 }],
  bufferViews: [{ buffer: 0, byteLength: 4 }],
  buffers: [{ uri: "body.bin", byteLength: 4 }],
});
const tunic: Gltf = {
  scenes: [{ nodes: [2] }],
  nodes: [joint("spine"), joint("pelvis"), { name: "Tunic", mesh: 0, skin: 0 }],
  meshes: [
    {
      name: "Tunic",
      primitives: [
        { attributes: { POSITION: 0 }, indices: 1, material: 0, targets: [{ POSITION: 3 }] },
      ],
    },
  ],
  skins: [{ joints: [0, 1], inverseBindMatrices: 2 }],
  materials: [{ name: "cloth" }],
  accessors: [{ bufferView: 0 }, { bufferView: 1 }, { bufferView: 2 }, { bufferView: 3 }],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: 4, byteStride: 4 },
    { buffer: 0, byteOffset: 4, byteLength: 2 },
    { buffer: 0, byteOffset: 8, byteLength: 4 },
    { buffer: 0, byteOffset: 12, byteLength: 4 },
  ],
  buffers: [{ uri: "../../resources/tunic.bin", byteLength: 16 }],
};
const cloth = {
  materials: [
    { name: "linen", pbrMetallicRoughness: { baseColorTexture: { index: 1 } } },
    {
      name: "wool",
      normalTexture: { index: 1 },
      pbrMetallicRoughness: { baseColorTexture: { index: 0 }, roughnessFactor: 0.9 },
    },
  ],
  textures: [0, 1].map((source) => ({
    sampler: 0,
    extensions: { KHR_texture_basisu: { source } },
  })),
  samplers: [{ wrapS: 10497 }],
  images: [{ uri: "../../resources/base.ktx2" }, { uri: "../../resources/normal.ktx2" }],
};
const descriptor: GarmentDescriptor = {
  schema: "humanoid-garment-library-v1",
  palette: [{ id: "forest", rgb: [0.1, 0.2, 0.3] }],
  textures: [{ id: "wool", family: "cloth", metresPerTile: 0.5 }],
  zones: [{ id: "cloth", family: "cloth" }],
  families: [{ id: "cloth", entry: "textures.cloth", variant: "default" }],
  meshes: [
    {
      id: "tunic",
      entry: "clothes.tunic",
      slot: "chest",
      variants: [
        { variant: "female", figure: "woman", hides: [] },
        { variant: "male", figure: "man", hides: ["body.torso"] },
      ],
    },
  ],
};
const files = new Map([
  ["scenes/clothes.tunic/male.gltf", encode(tunic)],
  ["scenes/textures.cloth/default.gltf", encode(cloth)],
  ["resources/tunic.bin", Uint8Array.from({ length: 16 }, (_, index) => index)],
  ["resources/base.ktx2", Uint8Array.of(1)],
  ["resources/normal.ktx2", Uint8Array.of(2)],
]);
const dress = (
  outfit = { meshes: ["tunic"], zones: { cloth: { texture: "wool", colour: "forest" } } },
) =>
  dressCharacter({
    body: body(),
    figure: "man",
    outfit,
    library: { descriptor, files },
    bufferName: "garments.bin",
  });

test("a garment follows the body's joints by name and hides what it covers", () => {
  const { document, buffer } = dress();
  const worn = document.nodes.find((node) => node.name === "garment.tunic.Tunic")!;
  const names = document.skins[worn.skin!]!.joints.map((index) => document.nodes[index]!.name);
  expect(names).toEqual(["spine", "pelvis"]);
  const drawn = document.scenes[0]!.nodes.map((index) => document.nodes[index]!)
    .filter((node) => node.mesh !== undefined)
    .map((node) => node.name);
  expect(drawn).toEqual(["body.hands", "garment.tunic.Tunic"]);

  // Only drawn geometry is copied: positions, indices and bind matrices, no morph targets.
  const primitive = document.meshes[worn.mesh!]!.primitives[0]!;
  expect(primitive.targets).toBeUndefined();
  const bytes = (accessor: number) => {
    const view = document.bufferViews[document.accessors[accessor]!.bufferView!]!;
    expect(document.buffers[view.buffer]!.uri).toBe("garments.bin");
    return [...buffer.subarray(view.byteOffset, view.byteOffset! + view.byteLength)];
  };
  expect(bytes(primitive.attributes.POSITION!)).toEqual([0, 1, 2, 3]);
  expect(bytes(primitive.indices!)).toEqual([4, 5]);
  expect(bytes(document.skins[worn.skin!]!.inverseBindMatrices!)).toEqual([8, 9, 10, 11]);
  expect(buffer).toHaveLength(12);
});

test("a zone wears its texture at the library's scale in the palette colour", () => {
  const { document, textures } = dress();
  const material = document.materials.find((item) => item.name === "garment.cloth")!;
  const pbr = material.pbrMetallicRoughness!;
  expect(pbr.baseColorFactor).toEqual([0.1, 0.2, 0.3, 1]);
  expect(pbr.roughnessFactor).toBe(0.9);
  expect(pbr.baseColorTexture!.extensions).toEqual({ KHR_texture_transform: { scale: [2, 2] } });
  const image = (index: number) => {
    const basis = document.textures![index]!.extensions!.KHR_texture_basisu as { source: number };
    return document.images![basis.source]!.uri;
  };
  expect(image(pbr.baseColorTexture!.index)).toBe("base.ktx2");
  expect(image(material.normalTexture!.index)).toBe("normal.ktx2");
  expect([...textures.keys()].sort()).toEqual(["base.ktx2", "normal.ktx2"]);
});

test("an outfit the library or the body cannot dress is refused", () => {
  const cloth = { texture: "wool", colour: "forest" };
  expect(() => dress({ meshes: ["cape"], zones: { cloth } })).toThrow("mesh cape");
  expect(() => dress({ meshes: ["tunic", "tunic"], zones: { cloth } })).toThrow("two pieces");
  expect(() =>
    dress({ meshes: ["tunic"], zones: { cloth: { ...cloth, colour: "mauve" } } }),
  ).toThrow("colour mauve");
  const boneless = body();
  boneless.nodes[1]!.name = "tail";
  expect(() =>
    dressCharacter({
      body: boneless,
      figure: "man",
      outfit: { meshes: ["tunic"], zones: { cloth } },
      library: { descriptor, files },
      bufferName: "garments.bin",
    }),
  ).toThrow("no joint spine");
});
