import { expect, test } from "bun:test";
import * as THREE from "three";
import content from "../../crates/arpg-core/content/base.json";
import { createBoneDebris, MAX_PIECES, splitByJoint } from "./bone-debris.ts";
import { MONSTER_BUNDLE } from "./monster-bundles.js";
import { createMonsterLayer } from "./monster-layer.ts";

// A figure that records what is asked of it, on a real three.js root.
function fakeFigure() {
  const created: any[] = [];
  return {
    created,
    asset: {
      clips: ["idle", "walk", "run", "attack", "stagger", "guard", "block", "death"].map(
        (name) => ({ name, duration: 2 }),
      ),
      createInstance() {
        const root = skeletonMesh();
        const instance = {
          root,
          clip: "",
          time: 0,
          disposed: false,
          seek(clip: string, seconds: number) {
            this.clip = clip;
            this.time = seconds;
          },
          transition(clip: string) {
            this.clip = clip;
            this.time = 0;
          },
          advance(seconds: number) {
            this.time += seconds;
          },
          dispose() {
            this.disposed = true;
          },
        };
        created.push(instance);
        return instance;
      },
    },
  };
}

// Two bones, each with a triangle of its own, and a third joint that hangs on the second.
function skeletonMesh() {
  const root = new THREE.Group();
  const bones = ["pelvis", "Head", "jaw"].map((name) => {
    const bone = new THREE.Bone();
    bone.name = name;
    return bone;
  });
  root.add(bones[0]!);
  bones[0]!.position.y = 1;
  bones[0]!.add(bones[1]!);
  bones[1]!.position.y = 0.6;
  bones[1]!.add(bones[2]!);
  root.updateMatrixWorld(true);
  const geometry = new THREE.BufferGeometry();
  const triangle = (x: number, y: number) => [x, y, 0, x + 0.2, y, 0.05, x, y + 0.1, 0.1];
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [...triangle(0, 1), ...triangle(0, 1.6), ...triangle(0.1, 1.6)],
      3,
    ),
  );
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(Array(27).fill(0.577), 3));
  geometry.setAttribute(
    "skinIndex",
    new THREE.Uint16BufferAttribute(
      [0, 0, 0, 1, 1, 1, 2, 2, 2].flatMap((j) => [j, 0, 0, 0]),
      4,
    ),
  );
  geometry.setAttribute(
    "skinWeight",
    new THREE.Float32BufferAttribute(Array(9).fill([1, 0, 0, 0]).flat(), 4),
  );
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial());
  mesh.bind(new THREE.Skeleton(bones));
  root.add(mesh);
  return root;
}

const monster = (id: number, extra: object = {}) => ({
  id,
  definition: "monster.skirmisher",
  roomId: 1,
  position: [0, 50, 0],
  alive: true,
  behavior: "pursuing",
  targetPlayerId: 1,
  action: null,
  reaction: null,
  guard: null,
  guardPoints: 0,
  ...extra,
});
const snapshot = (tick: number, monsters: object[], player = [300, 50, 0]) =>
  ({
    tick,
    worldUnitsPerMeter: 100,
    rooms: [{ id: 1, minX: -400, maxX: 400, minZ: -400, maxZ: 400 }],
    players: [{ id: 1, alive: true, position: player }],
    monsters,
  }) as never;

function fixture() {
  const figure = fakeFigure();
  const layer = createMonsterLayer({
    figures: MONSTER_BUNDLE.figures as never,
    getAsset: () => figure.asset as never,
    tickHz: 60,
  });
  return { ...figure, layer };
}

test("every monster definition of the game has a figure of its own", () => {
  const definitions = content.monsters.map(({ id }) => id).sort();
  expect(Object.keys(MONSTER_BUNDLE.figures).sort()).toEqual(definitions);
  const keys = Object.values(MONSTER_BUNDLE.figures).map(({ key }) => key);
  expect(new Set(keys).size).toBe(keys.length);
});

test("a figure walks at its own speed, turns to its target and stands on the floor", () => {
  const { layer, created } = fixture();
  let x = 0;
  layer.sync(snapshot(0, [monster(1)]));
  for (let tick = 1; tick <= 60; tick += 1) {
    x += 6;
    layer.sync(snapshot(tick, [monster(1, { position: [x, 50, 0] })], [2000, 50, 0]));
  }
  // 6 units a tick are 3.6 m/s: the run clip, played as fast as the figure goes.
  const [figure] = created;
  expect(figure.clip).toBe("run");
  expect(figure.root.position.toArray()).toEqual([3.6, 0, 0]);
  expect(Math.sin(figure.root.rotation.y)).toBeCloseTo(1, 3);
});

test("the blow lands on the tick the strike opens, however long the wind-up", () => {
  const contact = MONSTER_BUNDLE.figures["monster.skirmisher"].animation.actions.attack.windup.to;
  for (const windup of [10, 24]) {
    const { layer, created } = fixture();
    layer.sync(snapshot(0, [monster(1)]));
    for (let left = windup; left > 0; left -= 1) {
      const action = { phase: "windup", ticksRemaining: left, targetPlayerId: 1 };
      layer.sync(snapshot(1 + windup - left, [monster(1, { action })]));
      expect(created[0].time).toBeLessThan(contact);
    }
    const action = { phase: "active", ticksRemaining: 1, targetPlayerId: 1 };
    layer.sync(snapshot(1 + windup, [monster(1, { action })]));
    expect(created[0].clip).toBe("attack");
    expect(created[0].time).toBeCloseTo(contact, 6);
  }
});

test("stagger, a raised shield and a blow on it each show", () => {
  const { layer, created } = fixture();
  const knight = (extra: object) => monster(1, { definition: "monster.defender", ...extra });
  layer.sync(snapshot(0, [knight({})]));
  layer.sync(snapshot(1, [knight({ guard: { phase: "raised" }, guardPoints: 100 })]));
  expect(created[0].clip).toBe("guard");
  layer.sync(snapshot(2, [knight({ guard: { phase: "raised" }, guardPoints: 80 })]));
  expect(created[0].clip).toBe("block");
  layer.sync(snapshot(3, [knight({ reaction: { kind: "stagger", ticksRemaining: 8 } })]));
  expect(created[0].clip).toBe("stagger");
});

test("a defeated skeleton falls apart, its parts come to rest in the room and go", () => {
  const { layer, created } = fixture();
  layer.sync(snapshot(0, [monster(1)]));
  const dead = [monster(1, { alive: false })];
  const { roots } = layer.sync(snapshot(1, dead));
  const debris = roots[0] as THREE.Group;
  expect(created[0].disposed).toBe(true);
  // The pelvis and the head; what hung on the head stayed with it.
  expect(debris.children).toHaveLength(2);
  for (let tick = 2; tick < 400; tick += 1) layer.sync(snapshot(tick, dead));
  for (const piece of debris.children) {
    expect(piece.position.y).toBeGreaterThan(0);
    expect(piece.position.y).toBeLessThan(0.15);
    expect(Math.abs(piece.position.x)).toBeLessThan(4);
    expect(Math.abs(piece.position.z)).toBeLessThan(4);
  }
  for (let tick = 400; tick < 700; tick += 1) layer.sync(snapshot(tick, dead));
  expect(debris.children).toHaveLength(0);
  // One that was dead when first seen leaves nothing behind.
  const later = fixture();
  expect((later.layer.sync(snapshot(5, dead)).roots[0] as THREE.Group).children).toHaveLength(0);
  expect(later.created).toHaveLength(0);
});

test("a corpse lies, then sinks away, and rises when the run starts over", () => {
  const { layer, created } = fixture();
  const hulk = (extra: object) => monster(1, { definition: "monster.brute", ...extra });
  layer.sync(snapshot(0, [hulk({})]));
  for (let tick = 1; tick <= 540; tick += 1) layer.sync(snapshot(tick, [hulk({ alive: false })]));
  expect(created[0].clip).toBe("death");
  expect(created[0].root.position.y).toBe(0);
  for (let tick = 541; tick <= 720; tick += 1) layer.sync(snapshot(tick, [hulk({ alive: false })]));
  expect(created[0].disposed).toBe(true);
  layer.sync(snapshot(0, [hulk({})]));
  expect(created[1].clip).toBe("idle");
});

test("debris stays bounded and cuts a figure once per loose joint", () => {
  const debris = createBoneDebris();
  const figure = skeletonMesh();
  const mesh = figure.children.find((child) => (child as THREE.SkinnedMesh).isSkinnedMesh);
  expect(splitByJoint(mesh as THREE.SkinnedMesh).map(({ joint }) => joint)).toEqual([0, 1]);
  for (let seed = 0; seed < MAX_PIECES; seed += 1)
    debris.shatter(figure, { seed, push: [1, 0], floor: 0, bounds: null });
  expect(debris.count()).toBe(MAX_PIECES);
  debris.dispose();
  expect(debris.root.children).toHaveLength(0);
});
