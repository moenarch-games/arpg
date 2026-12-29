// The monsters' figures: every monster in the snapshot is an animated figure of its definition
// (monster-bundles.js), moved and posed by the same character layer as the players. This file
// says what a monster's authoritative state means to that layer: whom it faces, how far its
// strike is, and what its defeat looks like. Presentation only.

import type * as THREE from "three";
import { type BoneDebris, createBoneDebris, shines } from "./bone-debris.ts";
import {
  type CharacterAnimation,
  type CharacterAssetLike,
  createCharacterLayer,
} from "./character-layer.ts";

export interface MonsterFigure {
  key: string;
  falls: "bones" | "corpse";
  animation: CharacterAnimation;
}

interface MonsterLike {
  id: number;
  definition?: string;
  roomId?: number;
  position: number[];
  alive: boolean;
  behavior?: string;
  targetPlayerId?: number | null;
  action?: { phase: string; ticksRemaining: number; targetPlayerId?: number | null } | null;
  reaction?: { kind: string; ticksRemaining: number } | null;
  guard?: unknown;
  guardPoints?: number;
}

interface SnapshotLike {
  tick: number;
  worldUnitsPerMeter: number;
  rooms?: { id: number; minX: number; maxX: number; minZ: number; maxZ: number }[];
  players: { id: number; alive?: boolean; position: number[] }[];
  monsters: MonsterLike[];
}

// Half a monster's body, in world units: its position is its middle (arpg-core).
const BODY_HALF_HEIGHT = 50;
// How fast a figure turns (radians a second).
const TURN_RATE = 9;
// A fallen corpse lies this long, then sinks into the floor.
const CORPSE_SECONDS = 9;
const SINK_SECONDS = 2;
const BLOCK_TICKS = 18;

interface Seen {
  tick: number;
  position: number[];
  yaw: number;
  phase: string | null;
  phaseTicks: number;
  guardPoints: number;
  blockedAt: number | null;
  diedAt: number | null;
}

const turned = (from: number, to: number, most: number) => {
  const apart = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + Math.max(-most, Math.min(most, apart));
};

export function createMonsterLayer(options: {
  figures: Readonly<Record<string, MonsterFigure>>;
  getAsset: (definition: string) => CharacterAssetLike | null;
  tickHz: number;
  debris?: BoneDebris;
}) {
  const { figures, tickHz } = options;
  const debris = options.debris ?? createBoneDebris();
  const layers = new Map(
    Object.entries(figures).map(([definition, figure]) => [
      definition,
      createCharacterLayer({
        getAsset: () => options.getAsset(definition),
        animation: figure.animation,
        tickHz,
        // Neighbours do not breathe or walk in step.
        startSeconds: (id) => (id * 0.37) % 1,
      }),
    ]),
  );
  const seen = new Map<number, Seen>();
  let lastTick: number | null = null;

  const facing = (monster: MonsterLike, state: Seen, snapshot: SnapshotLike, ticks: number) => {
    const moved = [
      monster.position[0]! - state.position[0]!,
      monster.position[2]! - state.position[2]!,
    ];
    const moving = ticks > 0 && Math.hypot(moved[0]!, moved[1]!) / ticks > 0.5;
    const target = snapshot.players.find(
      (player) => player.id === (monster.action?.targetPlayerId ?? monster.targetPlayerId),
    );
    // It looks at whom it fights; an archer backing off runs where it goes, then turns to shoot.
    const watches =
      target && (monster.action || monster.guard || !moving || monster.behavior !== "retreating");
    const way = watches
      ? [target.position[0]! - monster.position[0]!, target.position[2]! - monster.position[2]!]
      : moving
        ? moved
        : null;
    if (way && Math.hypot(way[0]!, way[1]!) > 1e-3)
      state.yaw = turned(state.yaw, Math.atan2(way[0]!, way[1]!), (TURN_RATE * ticks) / tickHz);
    return [Math.sin(state.yaw), Math.cos(state.yaw)];
  };

  const sync = (snapshot: SnapshotLike, view: { gentle?: boolean } = {}) => {
    const scale = snapshot.worldUnitsPerMeter;
    if (lastTick !== null && snapshot.tick < lastTick) {
      // Another run, or the same one from its start.
      seen.clear();
      debris.clear();
    } else if (lastTick !== null) debris.advance((snapshot.tick - lastTick) / tickHz);
    lastTick = snapshot.tick;

    const live = new Set<number>();
    const bodies = new Map<string, unknown[]>();
    for (const definition of layers.keys()) bodies.set(definition, []);
    for (const monster of snapshot.monsters) {
      const definition = monster.definition ?? "";
      const figure = figures[definition];
      if (!figure) continue;
      live.add(monster.id);
      let state = seen.get(monster.id);
      if (!state) {
        state = {
          tick: snapshot.tick,
          position: monster.position,
          yaw: chanceYaw(monster.id),
          phase: null,
          phaseTicks: 0,
          guardPoints: monster.guardPoints ?? 0,
          blockedAt: null,
          // Whoever is first seen dead fell long ago.
          diedAt: monster.alive ? null : -Infinity,
        };
        seen.set(monster.id, state);
      }
      const ticks = snapshot.tick - state.tick;
      if (monster.alive) state.diedAt = null;
      else if (state.diedAt === null) {
        state.diedAt = snapshot.tick;
        const standing = layers.get(definition)!.root(monster.id);
        if (figure.falls === "bones" && standing) {
          const killer = snapshot.players
            .map((player) => [
              monster.position[0]! - player.position[0]!,
              monster.position[2]! - player.position[2]!,
            ])
            .sort((a, b) => Math.hypot(a[0]!, a[1]!) - Math.hypot(b[0]!, b[1]!))[0] ?? [1, 0];
          const length = Math.hypot(killer[0]!, killer[1]!) || 1;
          const room = snapshot.rooms?.find((candidate) => candidate.id === monster.roomId);
          debris.shatter(standing as unknown as THREE.Object3D, {
            seed: monster.id,
            push: [killer[0]! / length, killer[1]! / length],
            floor: (monster.position[1]! - BODY_HALF_HEIGHT) / scale,
            bounds: room
              ? {
                  minX: room.minX / scale,
                  maxX: room.maxX / scale,
                  minZ: room.minZ / scale,
                  maxZ: room.maxZ / scale,
                }
              : null,
            gentle: view.gentle,
          });
        }
      }
      const deadFor = state.diedAt === null ? 0 : (snapshot.tick - state.diedAt) / tickHz;
      const gone =
        state.diedAt !== null &&
        (figure.falls === "bones" || deadFor > CORPSE_SECONDS + SINK_SECONDS);
      const phase = monster.action?.phase ?? null;
      // The core publishes what is left of a phase: the most it ever was is its length.
      if (phase !== state.phase) state.phaseTicks = 0;
      state.phase = phase;
      state.phaseTicks = Math.max(state.phaseTicks, monster.action?.ticksRemaining ?? 0);
      // A shield that lost points took a blow.
      const points = monster.guardPoints ?? 0;
      if (monster.guard && points < state.guardPoints) state.blockedAt = snapshot.tick;
      state.guardPoints = points;
      const blocked =
        state.blockedAt !== null && snapshot.tick - state.blockedAt < BLOCK_TICKS
          ? { kind: "blocked", ticksRemaining: BLOCK_TICKS - (snapshot.tick - state.blockedAt) }
          : null;
      const direction = facing(monster, state, snapshot, ticks);
      state.tick = snapshot.tick;
      state.position = monster.position;
      if (gone) continue;
      bodies.get(definition)!.push({
        id: monster.id,
        alive: monster.alive,
        guard: monster.guard ?? null,
        position: monster.position,
        facing: direction,
        action: monster.action && {
          kind: "attack",
          phase: monster.action.phase,
          ticksRemaining: monster.action.ticksRemaining,
          phaseTicks: state.phaseTicks,
          facing: direction,
        },
        reaction: monster.reaction ?? blocked,
        motion: {
          grounded: true,
          feetY:
            monster.position[1]! -
            BODY_HALF_HEIGHT -
            Math.max(0, (deadFor - CORPSE_SECONDS) / SINK_SECONDS) * 60,
        },
      });
    }
    for (const id of seen.keys()) if (!live.has(id)) seen.delete(id);

    let changed = false;
    const roots: unknown[] = [debris.root];
    for (const [definition, layer] of layers) {
      const drawn = layer.sync({
        tick: snapshot.tick,
        worldUnitsPerMeter: scale,
        players: bodies.get(definition) as never,
      });
      changed ||= drawn.changed;
      roots.push(...drawn.roots);
    }
    for (const monster of snapshot.monsters) {
      const root = layers.get(monster.definition ?? "")?.root(monster.id) as
        | Partial<THREE.Object3D>
        | undefined;
      root?.traverse?.((node) => {
        // The archer's arrow lies on the string only while it draws; dead eyes are dark.
        if (node.name === "drawn-arrow")
          node.visible = monster.alive && monster.action?.phase === "windup";
        else if ((node as THREE.Mesh).isMesh && shines(node as THREE.Mesh))
          node.visible = monster.alive;
      });
    }
    return { roots, changed };
  };

  return {
    sync,
    /** Whether a monster of this definition is drawn as its figure. */
    ready: (definition: string) => Boolean(options.getAsset(definition)),
    dispose() {
      for (const layer of layers.values()) layer.dispose();
      debris.dispose();
    },
  };
}

// Before anybody is seen, monsters look in different directions.
const chanceYaw = (id: number) => (id * 2.399) % (Math.PI * 2);

export type MonsterLayer = ReturnType<typeof createMonsterLayer>;
