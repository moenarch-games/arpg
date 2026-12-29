// Acceptance contract for the scene frame honouring presentation effects (#61, first slice).
//
// `buildFrame` moves unchanged out of `main.tsx` into `web/src/scene-frame.ts` (a structural
// commit of its own), so it can be tested without mounting the app. It gains one trailing
// parameter:
//
//   buildFrame(snapshot, focusPlayerId, width, height, accent = "#d6b45f",
//              effects = FULL_EFFECTS) => { camera, nodes }
//
// `effects` comes from `resolvePresentationEffects` (presentation-effects.js). Every colour
// for an action phase, reaction, guard look, monster behaviour and strike telegraph comes
// from `effects.palette`; what stands over a staggered monster's head (its health and behaviour) is
// lifted by `effects.staggerLift`. Nothing else in the frame (positions, camera, node ids, which nodes
// exist) depends on `effects`, and the authoritative snapshot is never modified.
import { expect, test } from "bun:test";
import { buildFrame } from "./scene-frame.ts";
import { incomingThreat, incomingThreatText } from "./snapshot-views.jsx";
import { FULL_EFFECTS, resolvePresentationEffects } from "./presentation-effects.js";

const reduced = resolvePresentationEffects(
  {
    graphics: { shadows: true, pixelRatioLimit: 2 },
    accessibility: { motion: "reduced", reducedFlashes: true, textScale: 1.5 },
  },
  { prefersReducedMotion: false },
);

const player = (id, extra = {}) => ({
  id,
  position: [id * 200, 0, 0],
  facing: [1, 0],
  alive: true,
  weapon: "swordAndShield",
  action: null,
  reaction: null,
  guard: null,
  lockedMonsterId: null,
  ...extra,
});

const monster = (id, extra = {}) => ({
  id,
  position: [id * 300, 0, 400],
  alive: true,
  behavior: "pursuing",
  action: null,
  reaction: null,
  guard: null,
  targetPlayerId: 1,
  ...extra,
});

function snapshot() {
  return {
    tick: 12,
    worldUnitsPerMeter: 100,
    rooms: [],
    staticColliders: [],
    chests: [],
    arrows: [],
    groundLoot: [],
    players: [
      player(1, { action: { kind: "primaryAttack", phase: "active", facing: [1, 0] } }),
      player(2, { guard: { phase: "raised" }, reaction: { kind: "blocked" } }),
      player(3, { action: { kind: "primaryAttack", phase: "windup", facing: [1, 0] } }),
      player(4, { reaction: { kind: "hurt" } }),
    ],
    monsters: [
      monster(1, { reaction: { kind: "stagger" } }),
      monster(2, {
        action: { phase: "active", delivery: "strike", range: 150, targetPlayerId: 1 },
      }),
      monster(3, {
        action: { phase: "windup", delivery: "strike", range: 150, targetPlayerId: 1 },
      }),
      monster(4, { behavior: "searching" }),
    ],
  };
}

const node = (frame, id) => {
  const found = frame.nodes.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`missing node ${id}`);
  return found;
};

function looks(effects) {
  const frame = buildFrame(snapshot(), 1, 800, 600, "#d6b45f", effects);
  return {
    frame,
    activePlayer: node(frame, "player-1").color,
    blockedShield: node(frame, "player-2").color,
    playerShieldBoard: frame.nodes.some((candidate) => candidate.id.startsWith("player-shield-")),
    windupPlayer: node(frame, "player-3").color,
    hurtPlayer: node(frame, "player-4").color,
    staggerMonster: node(frame, "monster-1").color,
    staggerHeight:
      node(frame, "monster-1-behavior").transform.translation[1] -
      node(frame, "monster-3-behavior").transform.translation[1],
    activeMonster: node(frame, "monster-2").color,
    activeTelegraph: node(frame, "monster-2-telegraph-0").color,
    windupMonster: node(frame, "monster-3").color,
    windupTelegraph: node(frame, "monster-3-telegraph-0").color,
    searchingMonster: node(frame, "monster-4").color,
  };
}

test("default effects draw exactly what main draws today", () => {
  const implicit = buildFrame(snapshot(), 1, 800, 600, "#d6b45f");
  const explicit = looks(FULL_EFFECTS);
  expect(explicit.frame).toEqual(implicit);
  expect(explicit).toMatchObject({
    activePlayer: "#fff0a3",
    blockedShield: "#e8f4ff",
    playerShieldBoard: false,
    windupPlayer: "#e3a45d",
    hurtPlayer: "#e05a4f",
    staggerMonster: "#e8a25d",
    staggerHeight: expect.closeTo(0.08, 6),
    activeMonster: "#ff6a4f",
    activeTelegraph: "#f06a4e",
    windupMonster: "#c85b46",
    windupTelegraph: "#824239",
    searchingMonster: "#8a6a3c",
  });
});

test("reduced effects draw from the reduced palette and without the stagger hop", () => {
  const palette = reduced.palette;
  expect(looks(reduced)).toMatchObject({
    activePlayer: palette.playerActive,
    blockedShield: palette.shieldBlocked,
    windupPlayer: palette.playerWindup,
    hurtPlayer: palette.playerHurt,
    staggerMonster: palette.monsterStagger,
    staggerHeight: expect.closeTo(0, 6),
    activeMonster: palette.monsterActive,
    activeTelegraph: palette.telegraphActive,
    windupMonster: palette.monsterWindup,
    windupTelegraph: palette.telegraphWindup,
    searchingMonster: palette.monsterBehavior.searching,
  });
  expect(looks(reduced).activePlayer).not.toBe("#fff0a3");
});

test("effects change only colours and the stagger lift, never what or where things are", () => {
  // What stands over the staggered monster's head (monster 1) may differ only in height.
  const lifted = (id) => id.startsWith("monster-1-");
  const strip = (frame) =>
    frame.nodes.map(({ id, geometry, transform }) => ({
      id,
      geometry,
      translation: lifted(id)
        ? [transform.translation[0], transform.translation[2]]
        : transform.translation,
      rotation: transform.rotationQuaternion ?? null,
    }));
  const full = buildFrame(snapshot(), 1, 800, 600, "#d6b45f", FULL_EFFECTS);
  const less = buildFrame(snapshot(), 1, 800, 600, "#d6b45f", reduced);
  expect(less.camera).toEqual(full.camera);
  expect(strip(less)).toEqual(strip(full));
});

test("a monster is a ring under its figure, and a stand-in only while the figure loads", () => {
  const source = snapshot();
  source.monsters[1] = monster(2, { definition: "monster.archer", guard: { phase: "raised" } });
  const loaded = buildFrame(source, 1, 800, 600);
  // The ring lies on the floor under the body's middle and carries the raised guard's colour.
  const ring = node(loaded, "monster-2");
  expect(ring.geometry.resourceKey).toContain("arpg-ring");
  expect(ring.color).toBe(FULL_EFFECTS.palette.shieldRaised);
  expect(ring.transform.translation[0]).toBe(6);
  expect(loaded.nodes.some(({ id }) => id.endsWith("-stand-in"))).toBe(false);
  const loading = buildFrame(source, 1, 800, 600, undefined, undefined, undefined, undefined, {
    monster: (definition) => definition === "monster.archer",
  });
  expect(loading.nodes.filter(({ id }) => id.endsWith("-stand-in")).map(({ id }) => id)).toEqual([
    "monster-2-stand-in",
  ]);
});

test("once the crypt is drawn the frame keeps only what tells the player something", () => {
  const source = {
    ...snapshot(),
    staticColliders: [
      { id: 1, kind: "wall", position: [0, 50, 0], halfExtents: [100, 100, 25] },
      { id: 2, kind: "crate", position: [300, 50, 0], halfExtents: [25, 50, 25] },
    ],
    hazards: [{ id: 4, position: [0, 0, 0], radius: 60 }],
    chests: [
      { id: 5, position: [100, 50, 0], opened: false, available: true },
      { id: 6, position: [200, 50, 0], opened: true, available: false },
    ],
    groundLoot: [{ id: 7, position: [50, 0, 50], kind: "gold", amount: 3 }],
    exit: { position: [0, 50, 300], available: true },
    arrows: [
      { id: 8, position: [0, 50, 0], velocity: [20, 0, 0], source: { kind: "monster" } },
      { id: 9, position: [0, 50, 0], velocity: [20, 0, 0], source: { kind: "player" } },
    ],
  };
  source.players[0].weapon = "bow";
  const draw = (crypt) =>
    buildFrame(source, 1, 800, 600, undefined, undefined, undefined, undefined, { crypt });
  const loading = draw(true);
  for (const id of ["floor", "static-1", "static-2", "hazard-4", "chest-5", "chest-6", "loot-7"])
    expect(node(loading, id).geometry.kind).not.toBe("mesh");
  expect(node(loading, "player-bow-1")).toBeDefined();
  const ids = draw(false).nodes.map(({ id }) => id);
  for (const id of ["floor", "static-1", "static-2", "hazard-4", "chest-6", "player-bow-1"])
    expect(ids).not.toContain(id);
  // What can be opened, taken or left through is ringed, and a streak tells whose arrow flies.
  for (const id of ["chest-5", "loot-7", "exit"])
    expect(node(draw(false), id).geometry.resourceKey).toContain("arpg-ring");
  for (const frame of [loading, draw(false)]) {
    expect(node(frame, "arrow-8").color).toBe("#ff8a5c");
    expect(node(frame, "arrow-9").color).toBe("#e8dcc0");
  }
});

test("a monster's bar shows the health it has left, over its head", () => {
  const source = snapshot();
  source.monsters = [
    monster(1, { health: 30, maxHealth: 120, position: [0, 50, 0] }),
    monster(2, { health: 120, maxHealth: 120, behavior: "idle" }),
    monster(3, { health: 0, maxHealth: 120, alive: false }),
  ];
  const frame = buildFrame(source, 1, 800, 600);
  expect(node(frame, "monster-1-health").transform.scale[0]).toBeCloseTo(0.25, 6);
  expect(node(frame, "monster-1-health-back").transform.scale[0]).toBe(1);
  expect(node(frame, "monster-1-health").transform.translation[1]).toBeGreaterThan(1.8);
  // Nobody has met the second one yet, and the third is dead.
  expect(frame.nodes.some(({ id }) => id === "monster-2-health")).toBe(false);
  expect(frame.nodes.some(({ id }) => id.startsWith("monster-3"))).toBe(false);
});

test("building a frame never modifies the authoritative snapshot", () => {
  const source = snapshot();
  const before = JSON.stringify(source);
  buildFrame(source, 1, 800, 600, "#d6b45f", reduced);
  buildFrame(source, 1, 800, 600, "#d6b45f", FULL_EFFECTS);
  expect(JSON.stringify(source)).toBe(before);
});

test("the ground ring stays on the ground under an airborne player (#59)", () => {
  const source = snapshot();
  source.players = [
    player(1, {
      position: [200, 140, 0],
      motion: { grounded: false, verticalVelocity: -2, feetY: 90, groundY: 0 },
    }),
    player(2, {
      position: [400, 50, 0],
      motion: { grounded: true, verticalVelocity: 0, feetY: 0, groundY: 0 },
    }),
  ];
  const frame = buildFrame(source, 1, 800, 600);
  for (const id of ["player-1", "player-2"]) {
    expect(node(frame, id).transform.translation[1]).toBeCloseTo(0.015, 6);
  }
});

test("a ramp collider draws as the authority's wedge, high at its -Z end", () => {
  const ramp = { id: 12, kind: "ramp", position: [0, 30, 190], halfExtents: [40, 30, 90] };
  const frame = buildFrame({ ...snapshot(), staticColliders: [ramp] }, 1, 800, 600);
  const { geometry, transform } = node(frame, "static-12");
  expect(geometry.kind).toBe("mesh");
  expect(transform.translation).toEqual([0, 0.3, 1.9]);
  const top = geometry.positions.filter(([, y]) => y > 0);
  expect(top.length).toBeGreaterThan(0);
  expect(top.every(([, , z]) => z === -0.9)).toBe(true);
  expect(geometry.indices).toHaveLength(geometry.positions.length);
});

// #61 (61a): a telegraph's phase reads without colour. The wind-up is a dotted ring of 12
// beads, the active strike a closed band of 24 tangent segments, under either palette; the
// HUD also names the phase threatening the focused player.
test("telegraph phases differ by shape as well as colour, under either palette", () => {
  const ring = (effects, id) =>
    buildFrame(snapshot(), 1, 800, 600, "#d6b45f", effects).nodes.filter((candidate) =>
      candidate.id.startsWith(`monster-${id}-telegraph-`),
    );
  for (const effects of [FULL_EFFECTS, reduced]) {
    const windup = ring(effects, 3);
    const active = ring(effects, 2);
    expect(windup).toHaveLength(12);
    expect(windup.every((bead) => bead.geometry.kind === "sphere")).toBe(true);
    expect(active).toHaveLength(24);
    expect(active.every((segment) => segment.geometry.kind === "box")).toBe(true);
    // Each segment overlaps its neighbour, so the active band reads as one closed ring.
    const radius = 150 / 100;
    expect(active[0].geometry.size[0]).toBeGreaterThan((2 * Math.PI * radius) / 24);
  }
});

test("the HUD names the most urgent telegraph aimed at the focused player", () => {
  const frame = snapshot();
  expect(incomingThreat(frame, 1)).toEqual({
    delivery: "strike",
    phase: "active",
  });
  expect(incomingThreatText(incomingThreat(frame, 1))).toBe("Incoming strike · now");
  expect(incomingThreat(frame, 2)).toBeNull();
  frame.monsters = frame.monsters.filter((candidate) => candidate.id !== 2);
  expect(incomingThreatText(incomingThreat(frame, 1))).toBe("Incoming strike · wind-up");
  frame.monsters[1].action.delivery = "projectile";
  expect(incomingThreatText(incomingThreat(frame, 1))).toBe("Incoming shot · wind-up");
});

test("each hero keeps the same marker in either player's view", () => {
  const group = { ...snapshot(), players: [player(1), player(2)] };
  const colors = { 1: "#56eedd", 2: "#ddeeff" };
  for (const id of [1, 2]) {
    const frame = buildFrame(group, id, 640, 480, undefined, FULL_EFFECTS, undefined, colors);
    expect(node(frame, "player-1").color).toBe(colors[1]);
    expect(node(frame, "player-2").color).toBe(colors[2]);
  }
});
