import { expect, test } from "bun:test";
import {
  createPartyView,
  createSeatInput,
  phoneButtons,
  type Member,
  type Snapshot,
} from "./party.ts";

function player(id: number, x: number): Member {
  return {
    id,
    position: [x, 0, 100],
    alive: true,
    health: 100,
    maxHealth: 100,
    gold: 0,
    weapon: "swordAndShield",
    interaction: { kind: "unavailable" },
  };
}

function party(): Snapshot {
  return {
    worldUnitsPerMeter: 100,
    players: [player(2, 300), player(1, 100)],
    runState: "inProgress",
  };
}

test("the shared midpoint separates at seven metres and stays split until four", () => {
  const view = createPartyView();
  const snapshot = party();
  const move = (x: number) => {
    snapshot.players[0].position[0] = x;
    view.update(snapshot);
    return view.split();
  };
  expect(move(700)).toBe(false);
  expect(view.target(snapshot, 1)).toEqual([4, 0, 1]);
  expect(view.target(snapshot, 2)).toEqual([4, 0, 1]);
  expect(move(800)).toBe(true);
  expect(move(700)).toBe(true);
  expect(view.target(snapshot, 1)).toEqual([1, 0, 1]);
  expect(view.target(snapshot, 2)).toEqual([7, 0, 1]);
  expect(move(500)).toBe(false);
  expect(move(900)).toBe(true);
  view.update(null);
  expect(view.split()).toBe(false);
});

function inputs() {
  const snapshot = party();
  const commands: Record<string, unknown>[] = [];
  const input = (seat: 1 | 2) =>
    createSeatInput(
      seat,
      {
        getSnapshot: () => snapshot,
        subscribe: () => () => {},
      },
      {
        dispatchCouch(id, command) {
          commands.push({ id, ...command });
          return true;
        },
      },
    );
  return { snapshot, commands, one: input(1), two: input(2) };
}

test("a phone diagonal matches two keys and releasing one player leaves the other held", () => {
  const buttons = phoneButtons();
  expect(new Set(buttons.map((b) => b.action)).size).toBe(16);
  const { one, two, commands } = inputs();
  one.edge("up", true);
  one.edge("right", true);
  two.edge(buttons.find((b) => b.label === "↗")!.action, true);
  one.release();
  two.edge("upRight", true);
  expect(commands).toEqual([
    { id: 1, type: "setMovement", x: -1, z: -1 },
    { id: 1, type: "setMovement", x: 0, z: -1 },
    { id: 2, type: "setMovement", x: 0, z: -1 },
    { id: 1, type: "setMovement", x: 0, z: 0 },
  ]);
  two.release();
  expect(commands.at(-1)).toEqual({ id: 2, type: "setMovement", x: 0, z: 0 });
});

test("interruption lowers a guard and cancels a draw without firing or repeating a press", () => {
  const { one, two, commands, snapshot } = inputs();
  snapshot.players[0].weapon = "bow";
  one.edge("guard", true);
  one.edge("guard", true);
  two.edge("primaryAttack", true);
  snapshot.players[0].drawTicks = 6;
  two.edge("primaryAttack", false);
  two.release();
  one.release();
  expect(commands).toEqual([
    { id: 1, type: "setGuard", raised: true },
    { id: 2, type: "drawBow" },
    { id: 2, type: "cancelBow" },
    { id: 1, type: "setGuard", raised: false },
  ]);
});

test("only an explicit second attack fires, and Use recovers the fallen hero", () => {
  const { two, commands, snapshot } = inputs();
  Object.assign(snapshot.players[0], { weapon: "bow", drawTicks: 10 });
  two.edge("primaryAttack", true);
  snapshot.players[0].alive = false;
  two.edge("jump", true);
  two.edge("interact", true);
  expect(commands).toEqual([
    { id: 2, type: "releaseBow" },
    { id: 2, type: "returnToCheckpoint" },
  ]);
});
