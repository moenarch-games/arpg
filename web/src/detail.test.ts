import { expect, test } from "bun:test";
import { createDetail, drawsInSoftware } from "./detail.ts";

const run = (detail: ReturnType<typeof createDetail>, gap: number, frames: number, from = 0) => {
  detail.settle();
  for (let frame = 0; frame < frames; frame += 1) detail.frame(from + frame * gap);
  return from + frames * gap;
};

test("a slow machine steps down one level at a time and stays there", () => {
  const detail = createDetail();
  let steps = 0;
  detail.subscribe(() => (steps += 1));
  let time = run(detail, 16.7, 400);
  expect(detail.get()).toBe("full");
  // A display that only shows thirty frames a second is not slow.
  time = run(detail, 33.4, 400, time);
  expect(detail.get()).toBe("full");
  time = run(detail, 55, 95, time);
  expect(detail.get()).toBe("lean");
  time = run(detail, 16.7, 400, time);
  expect(detail.get()).toBe("lean");
  time = run(detail, 80, 95, time);
  expect(detail.get()).toBe("plain");
  run(detail, 200, 400, time);
  expect([detail.get(), steps]).toEqual(["plain", 2]);
});

test("the player's shadow setting holds until the machine proves too slow for it", () => {
  expect(createDetail("full").withoutShadows()).toBe(false);
  expect(createDetail("plain").withoutShadows()).toBe(false);
  expect(createDetail("lean").withoutShadows()).toBe(true);
  const detail = createDetail();
  run(detail, 80, 300);
  expect([detail.get(), detail.withoutShadows()]).toEqual(["plain", true]);
});

test("pauses and models being unpacked do not count as slow frames", () => {
  const detail = createDetail();
  run(detail, 900, 300);
  expect(detail.get()).toBe("full");
  let time = 1e6;
  for (let round = 0; round < 10; round += 1) {
    time = run(detail, 60, 50, time);
    detail.settle();
  }
  expect(detail.get()).toBe("full");
});

test("two views are judged by one clock that stops with the last of them", () => {
  const detail = createDetail();
  const queue: ((time: number) => void)[] = [];
  const next = (callback: (time: number) => void) => void queue.push(callback);
  const stops = [detail.watch(next), detail.watch(next)];
  expect(queue).toHaveLength(1);
  for (let frame = 0; frame < 95; frame += 1) queue.shift()!(frame * 60);
  expect(detail.get()).toBe("lean");
  for (const stop of stops) stop();
  queue.shift()!(1e5);
  expect(queue).toHaveLength(0);
});

test("a processor that draws is told from a graphics card", () => {
  expect(
    drawsInSoftware("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader driver)"),
  ).toBe(true);
  expect(drawsInSoftware("Mesa llvmpipe (LLVM 19, 256 bits)")).toBe(true);
  expect(drawsInSoftware("ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Ti, OpenGL 4.6)")).toBe(false);
  expect(drawsInSoftware("Mali-G78")).toBe(false);
});
