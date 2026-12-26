import { focusPoint } from "../follow-camera.js";
import type { GameClientRuntime } from "../game-client-runtime.ts";
import { t, type MessageKey } from "../messages.ts";

export const seats = [1, 2] as const;
export type Seat = (typeof seats)[number];
export type Member = {
  id: number;
  position: number[];
  alive: boolean;
  health: number;
  maxHealth: number;
  gold: number;
  weapon: string;
  drawTicks?: number | null;
  interaction: { kind: string };
};
export type Snapshot = { worldUnitsPerMeter: number; players: Member[]; runState: string };
export type Store = { getSnapshot(): Snapshot | null; subscribe(fn: () => void): () => void };

export const colors = { 1: "#6de3d5", 2: "#ffbf73" };

export function partyCenter(snapshot: Snapshot) {
  const [first, second] = seats.map((id) => focusPoint(snapshot, id));
  return first.map((value, i) => (value + second[i]) / 2);
}

// One layout decision for both renderers. Leave a gap between thresholds so the
// cameras don't repeatedly switch as two adventurers cross a doorway.
export function createPartyView() {
  let split = false;
  return {
    colors,
    split: () => split,
    update(snapshot: Snapshot | null) {
      const first = snapshot?.players.find((p) => p.id === 1);
      const second = snapshot?.players.find((p) => p.id === 2);
      if (!snapshot || !first || !second) {
        split = false;
        return;
      }
      const metres =
        Math.hypot(first.position[0] - second.position[0], first.position[2] - second.position[2]) /
        snapshot.worldUnitsPerMeter;
      split = split ? metres > 4 : metres >= 7;
    },
    target(snapshot: Snapshot, id: Seat) {
      return split ? focusPoint(snapshot, id) : partyCenter(snapshot);
    },
  };
}

const directions: Record<string, [number, number]> = {
  upLeft: [-1, -1],
  up: [0, -1],
  upRight: [1, -1],
  left: [-1, 0],
  right: [1, 0],
  downLeft: [-1, 1],
  down: [0, 1],
  downRight: [1, 1],
};

// The phone and the two keyboard schemes produce the same semantic inputs.
// A keyless diagonal is one thumb press on the phone and two keys on the host.
export const controls: readonly [string, MessageKey | null, string, string][] = [
  ["upLeft", null, "", ""],
  ["up", null, "KeyW", "ArrowUp"],
  ["upRight", null, "", ""],
  ["left", null, "KeyA", "ArrowLeft"],
  ["right", null, "KeyD", "ArrowRight"],
  ["downLeft", null, "", ""],
  ["down", null, "KeyS", "ArrowDown"],
  ["downRight", null, "", ""],
  ["primaryAttack", "combat.attack", "KeyR", "KeyJ"],
  ["secondaryAttack", "combat.heavy", "KeyQ", "KeyH"],
  ["guard", "combat.guard", "KeyF", "KeyK"],
  ["jump", "combat.jump", "Space", "KeyL"],
  ["interact", "couch.use", "KeyE", "KeyU"],
  ["cycleTarget", "couch.target", "KeyT", "KeyI"],
  ["switchWeapon", "couch.weapon", "KeyX", "KeyO"],
  ["clearTarget", "couch.unlock", "KeyG", "KeyP"],
];

export function phoneButtons() {
  const arrows = ["↖", "↑", "↗", "←", "→", "↙", "↓", "↘"];
  return controls.map(([action, key], i) => ({ action, label: key ? t(key) : arrows[i] }));
}

export function createSeatInput(
  player: Seat,
  snapshots: Store,
  runtime: Pick<GameClientRuntime, "dispatchCouch">,
) {
  const held = new Set<string>();
  const send = (type: string, extra = {}) => runtime.dispatchCouch(player, { type, ...extra });
  function move() {
    let horizontal = 0;
    let vertical = 0;
    for (const action of held) {
      const vector = directions[action];
      if (vector) {
        horizontal += vector[0];
        vertical += vector[1];
      }
    }
    // The isometric camera looks down -X,-Z. Convert screen directions to the
    // core's existing eight-way movement command.
    const dx = Math.sign(horizontal);
    const dy = Math.sign(vertical);
    send("setMovement", { x: Math.sign(dx + dy), z: Math.sign(dy - dx) });
  }
  const member = () => snapshots.getSnapshot()?.players.find((p) => p.id === player);
  return {
    edge(action: string, down: boolean) {
      if (held.has(action) === down) {
        return;
      }
      if (down) {
        held.add(action);
      } else {
        held.delete(action);
      }
      if (directions[action]) {
        move();
        return;
      }
      if (action === "guard") {
        send("setGuard", { raised: down });
        return;
      }
      const hero = member();
      if (!down || !hero) {
        return;
      }
      if (!hero.alive) {
        if (action === "interact") {
          send("returnToCheckpoint");
        }
        return;
      }
      if (action === "switchWeapon") {
        if (hero.drawTicks != null) {
          send("cancelBow");
        }
        send("equipWeapon", { weapon: hero.weapon === "bow" ? "swordAndShield" : "bow" });
      } else if (action === "primaryAttack" && hero.weapon === "bow") {
        // A release caused by a sleeping phone must never fire a shot.
        send(hero.drawTicks == null ? "drawBow" : "releaseBow");
      } else if (
        [
          "primaryAttack",
          "secondaryAttack",
          "jump",
          "interact",
          "cycleTarget",
          "clearTarget",
        ].includes(action)
      ) {
        send(action);
      }
    },
    release() {
      const moving = [...held].some((action) => directions[action]);
      if (held.has("guard")) {
        send("setGuard", { raised: false });
      }
      held.clear();
      if (moving) {
        move();
      }
      if (member()?.weapon === "bow") {
        send("cancelBow");
      }
    },
  };
}
