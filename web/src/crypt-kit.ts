// The crypt's pieces (asset-tooling `crypt-halls`): one file whose nodes are the stones, the gate, the lights
// and the things of the dungeon, all on one atlas. Read once and shared by every canvas.
import * as THREE from "three";

export const HALLS_BUNDLE = Object.freeze({
  release: "crypt-halls",
  index:
    "https://github.com/moritzbrantner/asset-tooling/releases/download/crypt-halls/crypt-halls.index.json",
  key: "crypt-halls.pieces",
});

export interface PiecePart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  matrix: THREE.Matrix4;
}
export type CryptKit = ReadonlyMap<string, readonly PiecePart[]>;

/** A dim room all around, so that iron, plate and gold have something to mirror. */
export function dimRoom() {
  const [width, height] = [32, 16];
  const pixels = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row += 1)
    for (let column = 0; column < width; column += 1) {
      // From below: dark floor, warm at eye level where the fires are, cold from above.
      const up = row / (height - 1);
      const fire = Math.exp(-(((up - 0.55) / 0.12) ** 2)) * (0.6 + 0.4 * Math.sin(column * 1.2));
      const at = (row * width + column) * 4;
      pixels[at] = 14 + 26 * up + 165 * fire;
      pixels[at + 1] = 13 + 34 * up + 92 * fire;
      pixels[at + 2] = 13 + 50 * up + 40 * fire;
      pixels[at + 3] = 255;
    }
  const texture = new THREE.DataTexture(pixels, width, height);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** `mirror` is given every material that light falls on. */
export function readCryptKit(
  root: THREE.Object3D,
  mirror: (material: THREE.MeshStandardMaterial) => void,
): CryptKit {
  root.updateMatrixWorld(true);
  const kit = new Map<string, PiecePart[]>();
  const add = (name: string, mesh: THREE.Mesh) => {
    const material = mesh.material as THREE.MeshStandardMaterial;
    if (material.name.endsWith(".glow")) {
      material.emissive.copy(material.color);
      material.emissiveIntensity = 1.6;
    } else mirror(material);
    if (!kit.has(name)) kit.set(name, []);
    kit.get(name)!.push({
      geometry: mesh.geometry,
      material,
      matrix: mesh.matrixWorld.clone(),
    });
  };
  for (const node of root.children) {
    // A piece in one paint is a mesh, one that also shines a group of two.
    if ((node as THREE.Mesh).isMesh) add(node.name, node as THREE.Mesh);
    else
      node.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) add(node.name, child as THREE.Mesh);
      });
  }
  return kit;
}

/** One piece as an object of its own, for what moves. */
export function pieceObject(kit: CryptKit, name: string, shadows = true) {
  const group = new THREE.Group();
  group.name = name;
  for (const { geometry, material, matrix } of kit.get(name) ?? []) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(matrix);
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
