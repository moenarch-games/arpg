// The crypt itself: walls, floor, gates, fires, chests, crates, gold, arrows and poison, drawn from the pieces of
// `crypt-halls` where the snapshot's own boxes and positions are. Presentation only.
//
// The still parts are laid once per dungeon (crypt-layout.ts) and drawn in a few instanced batches; what a
// snapshot moves is touched only when it moves. A wall that hides a fight sinks to its first course, as
// the plain boxes did. The nearest fires are real lights, taken from a fixed handful, because the renderer builds its
// shaders for a fixed number of them.

import * as THREE from "three";
import { type BoneDebris, createBoneDebris, roomAround } from "./bone-debris.ts";
import { type CryptKit, pieceObject } from "./crypt-kit.ts";
import { type CryptLayout, type Flame, type Placement, layCrypt } from "./crypt-layout.ts";
import { createFlames, createPoison } from "./flames.ts";
import type { LayerView } from "./frame-presenter.ts";
import { barrierOccludes, readablePoints } from "./occlusion.ts";
import { ARROW_HEIGHT } from "./scene-frame.ts";

const FIRES = 4;
const FIRE_REACH = 15;
const LANTERN = 26;
const FIRE_COLOUR = 0xffa552;
const SINK_SECONDS = 0.22;
const GATE_SECONDS = 0.4;
const GATE_HEIGHT = 2.05;
const LID_SECONDS = 0.5;
const LID_OPEN = -1.9;
// The floor in squares this wide, so that what is far away is not drawn. The walls are few enough
// to be one batch a piece.
const CHUNK = 20;
// Too small to throw a shadow anybody sees.
const FLAT = new Set(["torch", "threshold", "rubble", "bones-a", "bones-b", "candles"]);
const COURSE = 0.5;

/** The light of the crypt: a cold, high gleam that throws the shadows; the fires do the rest. */
export function cryptEnvironment(target: readonly number[]) {
  return {
    background: "#060607",
    sky: { skyColor: "#9aa6b8", groundColor: "#4a4038", intensity: 1.05 },
    sun: { direction: [-5, 12, 3.5], color: "#b4c2dc", intensity: 1.2 },
    fog: { color: "#060607", near: 24, far: 52 },
    shadowFocus: [target[0], 0, target[2]],
    shadowExtent: 11,
    shadowCasterReach: 6,
  };
}

interface Standing {
  meshes: { mesh: THREE.InstancedMesh; own: THREE.Matrix4 }[];
  index: number;
  placement: Placement;
}

const matrixOf = (() => {
  const euler = new THREE.Euler();
  const turn = new THREE.Quaternion();
  const at = new THREE.Vector3();
  const size = new THREE.Vector3();
  return (
    out: THREE.Matrix4,
    { position, yaw, tilt = 0, scale }: Placement,
    y = position[1],
    tall = 1,
  ) =>
    out.compose(
      at.set(position[0], y, position[2]),
      turn.setFromEuler(euler.set(tilt, yaw, 0, tilt ? "XYZ" : "YXZ")),
      size.set(scale[0], scale[1] * tall, scale[2]),
    );
})();

/** Everything of one dungeon that does not move, and the walls that sink. */
function buildHalls(kit: CryptKit, layout: CryptLayout) {
  const root = new THREE.Group();
  root.name = "crypt";
  const batches = new Map<string, { placement: Placement; owner: number }[]>();
  const put = (placement: Placement, owner: number, shadows: boolean) => {
    const [x, , z] = placement.position;
    const chunk = owner < 0 ? [Math.floor(x / CHUNK), Math.floor(z / CHUNK)] : [];
    const key = [placement.piece, shadows ? 1 : 0, ...chunk].join("|");
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key)!.push({ placement, owner });
  };
  for (const tile of layout.floor) put(tile, -1, false);
  layout.barriers.forEach((barrier, owner) => {
    for (const placement of barrier.placements) put(placement, owner, !FLAT.has(placement.piece));
  });
  const standing = layout.barriers.map((): Standing[] => []);
  const matrix = new THREE.Matrix4();
  const shade = new THREE.Color();
  for (const [key, entries] of batches) {
    const [piece, shadows] = key.split("|");
    const meshes = (kit.get(piece!) ?? []).map((part) => {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, entries.length);
      mesh.name = piece!;
      mesh.castShadow = shadows === "1" && !part.material.name.endsWith(".glow");
      mesh.receiveShadow = true;
      root.add(mesh);
      return { mesh, own: part.matrix };
    });
    entries.forEach(({ placement, owner }, index) => {
      for (const { mesh, own } of meshes) {
        mesh.setMatrixAt(index, matrixOf(matrix, placement).multiply(own));
        mesh.setColorAt(index, shade.setScalar(placement.shade));
      }
      if (owner >= 0 && placement.cut !== "stay")
        standing[owner]!.push({ meshes, index, placement });
    });
    for (const { mesh } of meshes) mesh.computeBoundingSphere();
  }
  return {
    root,
    /** Cuts a wall down: 1 stands, 0 is its first course. */
    cut(owner: number, share: number) {
      for (const { meshes, index, placement } of standing[owner]!) {
        const y = placement.position[1];
        if (placement.piece === "post") matrixOf(matrix, placement, 0, 0.24 + 0.76 * share);
        else if (placement.cut === "hide" ? share <= 0.6 : share === 0) matrix.makeScale(0, 0, 0);
        else if (placement.cut === "hide") matrixOf(matrix, placement);
        // Every course above the first comes down to it.
        else matrixOf(matrix, placement, y * share + COURSE * (1 - share), share);
        for (const { mesh, own } of meshes) {
          mesh.setMatrixAt(index, new THREE.Matrix4().multiplyMatrices(matrix, own));
          mesh.instanceMatrix.needsUpdate = true;
        }
      }
    },
    dispose() {
      root.traverse((node) => (node as THREE.InstancedMesh).dispose?.());
      root.removeFromParent();
    },
  };
}

/** A fixed handful of lights that go to the fires nearest the fight and fade between them. */
function createFirelight() {
  const root = new THREE.Group();
  const lights = Array.from({ length: FIRES }, () => {
    const light = new THREE.PointLight(FIRE_COLOUR, 0, 9.5, 1.7);
    root.add(light);
    return { light, flame: null as Flame | null, level: 0 };
  });
  // The heroes carry a little light of their own, so that a fight in a dark corner still reads.
  const lantern = new THREE.PointLight(0xffe2c2, LANTERN, 12, 1.7);
  root.add(lantern);
  return {
    root,
    update(
      flames: readonly { flame: Flame; share: number }[],
      target: readonly number[],
      seconds: number,
      dt: number,
      steady: boolean,
      lean: boolean,
    ) {
      for (const { light } of lights) light.visible = !lean;
      // Then the lantern has to do more.
      lantern.intensity = lean ? 40 : LANTERN;
      lantern.position.set(target[0]! + 1.2, 3.1, target[2]! + 1.2);
      const near = flames
        .filter(({ flame, share }) => flame.light > 0 && share > 0.5)
        .map(({ flame }) => ({
          flame,
          away: Math.hypot(flame.position[0] - target[0]!, flame.position[2] - target[2]!),
        }))
        .filter(({ away }) => away < FIRE_REACH)
        .sort((a, b) => a.away - b.away)
        .slice(0, FIRES)
        .map(({ flame }) => flame);
      const free = near.filter((flame) => !lights.some((held) => held.flame === flame));
      for (const held of lights) {
        const wanted = held.flame !== null && near.includes(held.flame);
        held.level = Math.max(0, Math.min(1, held.level + (wanted ? dt : -dt) * 4));
        if (!wanted && held.level === 0) held.flame = free.shift() ?? null;
        if (!held.flame) {
          held.light.intensity = 0;
          continue;
        }
        const [x, y, z] = held.flame.position;
        const own = x * 7.3 + z * 3.1;
        const flicker = steady
          ? 1
          : 1 + 0.09 * Math.sin(seconds * 11 + own) + 0.06 * Math.sin(seconds * 23.7 + own * 2);
        held.light.position.set(x, y + 0.22, z);
        held.light.intensity = 13 * held.flame.light * held.level * flicker;
      }
    },
  };
}

interface SnapshotLike {
  tick: number;
  worldUnitsPerMeter: number;
  rooms?: { id: number; minX: number; maxX: number; minZ: number; maxZ: number }[];
  doors?: { id: number; position: number[]; halfExtents: number[]; locked: boolean }[];
  staticColliders: { id: number; kind: string; position: number[]; halfExtents: number[] }[];
  chests?: { id: number; position: number[]; opened: boolean }[];
  exit?: { position: number[]; available: boolean } | null;
  arrows?: { id: number; position: number[]; velocity: number[] }[];
  groundLoot?: { id: number; position: number[]; kind: string }[];
  hazards?: { id: number; position: number[]; radius: number }[];
  players: unknown[];
  monsters: unknown[];
}

const approach = (from: number, to: number, step: number) =>
  from < to ? Math.min(to, from + step) : Math.max(to, from - step);

export function createCryptLayer(options: {
  getKit: () => CryptKit | null;
  tickHz: number;
  /** Without real firelight: the flames only burn. */
  lean?: () => boolean;
  /** Whether every hero must stay in sight in this view (a shared screen). */
  everyPlayer?: boolean;
  debris?: BoneDebris;
}) {
  const root = new THREE.Group();
  root.name = "crypt-layer";
  const debris = options.debris ?? createBoneDebris();
  const poison = createPoison();
  const firelight = createFirelight();
  let halls: ReturnType<typeof buildHalls> | null = null;
  let layout: CryptLayout | null = null;
  let flames: ReturnType<typeof createFlames> | null = null;
  let laid = "";
  let shares: number[] = [];
  let lastTick: number | null = null;
  let lastTime: number | null = null;

  // Things by their identity in the snapshot, each made once.
  const things = new Map<string, { object: THREE.Object3D; state: number }>();
  const keep = new Set<string>();
  const thing = (key: string, make: () => THREE.Object3D) => {
    keep.add(key);
    let known = things.get(key);
    if (!known) {
      known = { object: make(), state: 0 };
      things.set(key, known);
      root.add(known.object);
    }
    return known;
  };
  const clear = () => {
    for (const { object } of things.values()) root.remove(object);
    things.clear();
    halls?.dispose();
    if (flames) root.remove(flames.mesh);
    flames?.dispose();
    [halls, flames, layout, laid] = [null, null, null, ""];
  };

  const lay = (kit: CryptKit, snapshot: SnapshotLike) => {
    const still = snapshot.staticColliders.filter(
      ({ kind }) => kind !== "door" && kind !== "crate",
    );
    const key = still.map(({ id, position }) => `${id}:${position.join()}`).join("|");
    if (key === laid) return;
    clear();
    laid = key;
    layout = layCrypt({
      scale: snapshot.worldUnitsPerMeter,
      rooms: snapshot.rooms ?? [],
      doors: snapshot.doors ?? [],
      statics: still,
    });
    halls = buildHalls(kit, layout);
    flames = createFlames(layout.flames);
    root.add(halls.root, flames.mesh);
    shares = layout.barriers.map(() => 1);
  };

  const sync = (snapshot: SnapshotLike, view: LayerView) => {
    const kit = options.getKit();
    if (!kit) {
      if (laid) clear();
      return { roots: [], changed: false };
    }
    lay(kit, snapshot);
    const scale = snapshot.worldUnitsPerMeter;
    const seconds = view.time ?? 0;
    const dt = lastTime === null ? 1 : Math.max(0, Math.min(1, seconds - lastTime));
    lastTime = seconds;
    const fresh = lastTick === null || snapshot.tick < lastTick;
    if (fresh) debris.clear();
    else debris.advance((snapshot.tick - lastTick!) / options.tickHz);
    lastTick = snapshot.tick;
    const target = view.pose?.target ?? [0, 0, 0];

    // Walls between the camera and a fight go down.
    const points = readablePoints(snapshot, view.playerId, options.everyPlayer ?? false);
    layout!.barriers.forEach((barrier, owner) => {
      if (!barrier.key.startsWith("wall") && !barrier.key.startsWith("post")) return;
      const hides = view.pose && barrierOccludes(barrier.box, view.pose.position, points, 1);
      const share = approach(shares[owner]!, hides ? 0 : 1, dt / SINK_SECONDS);
      if (share === shares[owner]) return;
      shares[owner] = share;
      halls!.cut(owner, share);
      layout!.flames.forEach((flame, index) => {
        if (flame.barrier === barrier.key) flames!.place(index, share > 0.6 ? 1 : 0);
      });
    });
    const byKey = new Map(layout!.barriers.map(({ key }, owner) => [key, shares[owner]!]));
    firelight.update(
      layout!.flames.map((flame) => ({ flame, share: byKey.get(flame.barrier ?? "") ?? 1 })),
      target,
      seconds,
      dt,
      view.gentle,
      options.lean?.() ?? false,
    );
    flames!.burn(seconds);
    poison.seethe(seconds);

    keep.clear();
    // A locked door's grate stands in the doorway; an open one's lies under the floor.
    for (const door of snapshot.doors ?? []) {
      const gate = thing(`gate-${door.id}`, () => {
        const object = pieceObject(kit, "gate");
        object.rotation.y = door.halfExtents[0]! >= door.halfExtents[2]! ? 0 : Math.PI / 2;
        return object;
      });
      gate.state = fresh
        ? Number(door.locked)
        : approach(gate.state, Number(door.locked), dt / GATE_SECONDS);
      gate.object.position.set(
        door.position[0]! / scale,
        (gate.state - 1) * GATE_HEIGHT,
        door.position[2]! / scale,
      );
      gate.object.visible = gate.state > 0;
    }
    for (const box of snapshot.staticColliders) {
      if (box.kind !== "crate") continue;
      thing(`crate-${box.id}`, () => {
        const object = pieceObject(kit, "crate");
        const [x, y, z] = box.halfExtents.map((value) => (value * 2) / scale) as number[];
        object.scale.set(x! / 0.5, y!, z! / 0.5);
        object.position.set(
          box.position[0]! / scale,
          (box.position[1]! - box.halfExtents[1]!) / scale,
          box.position[2]! / scale,
        );
        return object;
      });
    }
    for (const chest of snapshot.chests ?? []) {
      const known = thing(`chest-${chest.id}`, () => {
        const object = pieceObject(kit, "chest");
        const lid = pieceObject(kit, "chest-lid");
        lid.position.set(0, 0.305, -0.2);
        const gold = pieceObject(kit, "chest-gold", false);
        gold.position.y = 0.23;
        object.add(lid, gold);
        object.position.set(chest.position[0]! / scale, 0, chest.position[2]! / scale);
        return object;
      });
      known.state = fresh
        ? Number(chest.opened)
        : approach(known.state, Number(chest.opened), dt / LID_SECONDS);
      const [lid, gold] = known.object.children.slice(-2);
      // It gives a little before it stops.
      const open = known.state;
      lid!.rotation.x = LID_OPEN * open * (1 + 0.25 * Math.sin(open * Math.PI));
      gold!.scale.setScalar(1);
      gold!.visible = open > 0 && open < 1;
    }
    if (snapshot.exit) {
      const { position } = snapshot.exit;
      thing("exit", () => {
        const object = pieceObject(kit, "hatch");
        object.position.set(position[0]! / scale, 0, position[2]! / scale);
        return object;
      });
    }
    for (const loot of snapshot.groundLoot ?? []) {
      thing(`loot-${loot.id}`, () => {
        const object = pieceObject(kit, "gold");
        object.position.set(loot.position[0]! / scale, 0.01, loot.position[2]! / scale);
        object.rotation.y = loot.id * 2.1;
        return object;
      });
    }
    for (const arrow of snapshot.arrows ?? []) {
      const { object } = thing(`arrow-${arrow.id}`, () => {
        const flying = pieceObject(kit, "arrow");
        flying.scale.set(1.5, 1.5, 1.1);
        return flying;
      });
      object.rotation.y = Math.atan2(arrow.velocity[0]!, arrow.velocity[2]!);
      // The point is where the authority has the arrow; the shaft follows it.
      object.position.set(
        arrow.position[0]! / scale - Math.sin(object.rotation.y) * 0.45,
        Math.max(arrow.position[1]! / scale, 0.55) + ARROW_HEIGHT,
        arrow.position[2]! / scale - Math.cos(object.rotation.y) * 0.45,
      );
    }
    for (const hazard of snapshot.hazards ?? [])
      thing(`hazard-${hazard.id}`, () => {
        const pool = poison.pool(hazard.radius / scale);
        pool.position.set(hazard.position[0]! / scale, 0, hazard.position[2]! / scale);
        return pool;
      });

    for (const [key, known] of things) {
      if (keep.has(key)) continue;
      things.delete(key);
      root.remove(known.object);
      // A crate that is gone was broken.
      if (key.startsWith("crate-") && !fresh) {
        const { x, z } = known.object.position;
        const away = Math.hypot(x - target[0]!, z - target[2]!) || 1;
        for (let index = 0; index < 11; index += 1)
          debris.throwPiece(pieceObject(kit, index % 3 ? "splinter-a" : "splinter-b"), {
            seed: Number(key.slice(6)) + index,
            at: [x, 0.12 + index * 0.08, z],
            push: [(x - target[0]!) / away, (z - target[2]!) / away],
            bounds: roomAround(snapshot.rooms, scale, x, z),
            gentle: view.gentle,
          });
      }
    }
    return { roots: [root, firelight.root, debris.root], changed: false };
  };

  let shown = false;
  return {
    sync(snapshot: SnapshotLike, view: LayerView) {
      const drawn = sync(snapshot, view);
      const changed = shown !== drawn.roots.length > 0;
      shown = drawn.roots.length > 0;
      return { ...drawn, changed };
    },
    dispose() {
      clear();
      debris.dispose();
      poison.dispose();
    },
  };
}
