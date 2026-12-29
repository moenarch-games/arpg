// Lays the crypt out from the authority's own boxes: which stone of the kit stands where. Pure and the same
// every time, so nothing about the look is stored or sent. Walls are laid from blocks inside
// their collider, so what the player walks into is what stands there; only what is out of reach (copings, fire bowls)
// or too low to matter leaves it.
//
// Everything here is in metres. A piece's front looks along +Z; `yaw` turns it about +Y.

export interface StaticBox {
  id: number;
  kind: string;
  position: number[];
  halfExtents: number[];
}
export interface RoomBox {
  id: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}
export interface DoorBox {
  id: number;
  position: number[];
  halfExtents: number[];
}

export interface Placement {
  piece: string;
  position: [number, number, number];
  yaw: number;
  scale: [number, number, number];
  /** Brightness of this stone among its neighbours. */
  shade: number;
  /** Tilt about its own X, for paving on a slope. */
  tilt?: number;
  /**
   * How it goes when its wall is cut down: `stay`, `sink` with the courses above the first, or
   * `hide` (what hangs on the wall or stands on it).
   */
  cut: "stay" | "sink" | "hide";
}
/** A wall, post or door frame that is cut down as one when it hides a fight. */
export interface Barrier {
  key: string;
  box: { position: number[]; halfExtents: number[] };
  placements: Placement[];
}
export interface Flame {
  barrier: string | null;
  position: [number, number, number];
  size: number;
  /** Candela-like strength of the light it gives; candles only burn. */
  light: number;
}
export interface CryptLayout {
  floor: Placement[];
  barriers: Barrier[];
  flames: Flame[];
  gates: { door: number; position: [number, number, number]; yaw: number }[];
}

const COURSE = 0.5;
const COURSES = 4;
const HALF_WALL = 0.25;
const WALL_TOP = COURSE * COURSES;
export const BLOCKS: Readonly<Record<string, number>> = {
  "block-a": 0.9,
  "block-b": 0.9,
  "block-c": 0.7,
  "block-d": 0.7,
  "block-e": 0.5,
  "block-f": 0.5,
};
const CAPS: Readonly<Record<string, number>> = { "cap-a": 0.9, "cap-b": 0.65 };
const NICHE = 1.4;
const TORCH_HEIGHT = 1.32;
const EVERY_TORCH = 6.5;

/** The same numbers for the same key. */
export function dice(key: string) {
  let state = 2166136261;
  for (const letter of key) state = Math.imul(state ^ letter.charCodeAt(0), 16777619);
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822519) ^ Math.imul(state, 3266489917);
    return ((state ^= state >>> 16) >>> 0) / 4294967296;
  };
}

/** Pieces of the given lengths that together are `length` long, each stretched by less than a seventh. */
export function fillRun(
  length: number,
  lengths: Readonly<Record<string, number>>,
  next: () => number,
  first?: number,
): { piece: string; at: number; length: number; stretch: number }[] {
  const names = Object.keys(lengths);
  const shortest = Math.min(...Object.values(lengths));
  const pick = (most: number) => {
    const fitting = names.filter((name) => lengths[name]! <= most + 1e-6);
    return fitting[Math.floor(next() * fitting.length)];
  };
  const chosen: string[] = [];
  let sum = 0;
  if (first !== undefined && first < length - shortest) {
    const start = names.filter((name) => lengths[name] === first);
    chosen.push(start[Math.floor(next() * start.length)]!);
    sum = first;
  }
  // The rest is stretched over all of them.
  while (length - sum > shortest / 2 || chosen.length === 0) {
    const name = pick(Math.max(shortest, length - sum + shortest / 2)) ?? names[0]!;
    chosen.push(name);
    sum += lengths[name]!;
  }
  const stretch = length / sum;
  let at = 0;
  return chosen.map((piece) => {
    const own = lengths[piece]! * stretch;
    const placed = { piece, at: at + own / 2, length: own, stretch };
    at += own;
    return placed;
  });
}

/** `[from, to]` without the parts the holes cover. */
function without(
  [from, to]: readonly [number, number],
  holes: readonly (readonly [number, number])[],
) {
  let runs: [number, number][] = [[from, to]];
  for (const [low, high] of holes)
    runs = runs.flatMap(([a, b]): [number, number][] =>
      high <= a || low >= b
        ? [[a, b]]
        : [[a, Math.min(b, low)] as [number, number], [Math.max(a, high), b] as [number, number]],
    );
  return runs.filter(([a, b]) => b - a > 0.02);
}

export function layCrypt(source: {
  scale: number;
  rooms: readonly RoomBox[];
  doors: readonly DoorBox[];
  statics: readonly StaticBox[];
}): CryptLayout {
  const { scale } = source;
  const metres = ({ position, halfExtents }: { position: number[]; halfExtents: number[] }) => ({
    at: position.map((value) => value / scale),
    half: halfExtents.map((value) => value / scale),
  });
  const walls = source.statics
    .filter(({ kind }) => kind === "wall")
    .map((box) => {
      const { at, half } = metres(box);
      const alongX = half[0]! >= half[2]!;
      return { box, at, half, alongX };
    });
  const barriers: Barrier[] = [];
  const flames: Flame[] = [];
  const gates: CryptLayout["gates"] = [];

  // Posts stand where walls meet and at every doorway's sides, each inside a wall's end.
  const posts = new Map<string, { x: number; z: number; fire: boolean }>();
  const post = (x: number, z: number, fire: boolean) => {
    const key = `${x.toFixed(2)}:${z.toFixed(2)}`;
    posts.set(key, { x, z, fire: fire || (posts.get(key)?.fire ?? false) });
  };
  for (const a of walls.filter(({ alongX }) => alongX))
    for (const b of walls.filter(({ alongX }) => !alongX)) {
      const meets =
        Math.abs(a.at[0]! - b.at[0]!) < a.half[0]! + b.half[0]! + 0.01 &&
        Math.abs(a.at[2]! - b.at[2]!) < a.half[2]! + b.half[2]! + 0.01;
      const corner =
        Math.abs(Math.abs(a.at[0]! - b.at[0]!) - a.half[0]!) < 0.3 &&
        Math.abs(Math.abs(a.at[2]! - b.at[2]!) - b.half[2]!) < 0.3;
      if (meets && corner) post(b.at[0]!, a.at[2]!, false);
    }
  // Where four rooms meet the walls leave a hole as wide as they are thick.
  for (const room of source.rooms)
    for (const across of source.rooms) {
      const x = across.minX - room.maxX;
      const z = across.minZ - room.maxZ;
      if (x > 0 && z > 0 && x <= scale && z <= scale)
        post((room.maxX + across.minX) / 2 / scale, (room.maxZ + across.minZ) / 2 / scale, false);
    }
  for (const door of source.doors) {
    const { at, half } = metres(door);
    const alongX = half[0]! >= half[2]!;
    const wide = alongX ? half[0]! : half[2]!;
    for (const side of [-1, 1])
      post(
        at[0]! + (alongX ? side * (wide + HALF_WALL) : 0),
        at[2]! + (alongX ? 0 : side * (wide + HALF_WALL)),
        true,
      );
    gates.push({ door: door.id, position: [at[0]!, 0, at[2]!], yaw: alongX ? 0 : Math.PI / 2 });
  }
  for (const [key, { x, z, fire }] of posts) {
    const next = dice(`post:${key}`);
    const stands: Placement[] = [
      {
        piece: "post",
        position: [x, 0, z],
        yaw: (Math.floor(next() * 4) * Math.PI) / 2,
        scale: [1, 1, 1],
        shade: 0.92 + next() * 0.16,
        cut: "sink",
      },
    ];
    if (fire) {
      stands.push({
        piece: "bowl",
        position: [x, 2.2, z],
        yaw: next() * Math.PI,
        scale: [1, 1, 1],
        shade: 1,
        cut: "hide",
      });
      flames.push({ barrier: `post:${key}`, position: [x, 2.42, z], size: 0.62, light: 1 });
    }
    barriers.push({
      key: `post:${key}`,
      box: { position: [x, 1, z], halfExtents: [HALF_WALL, 1, HALF_WALL] },
      placements: stands,
    });
  }

  const inside = (x: number, z: number) =>
    source.rooms.some(
      (room) =>
        x * scale > room.minX &&
        x * scale < room.maxX &&
        z * scale > room.minZ &&
        z * scale < room.maxZ,
    );

  for (const { box, at, half, alongX } of walls) {
    const next = dice(`wall:${box.id}`);
    const [long, thick] = alongX ? [half[0]!, half[2]!] : [half[2]!, half[0]!];
    const centre = alongX ? at[0]! : at[2]!;
    const line = alongX ? at[2]! : at[0]!;
    const place = (along: number, y: number, out = 0): [number, number, number] =>
      alongX ? [along, y, line + out] : [line + out, y, along];
    // A wall along Z shows its front to +X.
    const yaw = alongX ? 0 : Math.PI / 2;
    const stands: Placement[] = [];
    const holes = [...posts.values()]
      .filter(({ x, z }) => Math.abs((alongX ? z : x) - line) < 0.05)
      .map(({ x, z }): [number, number] => {
        const along = alongX ? x : z;
        return [along - HALF_WALL, along + HALF_WALL];
      });
    for (const [from, to] of without([centre - long, centre + long], holes)) {
      const length = to - from;
      const middle = (from + to) / 2;
      // Only the side the camera sees is dressed, and only inside the crypt.
      const seen = inside(
        ...(place(middle, 0, thick + 0.3).filter((_, i) => i !== 1) as [number, number]),
      );
      const niches: number[] = [];
      const torches: number[] = [];
      if (seen && length > 3) {
        const spots = Math.max(1, Math.round(length / EVERY_TORCH));
        for (let spot = 0; spot < spots; spot += 1) {
          const along = from + (length * (spot + 0.5)) / spots;
          torches.push(along);
          for (const side of [-1, 1]) {
            const nicheAt = along + side * (1.3 + next() * 0.5);
            const clear =
              nicheAt - NICHE / 2 > from + 0.4 &&
              nicheAt + NICHE / 2 < to - 0.4 &&
              niches.every((other) => Math.abs(other - nicheAt) > NICHE + 0.5);
            if (clear && next() < 0.55) niches.push(nicheAt);
          }
        }
      }
      const gaps = niches.map((along): [number, number] => [along - NICHE / 2, along + NICHE / 2]);
      for (let course = 0; course < COURSES; course += 1) {
        const open = course === 1 || course === 2 ? gaps : [];
        for (const [a, b] of without([from, to], open))
          for (const { piece, at: along, stretch } of fillRun(
            b - a,
            BLOCKS,
            next,
            course % 2 ? 0.5 : 0.9,
          ))
            stands.push({
              piece,
              position: place(a + along, course * COURSE),
              yaw: yaw + (next() < 0.5 ? 0 : Math.PI),
              scale: [stretch, 1, thick / HALF_WALL],
              shade: 0.72 + next() * 0.3,
              cut: course === 0 ? "stay" : "sink",
            });
      }
      for (const { piece, at: along, stretch } of fillRun(length, CAPS, next))
        stands.push({
          piece,
          position: place(from + along, WALL_TOP),
          yaw: yaw + (next() < 0.5 ? 0 : Math.PI),
          scale: [stretch, 1, thick / HALF_WALL],
          shade: 0.9 + next() * 0.25,
          cut: "hide",
        });
      for (const along of niches) {
        stands.push({
          piece: "niche",
          position: place(along, COURSE),
          yaw,
          scale: [1, 1, thick / HALF_WALL],
          shade: 0.95 + next() * 0.1,
          cut: "sink",
        });
        // The niche's candle, on the front's right.
        const right = alongX ? 0.34 : -0.34;
        const position = place(along + right, COURSE + 0.31, thick - 0.12);
        flames.push({ barrier: `wall:${box.id}`, position, size: 0.09, light: 0 });
      }
      for (const along of torches) {
        stands.push({
          piece: "torch",
          position: place(along, TORCH_HEIGHT, thick),
          yaw,
          scale: [1, 1, 1],
          shade: 1,
          cut: "hide",
        });
        const position = place(along, TORCH_HEIGHT + 0.31, thick + 0.175);
        flames.push({ barrier: `wall:${box.id}`, position, size: 0.4, light: 0.8 });
      }
      // What time left at the wall's foot, where nobody can stand.
      if (seen)
        for (let along = from + 1.4; along < to - 1.4; along += 1.6 + next() * 3) {
          const roll = next();
          const piece =
            roll < 0.34 ? "rubble" : roll < 0.6 ? "bones-a" : roll < 0.8 ? "bones-b" : "candles";
          stands.push({
            piece,
            position: place(along, 0, thick + 0.17),
            yaw: yaw + (next() - 0.5) * 0.7,
            scale: [1, 1, 1],
            shade: 0.9 + next() * 0.2,
            cut: "stay",
          });
          if (piece === "candles")
            flames.push({
              barrier: null,
              position: place(along, 0.25, thick + 0.17),
              size: 0.1,
              light: 0,
            });
        }
    }
    barriers.push({
      key: `wall:${box.id}`,
      // As tall as it is drawn, which is what hides somebody.
      box: { position: [at[0]!, 1.05, at[2]!], halfExtents: [half[0]!, 1.05, half[2]!] },
      placements: stands,
    });
  }

  for (const gate of gates)
    barriers.push({
      key: `threshold:${gate.door}`,
      box: { position: gate.position, halfExtents: [0, 0, 0] },
      placements: [{ piece: "threshold", ...gate, scale: [1, 1, 1], shade: 1, cut: "stay" }],
    });

  // Everything else that stands: boxes of stone, paved where somebody walks on them.
  for (const box of source.statics) {
    if (["wall", "door", "crate"].includes(box.kind)) continue;
    const { at, half } = metres(box);
    barriers.push({
      key: `box:${box.id}`,
      box: { position: at, halfExtents: half },
      placements:
        box.kind === "ramp"
          ? paveRamp(box.id, at, half)
          : box.kind === "pillar"
            ? // A pillar stands on the floor, however deep its box goes.
              stoneBox(box.id, [at[0]!, half[1]!, at[2]!], half, false)
            : stoneBox(box.id, at, half, true),
    });
  }

  return { floor: layFloor(source.rooms, scale), barriers, flames, gates };
}

/** Two-metre squares of slabs under every room and the walls between them. */
function layFloor(rooms: readonly RoomBox[], scale: number): Placement[] {
  if (!rooms.length) return [];
  const low = [Math.min(...rooms.map((r) => r.minX)), Math.min(...rooms.map((r) => r.minZ))];
  const high = [Math.max(...rooms.map((r) => r.maxX)), Math.max(...rooms.map((r) => r.maxZ))];
  const from = low.map((value) => value / scale - HALF_WALL);
  const size = high.map((value, axis) => value / scale + HALF_WALL - from[axis]!);
  const [columns, rows] = size.map((length) => Math.max(1, Math.round(length / 2)));
  const next = dice(`floor:${columns}:${rows}`);
  const tiles: Placement[] = [];
  for (let row = 0; row < rows!; row += 1)
    for (let column = 0; column < columns!; column += 1) {
      const roll = next();
      const piece =
        roll < 0.05 ? "floor-grave" : roll < 0.38 ? "floor-a" : roll < 0.7 ? "floor-b" : "floor-c";
      const turn = Math.floor(next() * 4);
      const [x, z] = [size[0]! / columns! / 2, size[1]! / rows! / 2];
      tiles.push({
        piece,
        position: [from[0]! + (column * 2 + 1) * x, 0, from[1]! + (row * 2 + 1) * z],
        yaw: (turn * Math.PI) / 2,
        scale: turn % 2 ? [z, 1, x] : [x, 1, z],
        shade: 0.6 + next() * 0.17,
        cut: "stay",
      });
    }
  return tiles;
}

/** A box of blocks; `paved` puts slabs on top, whose upper face is the box's. */
function stoneBox(
  id: number,
  at: readonly number[],
  half: readonly number[],
  paved: boolean,
): Placement[] {
  const next = dice(`box:${id}`);
  const stands: Placement[] = [];
  const [width, height, depth] = half.map((value) => value * 2) as [number, number, number];
  const bottom = at[1]! - half[1]!;
  const paving = paved ? Math.min(0.15, height) : 0;
  const body = height - paving;
  if (body > 0.02) {
    const courses = Math.max(1, Math.round(body / COURSE));
    const alongX = width >= depth;
    const [long, across] = alongX ? [width, depth] : [depth, width];
    const rows = Math.max(1, Math.round(across / (HALF_WALL * 2)));
    for (let course = 0; course < courses; course += 1)
      for (let row = 0; row < rows; row += 1) {
        const out = -across / 2 + (across * (row + 0.5)) / rows;
        for (const { piece, at: along, stretch } of fillRun(
          long,
          BLOCKS,
          next,
          (course + row) % 2 ? 0.5 : 0.9,
        )) {
          const way = along - long / 2;
          stands.push({
            piece,
            position: [
              at[0]! + (alongX ? way : out),
              bottom + (body * course) / courses,
              at[2]! + (alongX ? out : way),
            ],
            yaw: alongX ? 0 : Math.PI / 2,
            scale: [stretch, body / courses / COURSE, across / rows / (HALF_WALL * 2)],
            shade: 0.82 + next() * 0.3,
            cut: "stay",
          });
        }
      }
  }
  if (paved) {
    const [columns, rows] = [width, depth].map((length) => Math.max(1, Math.round(length / 0.65)));
    for (let column = 0; column < columns!; column += 1)
      for (let row = 0; row < rows!; row += 1)
        stands.push({
          piece: next() < 0.5 ? "slab-a" : "slab-b",
          position: [
            at[0]! - half[0]! + (width * (column + 0.5)) / columns!,
            bottom + body,
            at[2]! - half[2]! + (depth * (row + 0.5)) / rows!,
          ],
          yaw: 0,
          scale: [width / columns! / 0.65, paving / 0.15, depth / rows! / 0.65],
          shade: 0.95 + next() * 0.3,
          cut: "stay",
        });
  }
  return stands;
}

/** Slabs up a ramp: its top at -Z, their upper faces on the slope the player walks. */
function paveRamp(id: number, at: readonly number[], half: readonly number[]): Placement[] {
  const next = dice(`ramp:${id}`);
  const [width, height, depth] = half.map((value) => value * 2) as [number, number, number];
  const slope = Math.hypot(height, depth);
  const tilt = Math.atan2(height, depth);
  const rows = Math.max(1, Math.round(slope / 0.65));
  const columns = Math.max(1, Math.round(width / 0.65));
  const thick = 0.1;
  const stands: Placement[] = [];
  for (let row = 0; row < rows; row += 1)
    for (let column = 0; column < columns; column += 1) {
      const up = (row + 0.5) / rows;
      stands.push({
        piece: next() < 0.5 ? "slab-a" : "slab-b",
        position: [
          at[0]! - half[0]! + (width * (column + 0.5)) / columns,
          at[1]! - half[1]! + height * up - thick * Math.cos(tilt),
          at[2]! + half[2]! - depth * up - thick * Math.sin(tilt),
        ],
        yaw: 0,
        tilt,
        scale: [width / columns / 0.65, thick / 0.15, slope / rows / 0.65],
        shade: 0.95 + next() * 0.3,
        cut: "stay",
      });
    }
  return stands;
}
