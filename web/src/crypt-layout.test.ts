// The crypt is laid out from the authority's boxes: what a player touches is where the collider is, no wall has a hole,
// and the same dungeon always looks the same.
import { expect, test } from "bun:test";
import { BLOCKS, fillRun, dice, layCrypt, type Placement } from "./crypt-layout.ts";

const wall = (id: number, x: number, z: number, halfX: number, halfZ: number) => ({
  id,
  kind: "wall",
  position: [x, 50, z],
  halfExtents: [halfX, 100, halfZ],
});
// Two rooms side by side, 12 by 8 m, as arpg-core lays them: outer walls, and a partition with a door in it.
const dungeon = {
  scale: 100,
  rooms: [
    { id: 1, minX: -575, maxX: -25, minZ: -375, maxZ: 375 },
    { id: 2, minX: 25, maxX: 575, minZ: -375, maxZ: 375 },
  ],
  doors: [{ id: 7, position: [0, 50, 100], halfExtents: [25, 100, 90] }],
  statics: [
    wall(1, 0, -400, 600, 25),
    wall(2, 0, 400, 600, 25),
    wall(3, -600, 0, 25, 400),
    wall(4, 600, 0, 25, 400),
    wall(5, 0, -182.5, 25, 192.5),
    wall(6, 0, 282.5, 25, 92.5),
  ],
};
const NOMINAL: Record<string, number> = { ...BLOCKS, niche: 1.4, post: 0.5 };

// Where a wall piece starts and ends along its wall.
const span = ({ piece, position, scale }: Placement, alongX: boolean) => {
  const middle = alongX ? position[0] : position[2];
  const half = (NOMINAL[piece]! * scale[0]) / 2;
  return [middle - half, middle + half] as const;
};

test("every course of every wall is closed from end to end by blocks, niches and posts", () => {
  const { barriers } = layCrypt(dungeon);
  const posts = barriers.filter(({ key }) => key.startsWith("post:"));
  for (const box of dungeon.statics) {
    const alongX = box.halfExtents[0]! > box.halfExtents[2]!;
    const [long, across] = alongX ? [0, 2] : [2, 0];
    const own = barriers.find(({ key }) => key === `wall:${box.id}`)!.placements;
    const standing = posts
      .flatMap(({ placements }) => placements)
      .filter(
        ({ piece, position }) =>
          piece === "post" && Math.abs(position[across]! - box.position[across]! / 100) < 0.01,
      );
    for (const course of [0, 0.5, 1, 1.5]) {
      const spans = [
        ...own.filter(
          ({ piece, position }) =>
            (piece in BLOCKS && Math.abs(position[1] - course) < 0.01) ||
            (piece === "niche" && (course === 0.5 || course === 1)),
        ),
        ...standing,
      ]
        .map((placement) => span(placement, alongX))
        .sort((a, b) => a[0] - b[0]);
      const [from, to] = [-1, 1].map(
        (side) => (box.position[long]! + side * box.halfExtents[long]!) / 100,
      );
      let reached = from!;
      for (const [start, end] of spans) {
        if (end <= from! || start >= to!) continue;
        expect(start).toBeLessThan(reached + 0.01);
        reached = Math.max(reached, end);
      }
      expect(reached).toBeGreaterThan(to! - 0.01);
    }
  }
});

test("wall stones keep their collider's faces and their own shape", () => {
  const { barriers } = layCrypt(dungeon);
  for (const box of dungeon.statics) {
    const across = box.halfExtents[0]! > box.halfExtents[2]! ? 2 : 0;
    const own = barriers.find(({ key }) => key === `wall:${box.id}`)!.placements;
    for (const placement of own.filter(({ piece }) => piece in BLOCKS || piece === "niche")) {
      expect(placement.position[across]).toBeCloseTo(box.position[across]! / 100, 6);
      // Half a metre deep, as the kit's blocks are.
      expect(placement.scale[2]).toBeCloseTo(1, 6);
      expect(placement.scale[0]).toBeGreaterThan(0.8);
      expect(placement.scale[0]).toBeLessThan(1.25);
    }
  }
});

test("a doorway stays open between two burning posts, with its gate in the middle", () => {
  const { barriers, gates, flames } = layCrypt(dungeon);
  expect(gates).toEqual([{ door: 7, position: [0, 0, 1], yaw: Math.PI / 2 }]);
  const [near, far] = [0.1, 1.9];
  for (const { placements } of barriers)
    for (const { piece, position, scale } of placements) {
      if (!(piece in BLOCKS) || Math.abs(position[0]) > 0.2) continue;
      const half = (NOMINAL[piece]! * scale[0]) / 2;
      expect(position[2] + half <= near + 1e-6 || position[2] - half >= far - 1e-6).toBe(true);
    }
  const fires = flames.filter(({ light, position }) => light > 0 && position[1] > 2);
  expect(fires.map(({ position }) => position[2].toFixed(2)).sort()).toEqual(["-0.15", "2.15"]);
});

test("what hangs on a wall hangs where the camera looks, and litter lies at its foot", () => {
  const { barriers } = layCrypt(dungeon);
  const pieces = barriers.flatMap(({ key, placements }) =>
    placements.map((placement) => ({ key, ...placement })),
  );
  const torches = pieces.filter(({ piece }) => piece === "torch");
  expect(torches.length).toBeGreaterThan(1);
  for (const { position } of torches) {
    // On a face towards +X or +Z and inside the crypt.
    expect(position[0]).toBeGreaterThan(-5.76);
    expect(position[0]).toBeLessThan(5.76);
    expect(position[2]).toBeLessThan(3.76);
    expect(position[1]).toBeGreaterThan(1);
  }
  // A body is 30 cm from its middle to its side, so nobody stands on the litter.
  for (const { position } of pieces.filter(({ piece }) => /bones|rubble|candles/.test(piece)))
    expect(
      Math.min(position[2] + 3.75, Math.abs(position[0] + 5.75), Math.abs(position[0] - 0.25)),
    ).toBeLessThan(0.3);
});

test("the same dungeon is laid the same way again, another one is not", () => {
  expect(layCrypt(dungeon)).toEqual(layCrypt(structuredClone(dungeon)));
  const other = structuredClone(dungeon);
  other.statics[0]!.id = 99;
  expect(layCrypt(other)).not.toEqual(layCrypt(dungeon));
});

test("the floor covers the rooms and lies at the ground", () => {
  const { floor } = layCrypt(dungeon);
  const area = floor.reduce((sum, { scale }) => sum + 4 * scale[0] * scale[2], 0);
  expect(area).toBeCloseTo(12 * 8, 6);
  expect(floor.every(({ position }) => position[1] === 0)).toBe(true);
  expect(floor.every(({ scale }) => scale.every((size) => size > 0.85 && size < 1.15))).toBe(true);
});

test("platforms, steps and ramps are paved exactly where the player walks", () => {
  const box = (id: number, kind: string, position: number[], halfExtents: number[]) => ({
    id,
    kind,
    position,
    halfExtents,
  });
  const { barriers } = layCrypt({
    scale: 100,
    rooms: [],
    doors: [],
    statics: [
      box(1, "platform", [260, 30, 0], [100, 30, 100]),
      box(2, "step", [0, 10, 0], [60, 10, 20]),
      box(3, "ramp", [500, 30, 190], [40, 30, 90]),
    ],
  });
  const slabs = (key: string) =>
    barriers
      .find((barrier) => barrier.key === key)!
      .placements.filter(({ piece }) => piece.startsWith("slab"));
  for (const [key, top] of [
    ["box:1", 0.6],
    ["box:2", 0.2],
  ] as const)
    for (const { position, scale } of slabs(key))
      expect(position[1] + 0.15 * scale[1]).toBeCloseTo(top, 6);
  for (const { position, scale, tilt } of slabs("box:3")) {
    // The upper face's middle lies on the slope from the foot at +Z to the top at -Z.
    const thick = 0.15 * scale[1];
    const [y, z] = [position[1] + thick * Math.cos(tilt!), position[2] + thick * Math.sin(tilt!)];
    expect(y).toBeCloseTo((0.6 * (2.8 - z)) / 1.8, 6);
  }
});

test("a run is filled exactly, however long it is", () => {
  for (let length = 0.5; length < 12; length += 0.37) {
    const run = fillRun(length, BLOCKS, dice(`run ${length}`), 0.9);
    expect(run.reduce((sum, stone) => sum + stone.length, 0)).toBeCloseTo(length, 6);
    if (length > 2) for (const { stretch } of run) expect(Math.abs(stretch - 1)).toBeLessThan(0.15);
  }
});
