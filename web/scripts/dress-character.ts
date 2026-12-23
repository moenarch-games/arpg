// Dresses a generic asset-tooling body in pieces of the humanoid garment library, once, at
// setup: one standard glTF beside the body's own files, so the runtime loads the dressed
// character like any other entry. Which pieces and colours a character wears is the game's
// data (`character-bundles.js`); the library's meshes, textures and palette are read as
// released (asset-tooling docs/humanoid-clothing.md).

export type Outfit = {
  meshes: readonly string[];
  /** Material zone id → the texture and palette colour it wears. */
  zones: Readonly<Record<string, { texture: string; colour: string }>>;
};

type Accessor = { bufferView?: number; [key: string]: unknown };
type View = { buffer: number; byteOffset?: number; byteLength: number; [key: string]: unknown };
type Primitive = {
  attributes: Record<string, number>;
  indices?: number;
  material?: number;
  targets?: unknown;
  [key: string]: unknown;
};
type TextureInfo = { index: number; [key: string]: unknown };
type Material = {
  name?: string;
  normalTexture?: TextureInfo;
  pbrMetallicRoughness?: { baseColorTexture?: TextureInfo; [key: string]: unknown };
  [key: string]: unknown;
};
export type Gltf = {
  scene?: number;
  scenes: { nodes: number[] }[];
  nodes: { name?: string; mesh?: number; skin?: number; children?: number[] }[];
  meshes: { name?: string; primitives: Primitive[]; [key: string]: unknown }[];
  skins: { joints: number[]; inverseBindMatrices?: number; skeleton?: number }[];
  materials: Material[];
  textures?: { sampler?: number; source?: number; extensions?: Record<string, unknown> }[];
  samplers?: unknown[];
  images?: { uri?: string; [key: string]: unknown }[];
  accessors: Accessor[];
  bufferViews: View[];
  buffers: { uri?: string; byteLength: number; [key: string]: unknown }[];
  extensionsUsed?: string[];
  extensionsRequired?: string[];
};
export type GarmentDescriptor = {
  schema: string;
  palette: { id: string; rgb: number[] }[];
  textures: { id: string; family: string; metresPerTile: number }[];
  zones: { id: string; family: string }[];
  families: { id: string; entry: string; variant: string }[];
  meshes: {
    id: string;
    entry: string;
    slot: string;
    variants: { variant: string; figure: string; hides: string[] }[];
  }[];
};

const one = <T>(items: readonly T[], matches: (item: T) => boolean, what: string): T => {
  const found = items.filter(matches);
  if (found.length !== 1) throw new Error(`The garment library has no unique ${what}`);
  return found[0]!;
};
const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const json = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));

/**
 * The `body` wearing `outfit`. Garments bind to the body's joints by name, covered body
 * regions are no longer drawn, and each zone gets a material with its texture and colour.
 * Garment morph targets are dropped: the game shows every hero at the body's rest shape.
 */
export function dressCharacter(options: {
  body: Gltf;
  /** The body's key, e.g. `humanoid.body.male`: picks each garment's fit. */
  figure: string;
  outfit: Outfit;
  library: { descriptor: GarmentDescriptor; files: ReadonlyMap<string, Uint8Array> };
  /** File name of the garments' geometry, written beside the glTF. */
  bufferName: string;
}) {
  const { figure, outfit } = options;
  const { descriptor, files } = options.library;
  if (descriptor.schema !== "humanoid-garment-library-v1")
    throw new Error("Unsupported garment library");
  const read = (path: string) => {
    const bytes = files.get(path);
    if (!bytes) throw new Error(`The garment library has no file ${path}`);
    return bytes;
  };
  const scene = (entry: string, variant: string) =>
    json(read(`scenes/${entry}/${variant}.gltf`)) as Gltf;
  const resource = (uri: string | undefined) => read(`resources/${basename(uri ?? "")}`);

  const dressed = structuredClone(options.body);
  dressed.images ??= [];
  dressed.textures ??= [];
  dressed.samplers ??= [];
  const joints = new Map<string, number>();
  for (const joint of dressed.skins[0]!.joints) joints.set(dressed.nodes[joint]!.name ?? "", joint);
  const root = dressed.scenes[dressed.scene ?? 0]!;

  const parts: Uint8Array[] = [];
  let byteLength = 0;
  const buffer = dressed.buffers.length;
  const textures = new Map<string, Uint8Array>();

  // One texture layer's image, shared by every zone that wears it.
  const imageOf = new Map<string, number>();
  const textureOf = (source: Gltf, index: number) => {
    const from = source.textures![index]!;
    const basis = from.extensions?.KHR_texture_basisu as { source: number } | undefined;
    const image = source.images![basis?.source ?? from.source!]!;
    const uri = basename(image.uri ?? "");
    const known = imageOf.get(uri);
    if (known !== undefined) return known;
    textures.set(uri, resource(image.uri));
    dressed.images!.push({ ...image, uri });
    dressed.samplers!.push(source.samplers![from.sampler!]);
    const next = dressed.images!.length - 1;
    dressed.textures!.push({
      sampler: dressed.samplers!.length - 1,
      ...(basis ? { extensions: { KHR_texture_basisu: { source: next } } } : { source: next }),
    });
    imageOf.set(uri, dressed.textures!.length - 1);
    return dressed.textures!.length - 1;
  };
  const materialOf = new Map<string, number>();
  const zoneMaterial = (zone: string) => {
    const known = materialOf.get(zone);
    if (known !== undefined) return known;
    const look = outfit.zones[zone];
    if (!look) throw new Error(`The outfit names no look for the zone ${zone}`);
    const { family } = one(descriptor.zones, (item) => item.id === zone, `zone ${zone}`);
    const texture = one(
      descriptor.textures,
      (item) => item.id === look.texture && item.family === family,
      `${family} texture ${look.texture}`,
    );
    const { rgb } = one(
      descriptor.palette,
      (item) => item.id === look.colour,
      `colour ${look.colour}`,
    );
    const { entry, variant } = one(descriptor.families, (item) => item.id === family, family);
    const source = scene(entry, variant);
    const layer = one(source.materials, (item) => item.name === texture.id, texture.id);
    // Garment UVs are in metres; the texture repeats every `metresPerTile`.
    const scale = 1 / texture.metresPerTile;
    const tiled = (info: TextureInfo) => ({
      ...info,
      index: textureOf(source, info.index),
      extensions: { KHR_texture_transform: { scale: [scale, scale] } },
    });
    const pbr = layer.pbrMetallicRoughness!;
    dressed.materials.push({
      ...layer,
      name: `garment.${zone}`,
      ...(layer.normalTexture ? { normalTexture: tiled(layer.normalTexture) } : {}),
      pbrMetallicRoughness: {
        ...pbr,
        baseColorFactor: [...rgb, 1],
        baseColorTexture: tiled(pbr.baseColorTexture!),
      },
    });
    materialOf.set(zone, dressed.materials.length - 1);
    return dressed.materials.length - 1;
  };

  const hidden = new Set<string>();
  const slots = new Set<string>();
  for (const id of outfit.meshes) {
    const mesh = one(descriptor.meshes, (item) => item.id === id, `mesh ${id}`);
    if (slots.has(mesh.slot)) throw new Error(`The outfit wears two pieces as ${mesh.slot}`);
    slots.add(mesh.slot);
    const fit = one(mesh.variants, (item) => item.figure === figure, `${id} for ${figure}`);
    for (const region of fit.hides) hidden.add(region);
    const garment = scene(mesh.entry, fit.variant);
    const source = garment.buffers.map((item) => resource(item.uri));

    // Copy only what the garment draws, view by view.
    const views = new Map<number, number>();
    const accessors = new Map<number, number>();
    const accessor = (index: number) => {
      const known = accessors.get(index);
      if (known !== undefined) return known;
      const from = garment.accessors[index]!;
      let bufferView = views.get(from.bufferView!);
      if (bufferView === undefined) {
        const view = garment.bufferViews[from.bufferView!]!;
        const start = view.byteOffset ?? 0;
        parts.push(source[view.buffer]!.subarray(start, start + view.byteLength));
        dressed.bufferViews.push({ ...view, buffer, byteOffset: byteLength });
        byteLength += view.byteLength;
        const padding = -byteLength & 3;
        if (padding) parts.push(new Uint8Array(padding));
        byteLength += padding;
        bufferView = dressed.bufferViews.length - 1;
        views.set(from.bufferView!, bufferView);
      }
      dressed.accessors.push({ ...from, bufferView });
      accessors.set(index, dressed.accessors.length - 1);
      return dressed.accessors.length - 1;
    };
    const skins = garment.skins.map((skin) => {
      dressed.skins.push({
        joints: skin.joints.map((joint) => {
          const name = garment.nodes[joint]!.name ?? "";
          const target = joints.get(name);
          if (target === undefined) throw new Error(`${figure} has no joint ${name} for ${id}`);
          return target;
        }),
        inverseBindMatrices: accessor(skin.inverseBindMatrices!),
      });
      return dressed.skins.length - 1;
    });
    for (const node of garment.nodes) {
      if (node.mesh === undefined) continue;
      const { primitives, name } = garment.meshes[node.mesh]!;
      dressed.meshes.push({
        name,
        primitives: primitives.map(({ targets: _targets, ...primitive }) => ({
          ...primitive,
          attributes: Object.fromEntries(
            Object.entries(primitive.attributes).map(([key, value]) => [key, accessor(value)]),
          ),
          ...(primitive.indices === undefined ? {} : { indices: accessor(primitive.indices) }),
          material: zoneMaterial(garment.materials[primitive.material!]!.name ?? ""),
        })),
      });
      dressed.nodes.push({
        name: `garment.${id}.${node.name}`,
        mesh: dressed.meshes.length - 1,
        skin: skins[node.skin!],
      });
      root.nodes.push(dressed.nodes.length - 1);
    }
  }
  for (const region of hidden) {
    const node = dressed.nodes.findIndex((item) => item.name === region);
    if (node < 0) throw new Error(`${figure} has no body region ${region}`);
    delete dressed.nodes[node]!.mesh;
    delete dressed.nodes[node]!.skin;
  }

  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  dressed.buffers.push({ uri: options.bufferName, byteLength });
  // Optional on purpose: a reader without it still draws the garment, only untiled.
  dressed.extensionsUsed = [
    ...new Set([...(dressed.extensionsUsed ?? []), "KHR_texture_basisu", "KHR_texture_transform"]),
  ];
  return { document: dressed, buffer: bytes, textures };
}
