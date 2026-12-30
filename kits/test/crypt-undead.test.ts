// ARPG's undead (kits/crypt-undead.md): five figures on the shared humanoid's joints, each with what it holds on joints of
// its own, feet on the ground, and blows that land in front of them. The build runs with ASSET_TOOLING_BLENDER only.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "asset-tooling/asset-bundle-pack.ts";
import { GLTF_RESOURCES_BUNDLE_PROFILE, verifyAssetBundle } from "asset-tooling/asset-bundle.ts";
import { UNDEAD_FIGURES, UNDEAD_MOVEMENTS } from "../crypt-undead-clips.ts";
import { denseClip, rigOf, rotate, worldOf } from "asset-tooling/skeletal-clip.ts";
import { BUDGET, buildCryptUndead, UNDEAD_PIECES, UNDEAD_KIT, UNDEAD_TRIANGLES, undeadKey } from "../crypt-undead.ts";
import { kitBudget, kitBudgetViolations, kitCost } from "asset-tooling/game-kit.ts";

test("every figure has its pieces and an idle, a gait, an attack that lands and a stagger", () => {
  assert.deepEqual(Object.keys(UNDEAD_PIECES), [...UNDEAD_FIGURES]);
  for (const figure of UNDEAD_FIGURES) {
    const movements = UNDEAD_MOVEMENTS[figure];
    for (const name of ["idle", "walk", "attack", "stagger"]) assert.ok(movements[name], `${figure} has no ${name}`);
    assert.ok(movements.attack!.at! > 0, `${figure}'s attack says when it lands`);
  }
});

test("the recipe builds a verified kit whose figures stand, strike ahead and can come apart", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 2_000_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "crypt-undead-"));
  try {
    const built = await buildCryptUndead({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual(manifest.assets.map((entry) => entry.key).sort(), UNDEAD_FIGURES.map(undeadKey).sort());
    assert.deepEqual(kitBudgetViolations(await kitCost(built.bundleDir), kitBudget(BUDGET)), []);
    const index = JSON.parse(await readFile(path.join(outDir, `${UNDEAD_KIT}.index.json`), "utf8")) as { entries: { bytes: number }[] };
    assert.ok(index.entries.reduce((sum, entry) => sum + entry.bytes, 0) < 6_000_000, "a browser gets all five in less than 6 MB");

    const held = { skirmisher: ["weapon"], archer: ["bow", "nock", "quiver", "arrow"], defender: ["weapon", "shield"], bruiser: ["weapon"], brute: [] };
    const hand = { skirmisher: "weapon", archer: "arrow", defender: "shield", bruiser: "weapon", brute: "hand_r" };
    for (const figure of UNDEAD_FIGURES) {
      const document = built.documents[figure], root = document.getRoot(), rig = rigOf(document), entry = built.descriptor.figures[figure]!;
      assert.ok(entry.triangles <= UNDEAD_TRIANGLES);
      assert.ok(entry.height > 1.75 && entry.height < 2.3, `${figure} is ${entry.height} m tall`);
      for (const joint of ["pelvis", "Head", "hand_l", "hand_r", "foot_l", "foot_r", ...held[figure]]) assert.ok(rig.index.has(joint), `${figure} has no joint ${joint}`);
      const clip = (name: string) => denseClip(rig, root.listAnimations().find((animation) => animation.getName() === name)!);
      const rest = Math.min(...["ball_l", "ball_r"].map((joint) => worldOf(rig, { r: rig.rotation, t: rig.translation }).p[rig.index.get(joint)!]![1]));
      for (const name of ["idle", "walk"]) {
        for (const pose of clip(name).poses) {
          const world = worldOf(rig, pose), low = Math.min(...["ball_l", "ball_r"].map((joint) => world.p[rig.index.get(joint)!]![1]));
          assert.ok(Math.abs(low - rest) < 0.06, `${figure} ${name}: the lower foot is ${low - rest} m off the ground`);
        }
      }
      const attack = clip("attack"), at = UNDEAD_MOVEMENTS[figure].attack!.at!, pose = attack.poses[Math.round(at * attack.rate)]!;
      const world = worldOf(rig, pose), striking = rig.index.get(hand[figure])!, blade = hand[figure] === "weapon" ? 0.6 : 0;
      // A weapon's Y runs along it, away from the grip.
      const ahead = world.p[striking]![2] + rotate(world.r[striking]!, [0, blade, 0])[2] - world.p[rig.index.get("pelvis")!]![2];
      if (figure !== "archer") assert.ok(ahead > 0.2, `${figure}'s blow lands ${ahead} m ahead of it`);
      else {
        // The string is in its fingers when the arrow leaves.
        const drawn = worldOf(rig, attack.poses[Math.round(at * attack.rate) - 1]!), gap = Math.hypot(...drawn.p[rig.index.get("nock")!]!.map((x, axis) => x - drawn.p[rig.index.get("arrow")!]![axis]!));
        assert.ok(gap < 0.02, `the string is ${gap} m from the fingers`);
      }
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
