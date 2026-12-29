// Scene frame projection: maps one authoritative snapshot to the renderer's camera and
// scene nodes. Presentation only: it reads the snapshot and never modifies it.

import * as THREE from "three";
import { presentedFacing } from "./character-layer.ts";
import { CAMERA_FOV_DEGREES, cameraPose, focusPoint, poseCamera } from "./follow-camera.js";
import { barrierOccludes, readablePoints } from "./occlusion.ts";
import { FULL_EFFECTS } from "./presentation-effects.js";

// Monster head cues by published behaviour (#109). Body colours by behaviour, attack
// phase and stagger come from the presentation palette (presentation-effects.js).
const MONSTER_BEHAVIOR_CUES: Record<string, string> = {
  pursuing: "#ff7a59",
  retreating: "#d58bd0",
  holding: "#ff7a59",
  searching: "#f2c14e",
  returning: "#9a9aa8",
};

// A ramp collider (#59) as the authority shapes it: a wedge inside its box, rising from the
// box's bottom at its +Z end to its top at its -Z end. Faces carry their own vertices and
// normals, so each shades flat.
function rampGeometry([sizeX, sizeY, sizeZ]) {
  const [x, y, z] = [sizeX / 2, sizeY / 2, sizeZ / 2];
  const corner = {
    a: [-x, -y, -z],
    b: [x, -y, -z],
    c: [-x, -y, z],
    d: [x, -y, z],
    e: [-x, y, -z],
    f: [x, y, -z],
  };
  const slope = Math.hypot(sizeY, sizeZ) || 1;
  const faces: Array<[string, [number, number, number]]> = [
    ["abd", [0, -1, 0]],
    ["adc", [0, -1, 0]],
    ["aef", [0, 0, -1]],
    ["afb", [0, 0, -1]],
    ["cdf", [0, sizeZ / slope, sizeY / slope]],
    ["cfe", [0, sizeZ / slope, sizeY / slope]],
    ["ace", [-1, 0, 0]],
    ["bfd", [1, 0, 0]],
  ];
  return {
    kind: "mesh",
    resourceKey: `arpg-ramp:${sizeX}:${sizeY}:${sizeZ}`,
    positions: faces.flatMap(([names]) => [...names].map((name) => corner[name])),
    normals: faces.flatMap(([, normal]) => [normal, normal, normal]),
    indices: faces.flatMap((_, face) => [face * 3, face * 3 + 1, face * 3 + 2]),
  };
}

// A flat ring on the ground: the mark under a player or a monster that carries its state.
const RING_POINTS = 40;
function ringGeometry(inner, outer) {
  const positions = [];
  const indices = [];
  for (let step = 0; step < RING_POINTS; step += 1) {
    const angle = (step / RING_POINTS) * Math.PI * 2;
    for (const radius of [inner, outer])
      positions.push([Math.cos(angle) * radius, 0, Math.sin(angle) * radius]);
    const next = (step + 1) % RING_POINTS;
    indices.push(step * 2, next * 2, step * 2 + 1, next * 2, next * 2 + 1, step * 2 + 1);
  }
  return {
    kind: "mesh",
    resourceKey: `arpg-ring:${inner}:${outer}`,
    positions,
    normals: positions.map(() => [0, 1, 0]),
    indices,
  };
}
const PLAYER_RING = ringGeometry(0.4, 0.48);
const MONSTER_RING = ringGeometry(0.46, 0.53);
const CHEST_RING = ringGeometry(0.56, 0.62);
const EXIT_RING = ringGeometry(0.92, 1);
const LOOT_RING = ringGeometry(0.3, 0.345);
// How much higher than the authority's body middle an arrow is drawn: where the bow is held.
export const ARROW_HEIGHT = 0.5;

// The bar over a monster's head: its health, and its behaviour as a pip beside it.
const BAR = { width: 0.8, height: 0.075 };
const HEAD_HEIGHT: Record<string, number> = {
  "monster.bruiser": 2.35,
  "monster.brute": 1.85,
};
const DEFAULT_HEAD_HEIGHT = 2.1;

// Height (m) of the ground under a player, from its authoritative motion; snapshots without
// it (older fixtures) keep the ring at the body's height.
function groundHeight(player, scale) {
  const motion = player.motion;
  return (motion?.groundY ?? motion?.feetY ?? player.position[1]) / scale;
}

function dungeonFloor(snapshot, scale) {
  if (!snapshot.rooms?.length) {
    return { center: [0, -0.08, 0], size: [18, 0.12, 13] };
  }
  const minX = Math.min(...snapshot.rooms.map((room) => room.minX)) / scale;
  const maxX = Math.max(...snapshot.rooms.map((room) => room.maxX)) / scale;
  const minZ = Math.min(...snapshot.rooms.map((room) => room.minZ)) / scale;
  const maxZ = Math.max(...snapshot.rooms.map((room) => room.maxZ)) / scale;
  return {
    center: [(minX + maxX) / 2, -0.08, (minZ + maxZ) / 2],
    size: [maxX - minX, 0.12, maxZ - minZ],
  };
}

// `effects` (presentation-effects.js) picks the combat palette and the stagger lift; nothing
// else in the frame depends on it.
export function buildFrame(
  snapshot,
  focusPlayerId,
  width,
  height,
  focusPlayerAccent = "#d6b45f",
  effects = FULL_EFFECTS,
  // The follow camera's drawn pose (follow-camera.js); centred on the focus when omitted.
  pose = cameraPose(focusPoint(snapshot, focusPlayerId)),
  partyColors?: Readonly<Record<number, string>>,
  // What is still loading and shows as a plain stand-in instead of its model.
  standIns: { monster?: (definition: string) => boolean; crypt?: boolean } = {},
) {
  // The crypt and its things are drawn from their kit (`crypt-layer.ts`) once it is there; then
  // this frame keeps only what tells the player something: rings, bars, telegraphs and streaks.
  const plain = standIns.crypt ?? true;
  const { palette } = effects;
  const scale = snapshot.worldUnitsPerMeter;
  const focus =
    snapshot.players.find((player) => player.id === focusPlayerId) ?? snapshot.players[0];
  const inSight = readablePoints(snapshot, focusPlayerId, Boolean(partyColors));
  const aspect = Math.max(1, width) / Math.max(1, height);
  const near = 0.1;
  const far = 100;
  const fovYRadians = (CAMERA_FOV_DEGREES * Math.PI) / 180;
  const top = near * Math.tan(fovYRadians * 0.5);
  const projectionHeight = 2 * top;
  const projectionWidth = aspect * projectionHeight;
  const left = -0.5 * projectionWidth;
  const projectionMatrix = new THREE.Matrix4().makePerspective(
    left,
    left + projectionWidth,
    top,
    top - projectionHeight,
    near,
    far,
    THREE.WebGPUCoordinateSystem,
    false,
  );
  const camera = poseCamera(pose, aspect);
  const floor = dungeonFloor(snapshot, scale);
  // What faces the camera: the bars over the monsters' heads.
  const billboard = new THREE.Quaternion().setFromRotationMatrix(camera.matrixWorld).toArray();
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).toArray();

  const ring = (id, [x, , z], geometry, color, opacity = 0.9) => ({
    id,
    geometry,
    color,
    unlit: true,
    opacity,
    transform: { translation: [x / scale, 0.02, z / scale] },
  });

  const boxes = () => [
    {
      id: "floor",
      geometry: { kind: "box", size: floor.size },
      color: "#292722",
      transform: { translation: floor.center },
    },
    ...snapshot.staticColliders.map((collider) => {
      const fullSize = collider.halfExtents.map((value) => (value * 2) / scale);
      const isBarrier = collider.kind === "wall" || collider.kind === "door";
      const lowered = isBarrier && barrierOccludes(collider, pose.position, inSight, scale);
      const visualHeight = lowered ? Math.min(fullSize[1], 0.55) : fullSize[1];
      const translation = collider.position.map((value) => value / scale);
      if (isBarrier) translation[1] = visualHeight / 2;
      return {
        id: `static-${collider.id}`,
        geometry:
          collider.kind === "ramp"
            ? rampGeometry(fullSize)
            : {
                kind: "box",
                size: [fullSize[0], visualHeight, fullSize[2]],
              },
        color: lowered
          ? "#62594e"
          : collider.kind === "pillar"
            ? "#5d5142"
            : collider.kind === "platform" ||
                collider.kind === "ceiling" ||
                collider.kind === "step" ||
                collider.kind === "ramp"
              ? "#6b5e4b"
              : collider.kind === "crate"
                ? "#7a5a36"
                : "#403a33",
        transform: { translation },
      };
    }),
    // Poison pools (#64), drawn from the authority's hazards.
    ...(snapshot.hazards ?? []).map((hazard) => {
      const size = (hazard.radius * 2) / scale;
      return {
        id: `hazard-${hazard.id}`,
        geometry: { kind: "box", size: [size, 0.02, size] },
        color: "#4f7a2e",
        transform: {
          translation: [hazard.position[0] / scale, 0.011, hazard.position[2] / scale],
        },
      };
    }),
    ...(snapshot.chests ?? []).map((chest) => ({
      id: `chest-${chest.id}`,
      geometry: { kind: "box", size: [0.6, 0.4, 0.4] },
      color: chest.opened ? "#3a3530" : chest.available ? "#d6b45f" : "#6b5236",
      transform: {
        translation: chest.position.map((value, axis) => (axis === 1 ? 0.2 : value / scale)),
      },
    })),
    ...(snapshot.groundLoot ?? []).map((loot) => ({
      id: `loot-${loot.id}`,
      geometry: { kind: "sphere", radius: 0.16 },
      color: loot.kind === "gold" ? "#d9b44a" : "#c8c1b7",
      transform: {
        translation: [loot.position[0] / scale, 0.16, loot.position[2] / scale],
      },
    })),
  ];
  // What can be used or picked up is ringed.
  const marks = () => [
    ...snapshot.staticColliders
      .filter(({ kind }) => kind === "ramp")
      .map((collider) => ({
        // The body of a ramp, under its paving.
        id: `static-${collider.id}`,
        geometry: rampGeometry(collider.halfExtents.map((value) => (value * 2) / scale)),
        color: "#5a5c62",
        transform: {
          translation: collider.position.map(
            (value, axis) => value / scale - (axis === 1 ? 0.05 : 0),
          ),
        },
      })),
    ...(snapshot.chests ?? [])
      .filter((chest) => chest.available && !chest.opened)
      .map((chest) => ring(`chest-${chest.id}`, chest.position, CHEST_RING, "#d6b45f")),
    ...(snapshot.exit?.available
      ? [ring("exit", snapshot.exit.position, EXIT_RING, "#7fe0a8")]
      : []),
    ...(snapshot.groundLoot ?? []).map((loot) =>
      ring(
        `loot-${loot.id}`,
        loot.position,
        LOOT_RING,
        loot.kind === "gold" ? "#d9b44a" : "#c8c1b7",
      ),
    ),
  ];

  const nodes = [
    ...(plain ? boxes() : marks()),
    ...snapshot.players.flatMap((player) => {
      const position = player.position.map((value) => value / scale);
      // The exact committed or intended direction, as the humanoid faces it.
      const facing = presentedFacing(player);
      const facingLength = Math.hypot(facing[0], facing[1]) || 1;
      const facingX = facing[0] / facingLength;
      const facingZ = facing[1] / facingLength;
      const actionColor =
        player.action?.phase === "windup"
          ? palette.playerWindup
          : player.action?.phase === "active"
            ? palette.playerActive
            : player.action?.phase === "recovery"
              ? palette.playerRecovery
              : null;
      // The real shield in the character's hand shows a guard (#183); the ring carries its
      // rising, raised and blocked colours, after defeat, hurt and guard-broken.
      const guardColor = player.guard
        ? player.reaction?.kind === "blocked"
          ? palette.shieldBlocked
          : player.guard.phase === "raised"
            ? palette.shieldRaised
            : palette.shieldRising
        : null;
      const color = !player.alive
        ? "#45413d"
        : player.reaction?.kind === "hurt"
          ? palette.playerHurt
          : player.reaction?.kind === "guardBroken"
            ? palette.playerGuardBroken
            : (guardColor ??
              actionColor ??
              partyColors?.[player.id] ??
              (player.id === focusPlayerId ? focusPlayerAccent : palette.playerPeer));
      const bow =
        plain && player.weapon === "bow"
          ? [
              {
                id: `player-bow-${player.id}`,
                geometry: { kind: "box", size: [0.06, 0.7, 0.06] },
                color: player.drawTicks != null ? "#f5df9b" : "#9d8060",
                transform: {
                  translation: [
                    position[0] + facingX * (player.drawTicks != null ? 0.5 : 0.36),
                    Math.max(position[1], 0.5),
                    position[2] + facingZ * (player.drawTicks != null ? 0.5 : 0.36),
                  ],
                },
              },
            ]
          : [];
      return [
        ...bow,
        // The humanoid itself is an imported character (#55, `character-layer.ts`); this flat
        // ground ring under it carries the action phase, hurt, guard-broken, dead and
        // focus-accent colours (owner decision A on #55).
        {
          id: `player-${player.id}`,
          geometry: PLAYER_RING,
          color,
          unlit: true,
          // On the ground under the body, also while it is airborne (#59).
          transform: {
            translation: [position[0], groundHeight(player, scale) + 0.015, position[2]],
          },
        },
      ];
    }),
    ...(snapshot.arrows ?? []).map((arrow) => {
      const translation = arrow.position.map((value) => value / scale);
      const yaw = Math.atan2(arrow.velocity[0], arrow.velocity[2]);
      return {
        id: `arrow-${arrow.id}`,
        // Once the arrow itself is drawn this is the streak behind it, which tells whose it is.
        geometry: { kind: "box", size: plain ? [0.04, 0.04, 0.5] : [0.025, 0.025, 0.7] },
        ...(plain ? {} : { unlit: true, opacity: 0.55 }),
        // Player arrows and monster shots fly the same authoritative path (#108).
        color: arrow.source.kind === "monster" ? "#ff8a5c" : "#e8dcc0",
        transform: {
          translation: plain
            ? [translation[0], Math.max(translation[1], 0.55), translation[2]]
            : [
                translation[0] - Math.sin(yaw) * 0.8,
                Math.max(translation[1], 0.55) + ARROW_HEIGHT,
                translation[2] - Math.cos(yaw) * 0.8,
              ],
          rotationQuaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
        },
      };
    }),
    ...snapshot.monsters
      .filter((monster) => monster.alive)
      .flatMap((monster) => {
        const translation = monster.position.map((value) => value / scale);
        const lift = monster.reaction?.kind === "stagger" ? effects.staggerLift : 0;
        const phase = monster.action?.phase;
        const monsterColor =
          monster.reaction?.kind === "stagger"
            ? palette.monsterStagger
            : phase === "active"
              ? palette.monsterActive
              : phase === "windup"
                ? palette.monsterWindup
                : phase === "recovery"
                  ? palette.monsterRecovery
                  : monster.guard
                    ? monster.guard.phase === "raised"
                      ? palette.shieldRaised
                      : palette.shieldRising
                    : (palette.monsterBehavior[monster.behavior] ?? palette.monsterDefault);
        const ground = (monster.position[1] - 50) / scale;
        const calm = !phase && !monster.reaction && !monster.guard;
        const nodes: Record<string, unknown>[] = [
          // Its figure is an imported character (`monster-layer.ts`); this ring under it carries
          // the attack phase, stagger, guard and behaviour colours, faint while nothing is up.
          {
            id: `monster-${monster.id}`,
            geometry: MONSTER_RING,
            color: monsterColor,
            unlit: true,
            opacity: calm ? 0.45 : 0.95,
            transform: { translation: [translation[0], ground + 0.012, translation[2]] },
          },
        ];
        if (standIns.monster?.(monster.definition))
          nodes.push({
            id: `monster-${monster.id}-stand-in`,
            geometry: { kind: "sphere", radius: 0.42 },
            color: monsterColor,
            transform: { translation },
          });
        // The focused player's authoritative target lock rings its monster.
        if (focus?.lockedMonsterId === monster.id) {
          for (let index = 0; index < 8; index += 1) {
            const angle = (index / 8) * Math.PI * 2;
            nodes.push({
              id: `monster-${monster.id}-lock-${index}`,
              geometry: { kind: "sphere", radius: 0.06 },
              color: "#7fd1ff",
              unlit: true,
              transform: {
                translation: [
                  translation[0] + Math.cos(angle) * 0.62,
                  0.06,
                  translation[2] + Math.sin(angle) * 0.62,
                ],
              },
            });
          }
        }
        // Over its head: how hurt it is, and its authoritative behaviour as a coloured pip.
        const over = ground + (HEAD_HEIGHT[monster.definition] ?? DEFAULT_HEAD_HEIGHT) + lift;
        const along = (metres) => [
          translation[0] + right[0] * metres,
          over + right[1] * metres,
          translation[2] + right[2] * metres,
        ];
        const cue = MONSTER_BEHAVIOR_CUES[monster.behavior];
        if (cue)
          nodes.push({
            id: `monster-${monster.id}-behavior`,
            geometry: { kind: "sphere", radius: 0.055 },
            color: cue,
            unlit: true,
            transform: { translation: along(-BAR.width / 2 - 0.1) },
          });
        const health = monster.maxHealth > 0 ? monster.health / monster.maxHealth : 1;
        if (cue || health < 1)
          for (const [part, share, from, colour, depth] of [
            ["health-back", 1, 0, "#17120f", 0.004],
            ["health", health, 0, palette.monsterHealth, 0.012],
          ] as const)
            if (share > 0)
              nodes.push({
                id: `monster-${monster.id}-${part}`,
                geometry: { kind: "box", size: [BAR.width, BAR.height, depth] },
                color: colour,
                unlit: true,
                transform: {
                  translation: along(from - (BAR.width * (1 - share)) / 2),
                  rotationQuaternion: billboard,
                  scale: [share, part === "health" ? 0.7 : 1, 1],
                },
              });
        const targetPlayer = snapshot.players.find(
          (candidate) => candidate.id === monster.action?.targetPlayerId,
        );
        if (phase === "windup" && monster.action?.delivery === "projectile") {
          // A shot telegraphs its line of fire toward the target, not a ring.
          if (targetPlayer?.alive)
            for (let index = 1; index < 8; index += 1) {
              const along = index / 8;
              nodes.push({
                id: `monster-${monster.id}-aim-${index}`,
                geometry: { kind: "sphere", radius: 0.06 },
                color: "#c86a4a",
                unlit: true,
                transform: {
                  translation: [
                    (monster.position[0] +
                      (targetPlayer.position[0] - monster.position[0]) * along) /
                      scale,
                    0.075,
                    (monster.position[2] +
                      (targetPlayer.position[2] - monster.position[2]) * along) /
                      scale,
                  ],
                },
              });
            }
        } else if (
          (phase === "windup" || phase === "active") &&
          // A burst (#64) telegraphs the same ring: it lands on everyone inside it.
          (monster.action?.delivery === "strike" || monster.action?.delivery === "burst") &&
          monster.action.range
        ) {
          const radius = monster.action.range / scale;
          const telegraphColor =
            phase === "active" ? palette.telegraphActive : palette.telegraphWindup;
          // The phase is also told by shape, never by colour alone (#61): a wind-up is a
          // dotted ring of 12 beads, the active strike a closed band of 24 overlapping
          // tangent segments. Both look the same under the reduced-flash palette.
          const segments = phase === "active" ? 24 : 12;
          const segmentLength = ((Math.PI * 2 * radius) / segments) * 1.1;
          for (let index = 0; index < segments; index += 1) {
            const angle = (index / segments) * Math.PI * 2;
            const point = [
              monster.position[0] / scale + Math.cos(angle) * radius,
              0.075,
              monster.position[2] / scale + Math.sin(angle) * radius,
            ];
            // A yaw of -angle - π/2 turns the segment's length along the ring's tangent.
            const yaw = -angle - Math.PI / 2;
            nodes.push(
              phase === "active"
                ? {
                    id: `monster-${monster.id}-telegraph-${index}`,
                    geometry: {
                      kind: "box",
                      size: [segmentLength, 0.02, 0.07],
                    },
                    color: telegraphColor,
                    unlit: true,
                    transform: {
                      translation: point,
                      rotationQuaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
                    },
                  }
                : {
                    id: `monster-${monster.id}-telegraph-${index}`,
                    geometry: { kind: "sphere", radius: 0.065 },
                    color: telegraphColor,
                    unlit: true,
                    transform: { translation: point },
                  },
            );
          }
          if (targetPlayer?.alive) {
            nodes.push({
              id: `monster-${monster.id}-target`,
              geometry: { kind: "sphere", radius: 0.08 },
              color: telegraphColor,
              unlit: true,
              transform: {
                translation: [
                  targetPlayer.position[0] / scale,
                  0.14,
                  targetPlayer.position[2] / scale,
                ],
              },
            });
          }
        }
        return nodes;
      }),
  ];

  return {
    camera: {
      viewMatrix: camera.matrixWorldInverse.toArray(),
      projectionMatrix: projectionMatrix.toArray(),
    },
    nodes,
  };
}
