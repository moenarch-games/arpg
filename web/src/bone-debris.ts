// Skeletons that fall apart (#146): when a figure of bones is defeated, what every joint carried
// (bones, plates, its shield and weapon) goes on by itself, is thrown the way the blow went, bounces, comes to
// rest and sinks away. Cosmetic only and bounded: nothing here collides with anybody or is
// read back, and the oldest pieces go when there are too many.

import * as THREE from "three";

// The joints whose parts come loose. What hangs on any other joint stays with the nearest one
// above it: fingers with the hand, toes with the foot.
const LOOSE = new Set([
  "Head",
  "spine_03",
  "spine_02",
  "pelvis",
  ...["l", "r"].flatMap((side) =>
    ["upperarm", "lowerarm", "hand", "thigh", "calf", "foot"].map((joint) => `${joint}_${side}`),
  ),
  "weapon",
  "shield",
  "bow",
  "quiver",
]);
export const MAX_PIECES = 120;
const LIFE_SECONDS = 7;
const SINK_SECONDS = 1.5;
const GRAVITY = 9.8;

export interface DebrisBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface Part {
  joint: number;
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
  // From the part's own middle to the joint.
  offset: THREE.Matrix4;
  // Half its thickness, and the local axis that points up when it lies flat.
  rest: number;
  flat: THREE.Vector3;
}

interface Piece {
  mesh: THREE.Object3D;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  rest: number;
  flat: THREE.Vector3;
  bounds: DebrisBounds | null;
  floor: number;
  age: number;
  lies: boolean;
}

/** Cuts a skinned mesh into one rigid part per loose joint, in that joint's space. */
export function splitByJoint(mesh: THREE.SkinnedMesh): Part[] {
  const { geometry, skeleton } = mesh;
  const owner = skeleton.bones.map((bone) => {
    let at: THREE.Object3D | null = bone;
    // A joint nothing hangs on is not in the skeleton.
    while (at && !(LOOSE.has(at.name) && skeleton.bones.includes(at as THREE.Bone))) at = at.parent;
    return skeleton.bones.indexOf((at ?? bone) as THREE.Bone);
  });
  const position = geometry.getAttribute("position");
  const skinIndex = geometry.getAttribute("skinIndex");
  const skinWeight = geometry.getAttribute("skinWeight");
  const mainJoint = (vertex: number) => {
    let best = 0;
    for (let slot = 1; slot < 4; slot += 1)
      if (skinWeight.getComponent(vertex, slot) > skinWeight.getComponent(vertex, best))
        best = slot;
    return owner[skinIndex.getComponent(vertex, best)]!;
  };
  const triangles = new Map<number, number[]>();
  const index = geometry.getIndex();
  const count = index?.count ?? position.count;
  for (let corner = 0; corner < count; corner += 3) {
    const ids = [0, 1, 2].map((step) => index?.getX(corner + step) ?? corner + step);
    const joint = mainJoint(ids[0]!);
    if (!triangles.has(joint)) triangles.set(joint, []);
    triangles.get(joint)!.push(...ids);
  }
  const point = new THREE.Vector3();
  return [...triangles].map(([joint, ids]) => {
    const toJoint = new THREE.Matrix4().multiplyMatrices(
      skeleton.boneInverses[joint]!,
      mesh.bindMatrix,
    );
    const used = new Map<number, number>();
    const order = ids.map((id) => {
      if (!used.has(id)) used.set(id, used.size);
      return used.get(id)!;
    });
    const part = new THREE.BufferGeometry();
    for (const name of ["position", "normal", "tangent", "uv", "color"]) {
      const from = geometry.getAttribute(name);
      if (!from) continue;
      const values = new Float32Array(used.size * from.itemSize);
      for (const [id, at] of used)
        for (let axis = 0; axis < from.itemSize; axis += 1)
          values[at * from.itemSize + axis] = from.getComponent(id, axis);
      part.setAttribute(name, new THREE.BufferAttribute(values, from.itemSize));
    }
    part.setIndex(order);
    part.applyMatrix4(toJoint);
    part.computeBoundingBox();
    const middle = part.boundingBox!.getCenter(point.clone());
    const size = part.boundingBox!.getSize(new THREE.Vector3());
    part.translate(-middle.x, -middle.y, -middle.z);
    const thin = size.toArray().indexOf(Math.min(...size.toArray()));
    // The joint may be scaled; what lies on the floor is measured in metres.
    const scale = new THREE.Vector3().setFromMatrixScale(toJoint.clone().invert());
    return {
      joint,
      geometry: part,
      material: mesh.material,
      offset: new THREE.Matrix4().makeTranslation(middle),
      rest: (size.getComponent(thin) / 2) * scale.getComponent(thin),
      flat: new THREE.Vector3().setComponent(thin, 1),
    };
  });
}

/** Whether a mesh is what shines by itself: the eyes of the dead. */
export const shines = (mesh: THREE.Mesh) =>
  !Array.isArray(mesh.material) && mesh.material.name.endsWith(".glow");

/** The room a point (m) lies in, as the walls that hold what flies there. */
export function roomAround(
  rooms: readonly DebrisBounds[] | undefined,
  scale: number,
  x: number,
  z: number,
): DebrisBounds | null {
  const inside = (rooms ?? [])
    .map(({ minX, maxX, minZ, maxZ }) => ({
      minX: minX / scale,
      maxX: maxX / scale,
      minZ: minZ / scale,
      maxZ: maxZ / scale,
    }))
    .find((room) => x >= room.minX && x <= room.maxX && z >= room.minZ && z <= room.maxZ);
  return inside ?? null;
}

/** A number in [0, 1) that is the same for the same figure and part. */
function chance(seed: number, salt: number) {
  const value = Math.sin(seed * 127.1 + salt * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

export function createBoneDebris() {
  const root = new THREE.Group();
  root.name = "bone-debris";
  const parts = new Map<THREE.BufferGeometry, Part[]>();
  let pieces: Piece[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const lie = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();

  const remove = (piece: Piece) => {
    root.remove(piece.mesh);
  };

  const move = (piece: Piece, dt: number) => {
    const { mesh, velocity, spin } = piece;
    piece.age += dt;
    if (piece.lies) {
      const sinking = piece.age - LIFE_SECONDS;
      if (sinking > 0) mesh.position.y = piece.floor + piece.rest - (sinking / SINK_SECONDS) * 0.35;
      return;
    }
    velocity.y -= GRAVITY * dt;
    mesh.position.addScaledVector(velocity, dt);
    const speed = spin.length();
    if (speed > 1e-3) {
      turn.setFromAxisAngle(lie.copy(spin).divideScalar(speed), speed * dt);
      mesh.quaternion.premultiply(turn);
    }
    const { bounds } = piece;
    if (bounds) {
      for (const [axis, low, high] of [
        ["x", bounds.minX, bounds.maxX],
        ["z", bounds.minZ, bounds.maxZ],
      ] as const) {
        const held = Math.min(high - 0.12, Math.max(low + 0.12, mesh.position[axis]));
        if (held !== mesh.position[axis]) {
          mesh.position[axis] = held;
          velocity[axis] *= -0.35;
        }
      }
    }
    const ground = piece.floor + piece.rest;
    if (mesh.position.y > ground) return;
    mesh.position.y = ground;
    if (velocity.y < -0.6) velocity.y *= -0.32;
    else velocity.y = 0;
    const grip = Math.exp(-7 * dt);
    velocity.x *= grip;
    velocity.z *= grip;
    spin.multiplyScalar(Math.exp(-9 * dt));
    // It rolls onto its flat side.
    lie.copy(piece.flat).applyQuaternion(mesh.quaternion);
    turn.setFromUnitVectors(lie, lie.y < 0 ? up.clone().negate() : up);
    mesh.quaternion.slerp(turn.multiply(mesh.quaternion), 1 - Math.exp(-11 * dt));
    if (Math.hypot(velocity.x, velocity.y, velocity.z) < 0.05 && Math.abs(lie.y) > 0.995)
      piece.lies = true;
  };

  return {
    root,
    count: () => pieces.length,
    /**
     * Lets a posed figure fall apart. `push` is where the blow went (unit x, z); `gentle` only
     * drops the parts (reduced motion).
     */
    shatter(
      figure: THREE.Object3D,
      {
        seed,
        push,
        floor,
        bounds,
        gentle = false,
      }: {
        seed: number;
        push: readonly [number, number];
        floor: number;
        bounds: DebrisBounds | null;
        gentle?: boolean;
      },
    ) {
      figure.updateMatrixWorld(true);
      figure.traverse((object) => {
        const mesh = object as THREE.SkinnedMesh;
        // The light in its eyes goes out.
        if (!mesh.isSkinnedMesh || !mesh.visible || shines(mesh)) return;
        if (!parts.has(mesh.geometry)) parts.set(mesh.geometry, splitByJoint(mesh));
        for (const part of parts.get(mesh.geometry)!) {
          const loose = new THREE.Mesh(part.geometry, part.material);
          loose.castShadow = true;
          loose.receiveShadow = true;
          matrix.multiplyMatrices(mesh.skeleton.bones[part.joint]!.matrixWorld, part.offset);
          matrix.decompose(loose.position, loose.quaternion, loose.scale);
          const salt = part.joint * 7 + pieces.length;
          const wild = gentle ? 0.15 : 1;
          const away = 0.7 + chance(seed, salt) * 2.1;
          const aside = (chance(seed, salt + 1) - 0.5) * 2.4;
          pieces.push({
            mesh: loose,
            velocity: new THREE.Vector3(
              (push[0] * away - push[1] * aside) * wild,
              (0.6 + chance(seed, salt + 2) * 2.2) * wild,
              (push[1] * away + push[0] * aside) * wild,
            ),
            spin: new THREE.Vector3(
              ...[3, 4, 5].map((step) => (chance(seed, salt + step) - 0.5) * 13 * wild),
            ),
            rest: Math.max(0.012, part.rest),
            flat: part.flat,
            bounds,
            floor,
            age: 0,
            lies: false,
          });
          root.add(loose);
        }
      });
      while (pieces.length > MAX_PIECES) remove(pieces.shift()!);
    },
    /** Throws one flat thing, such as a splinter of a crate. */
    throwPiece(
      object: THREE.Object3D,
      {
        seed,
        at,
        push,
        bounds,
        gentle = false,
      }: {
        seed: number;
        at: readonly [number, number, number];
        push: readonly [number, number];
        bounds: DebrisBounds | null;
        gentle?: boolean;
      },
    ) {
      const wild = gentle ? 0.2 : 1;
      const some = (step: number) => chance(seed, step) - 0.5;
      object.position.set(at[0] + some(1) * 0.3, at[1], at[2] + some(2) * 0.3);
      object.rotation.set(some(3) * 6, some(4) * 6, some(5) * 6);
      pieces.push({
        mesh: object,
        velocity: new THREE.Vector3(
          (push[0] * 1.6 + some(6) * 3.4) * wild,
          (1.2 + chance(seed, 7) * 2) * wild,
          (push[1] * 1.6 + some(8) * 3.4) * wild,
        ),
        spin: new THREE.Vector3(some(9) * 16, some(10) * 16, some(11) * 16).multiplyScalar(wild),
        rest: 0.014,
        flat: up,
        bounds,
        floor: 0,
        age: 0,
        lies: false,
      });
      root.add(object);
      while (pieces.length > MAX_PIECES) remove(pieces.shift()!);
    },
    /** Moves everything on by simulation time. */
    advance(seconds: number) {
      for (let left = Math.min(seconds, 0.25); left > 1e-6; left -= 1 / 60) {
        const dt = Math.min(left, 1 / 60);
        for (const piece of pieces) move(piece, dt);
      }
      const [stay, gone] = [[] as Piece[], [] as Piece[]];
      for (const piece of pieces)
        (piece.age < LIFE_SECONDS + SINK_SECONDS ? stay : gone).push(piece);
      gone.forEach(remove);
      pieces = stay;
    },
    clear() {
      pieces.forEach(remove);
      pieces = [];
    },
    dispose() {
      this.clear();
      for (const cut of parts.values()) for (const part of cut) part.geometry.dispose();
      parts.clear();
    },
  };
}

export type BoneDebris = ReturnType<typeof createBoneDebris>;
