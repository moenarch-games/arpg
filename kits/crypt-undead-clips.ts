// What ARPG's undead do (kits/crypt-undead.md#movements): clips of the humanoid animation kit, cut and joined for each figure and
// put on its own bones by the composer of src/tidefall-clips.ts.
import type { Document } from "asset-tooling/gltf.ts";
import type { openAnimationKit } from "asset-tooling/humanoid-animation-fit.ts";
import { jointIndex, lerp, qinv, restPoseOf, rotate, sub, worldOf, type DenseClip, type Rig } from "asset-tooling/skeletal-clip.ts";
import { putMovements, type Movement, type TidefallClip } from "asset-tooling/tidefall-clips.ts";

export const UNDEAD_FIGURES = ["skirmisher", "archer", "defender", "bruiser", "brute"] as const;
export type UndeadFigure = (typeof UNDEAD_FIGURES)[number];

const LEFT_ARM = ["clavicle_l"] as const, ARMS = ["clavicle_l", "clavicle_r"] as const;

/** `at` is when the blow lands or the arrow leaves; the game lays the clip so that it falls on its own strike. */
export const UNDEAD_MOVEMENTS: Readonly<Record<UndeadFigure, Readonly<Record<string, Movement>>>> = {
  skirmisher: {
    idle: { cuts: [{ clip: "Sword_Idle" }], loop: true },
    walk: { cuts: [{ clip: "Walk_Brisk_Loop" }], loop: true },
    run: { cuts: [{ clip: "Run_Easy_Loop" }], loop: true },
    attack: { cuts: [{ clip: "Sword_Run_Strike" }], at: 0.5167 },
    stagger: { cuts: [{ clip: "Hit_Heavy_Front" }] },
  },
  archer: {
    idle: { cuts: [{ clip: "Bow_Idle_Loop" }], loop: true },
    walk: { cuts: [{ clip: "Walk_Brisk_Loop" }], over: { clip: "Bow_Idle_Loop", from: LEFT_ARM }, loop: true },
    run: { cuts: [{ clip: "Jog_Easy_Loop" }], over: { clip: "Bow_Idle_Loop", from: LEFT_ARM }, loop: true },
    attack: { cuts: [{ clip: "Bow_Draw" }, { clip: "Bow_Release" }, { clip: "Bow_Recovery" }], at: 0.7333 },
    stagger: { cuts: [{ clip: "Hit_Heavy_Front" }] },
  },
  defender: {
    idle: { cuts: [{ clip: "Shield_Guard_Low_Loop" }], loop: true },
    guard: { cuts: [{ clip: "Shield_Guard_Loop" }], loop: true },
    walk: { cuts: [{ clip: "Walk_Brisk_Loop" }], over: { clip: "Shield_Guard_Mid_Loop", from: LEFT_ARM }, loop: true },
    attack: { cuts: [{ clip: "Shield_Guard_Bash" }], at: 0.3833 },
    block: { cuts: [{ clip: "Shield_Block_Impact" }] },
    stagger: { cuts: [{ clip: "Guard_Broken_Stagger" }] },
  },
  bruiser: {
    idle: { cuts: [{ clip: "TwoHand_Idle_Loop" }], loop: true, haft: -0.26 },
    walk: { cuts: [{ clip: "Walk_Brisk_Loop" }], over: { clip: "TwoHand_Idle_Loop", from: ARMS }, loop: true, haft: -0.26 },
    attack: { cuts: [{ clip: "Sword_Overhead_Smash" }], at: 0.9667, haft: -0.26 },
    stagger: { cuts: [{ clip: "Hit_Heavy_Front" }] },
    death: { cuts: [{ clip: "Death_Fwd" }] },
  },
  brute: {
    idle: { cuts: [{ clip: "Zombie_Idle_Loop" }], loop: true },
    walk: { cuts: [{ clip: "Zombie_Walk_Fwd_Loop" }], loop: true },
    run: { cuts: [{ clip: "Jog_Easy_Loop" }], over: { clip: "Zombie_Idle_Loop", from: ARMS }, loop: true },
    attack: { cuts: [{ clip: "Zombie_Scratch" }], at: 0.6 },
    stagger: { cuts: [{ clip: "Hit_Heavy_Front" }] },
    death: { cuts: [{ clip: "Death_Fwd" }] },
  },
};

/** The archer's string goes with its fingers from the first touch to the shot, then snaps straight. */
function pullString(rig: Rig, clip: DenseClip, from: number, shot: number) {
  const bow = jointIndex(rig, "bow"), nock = jointIndex(rig, "nock"), arrow = jointIndex(rig, "arrow"), rest = restPoseOf(rig).t[nock]!;
  clip.poses.forEach((pose, frame) => {
    const time = frame / clip.rate, world = worldOf(rig, pose), held = rotate(qinv(world.r[bow]!), sub(world.p[arrow]!, world.p[bow]!));
    const grip = Math.max(0, Math.min(1, (time - from) / 0.1)) * (time < shot ? 1 : 0);
    pose.t[nock] = lerp(rest, held, grip);
  });
  (clip.moves as Set<number>).add(nock);
}

export async function undeadClips(kit: Awaited<ReturnType<typeof openAnimationKit>>, figure: Document, who: UndeadFigure): Promise<TidefallClip[]> {
  return putMovements(kit, figure, UNDEAD_MOVEMENTS[who], (rig, clip, name) => {
    if (who === "archer" && name === "attack") pullString(rig, clip, 0, UNDEAD_MOVEMENTS.archer.attack!.at!);
  });
}
