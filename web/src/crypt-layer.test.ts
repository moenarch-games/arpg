import { expect, test } from "bun:test";
import * as THREE from "three";
import type { CryptKit } from "./crypt-kit.ts";
import { createCryptLayer } from "./crypt-layer.ts";
import { createHeldBows } from "./held-bow.ts";

const PIECES = [
  ..."abcdef".split("").map((letter) => `block-${letter}`),
  ..."cap-a cap-b post niche floor-a floor-b floor-c floor-grave slab-a slab-b threshold gate hatch crate splinter-a splinter-b chest chest-lid chest-gold gold bowl torch bones-a bones-b candles rubble bow arrow".split(
    " ",
  ),
];
const kit: CryptKit = new Map(
  PIECES.map((name) => [
    name,
    [
      {
        geometry: new THREE.BoxGeometry(0.4, 0.4, 0.4),
        material: new THREE.MeshStandardMaterial({ name: "crypt-halls" }),
        matrix: new THREE.Matrix4(),
      },
    ],
  ]),
);
const wall = (id: number, x: number, z: number, halfX: number, halfZ: number) => ({
  id,
  kind: "wall",
  position: [x, 50, z],
  halfExtents: [halfX, 100, halfZ],
});
const crate = { id: 30, kind: "crate", position: [200, 50, -200], halfExtents: [25, 50, 25] };
const base = (tick: number, extra: object = {}) =>
  ({
    tick,
    worldUnitsPerMeter: 100,
    rooms: [{ id: 1, minX: -375, maxX: 375, minZ: -375, maxZ: 375 }],
    doors: [{ id: 7, position: [0, 50, 400], halfExtents: [90, 100, 25], locked: false }],
    staticColliders: [wall(1, 0, -400, 400, 25), wall(2, 0, 300, 300, 25), crate],
    chests: [{ id: 5, position: [0, 50, 100], opened: false, available: true }],
    exit: { position: [100, 50, 100], available: false },
    arrows: [],
    groundLoot: [],
    hazards: [{ id: 9, position: [-255, 0, 255], radius: 60 }],
    players: [{ id: 1, position: [0, 50, 0], alive: true }],
    monsters: [],
    ...extra,
  }) as never;
const view = (time: number, target = [0, 0, 0]) => ({
  playerId: 1,
  gentle: false,
  time,
  pose: { target, position: [target[0]! + 10, 11, target[2]! + 10] },
});
const layer = () => createCryptLayer({ getKit: () => kit, tickHz: 60 });
const named = (roots: unknown[], name: string) => {
  const found: THREE.Object3D[] = [];
  for (const root of roots as THREE.Object3D[])
    root.traverse(
      (node) =>
        node.name === name && !(node as THREE.InstancedMesh).isInstancedMesh && found.push(node),
    );
  return found;
};

test("nothing is drawn, and nothing asked for, until the kit is there", () => {
  let loaded: CryptKit | null = null;
  const crypt = createCryptLayer({ getKit: () => loaded, tickHz: 60 });
  expect(crypt.sync(base(1), view(0))).toEqual({ roots: [], changed: false });
  loaded = kit;
  expect(crypt.sync(base(2), view(0.1)).changed).toBe(true);
  expect(crypt.sync(base(3), view(0.2)).changed).toBe(false);
});

test("a gate stands while its door is locked and lies under the floor while it is open", () => {
  const crypt = layer();
  const doors = (locked: boolean) => ({
    doors: [{ id: 7, position: [0, 50, 400], halfExtents: [90, 100, 25], locked }],
  });
  const [gate] = named(crypt.sync(base(1, doors(false)), view(0)).roots, "gate");
  expect(gate!.visible).toBe(false);
  crypt.sync(base(2, doors(true)), view(0.1));
  expect(gate!.position.y).toBeLessThan(0);
  crypt.sync(base(60, doors(true)), view(1));
  expect(gate!.position.toArray()).toEqual([0, 0, 4]);
  crypt.sync(base(120, doors(false)), view(2));
  expect(gate!.visible).toBe(false);
});

test("a chest opens its lid, gold lies where it fell and goes when it is taken", () => {
  const crypt = layer();
  const chests = [{ id: 5, position: [0, 50, 100], opened: true, available: false }];
  const groundLoot = [{ id: 3, position: [40, 0, 60], kind: "gold", amount: 5 }];
  const { roots } = crypt.sync(base(1), view(0));
  const [lid] = named(roots, "chest-lid");
  expect(lid!.rotation.x).toBeCloseTo(0, 6);
  crypt.sync(base(2, { chests, groundLoot }), view(0.1));
  crypt.sync(base(60, { chests, groundLoot }), view(1));
  expect(lid!.rotation.x).toBeCloseTo(-1.9, 6);
  expect(named(roots, "gold")[0]!.position.x).toBeCloseTo(0.4, 6);
  crypt.sync(base(61, { chests }), view(1.1));
  expect(named(roots, "gold")).toHaveLength(0);
});

test("a broken crate leaves splinters that stay in the room", () => {
  const crypt = layer();
  const { roots } = crypt.sync(base(1), view(0));
  expect(named(roots, "crate")).toHaveLength(1);
  const without = { staticColliders: [wall(1, 0, -400, 400, 25), wall(2, 0, 300, 300, 25)] };
  for (let tick = 2; tick < 200; tick += 1) crypt.sync(base(tick, without), view(tick / 60));
  expect(named(roots, "crate")).toHaveLength(0);
  const splinters = [...named(roots, "splinter-a"), ...named(roots, "splinter-b")];
  expect(splinters.length).toBeGreaterThan(5);
  for (const { position } of splinters) {
    expect(Math.abs(position.x)).toBeLessThan(3.75);
    expect(Math.abs(position.z)).toBeLessThan(3.75);
    expect(position.y).toBeLessThan(0.1);
  }
  // A run that starts over has its crate back and no litter.
  crypt.sync(base(1), view(5));
  expect(named(roots, "crate")).toHaveLength(1);
  expect(named(roots, "splinter-a")).toHaveLength(0);
});

test("a wall that hides the hero goes down to its first course and comes up again", () => {
  const crypt = layer();
  const { roots } = crypt.sync(base(1), view(0));
  // The highest any block of the near wall reaches.
  const top = () => {
    const matrix = new THREE.Matrix4();
    const [at, turn, size] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
    let highest = 0;
    (roots[0] as THREE.Object3D).traverse((node) => {
      const mesh = node as THREE.InstancedMesh;
      if (!mesh.isInstancedMesh || !mesh.name.startsWith("block")) return;
      for (let index = 0; index < mesh.count; index += 1) {
        mesh.getMatrixAt(index, matrix);
        matrix.decompose(at, turn, size);
        if (Math.abs(at.z - 3) < 0.01 && size.y > 0) highest = Math.max(highest, at.y);
      }
    });
    return highest;
  };
  expect(top()).toBe(1.5);
  const behind = { players: [{ id: 1, position: [0, 50, 200], alive: true }] };
  crypt.sync(base(2, behind), view(0.05, [0, 0, 2]));
  expect(top()).toBeLessThan(1.5);
  crypt.sync(base(60, behind), view(1, [0, 0, 2]));
  expect(top()).toBe(0);
  crypt.sync(base(120), view(2));
  expect(top()).toBe(1.5);
});

test("arrows fly point first at the authority's place", () => {
  const crypt = layer();
  const arrows = [{ id: 1, position: [100, 50, 50], velocity: [30, 0, 0], source: {} }];
  const { roots } = crypt.sync(base(1, { arrows }), view(0));
  const [arrow] = named(roots, "arrow");
  expect(arrow!.rotation.y).toBeCloseTo(Math.PI / 2, 6);
  expect(arrow!.position.x).toBeLessThan(1);
  expect(arrow!.position.z).toBeCloseTo(0.5, 6);
});

test("the lights are as many in every scene, whatever burns nearby", () => {
  const crypt = layer();
  const lights = (roots: unknown[]) => {
    let count = 0;
    for (const root of roots as THREE.Object3D[])
      root.traverse((node) => (node as THREE.Light).isLight && (count += 1));
    return count;
  };
  const near = lights(crypt.sync(base(1), view(0)).roots);
  expect(lights(crypt.sync(base(2), view(1, [500, 0, 500])).roots)).toBe(near);
  expect(near).toBeLessThan(8);
});

test("the string follows the drawing hand and is straight again after the shot", () => {
  const hero = new THREE.Group();
  const hands = ["hand_l", "hand_r"].map((name, index) => {
    const joint = new THREE.Bone();
    joint.name = name;
    joint.position.set(0, 1.4, index ? -0.5 : 0);
    hero.add(joint);
    return joint;
  });
  const socket = (id: string, joint: string) => ({
    id,
    joint,
    translation: [0, 0, 0],
    rotation: [0, 0, 0, 1],
  });
  const sockets = [socket("hand_l.bow", "hand_l"), socket("hand_r.arrow", "hand_r")];
  const bows = createHeldBows({ getKit: () => kit, getSockets: () => sockets, hero: () => hero });
  const player = (extra: object) => ({ players: [{ id: 1, weapon: "bow", ...extra }] });
  const middle = () => {
    // Both halves meet at the nock: the end of the upper one away from its tip.
    const string = hands[0]!.children[0]!.children.at(-2)!;
    const end = new THREE.Vector3(0, 0.5, 0).applyMatrix4(
      new THREE.Matrix4().compose(string.position, string.quaternion, string.scale),
    );
    return end.z;
  };
  bows.sync(player({ drawTicks: null }));
  expect(middle()).toBeCloseTo(-0.165, 6);
  expect(hands[1]!.children[0]!.visible).toBe(false);
  bows.sync(player({ drawTicks: 30 }));
  expect(middle()).toBeCloseTo(-0.5, 6);
  expect(hands[1]!.children[0]!.visible).toBe(true);
  bows.sync(player({ drawTicks: null }));
  expect(middle()).toBeCloseTo(-0.165, 6);
  bows.sync({ players: [{ id: 1, weapon: "swordAndShield" }] });
  expect(hands.flatMap((hand) => hand.children)).toHaveLength(0);
});
