// How the crypt's monsters look: asset-tooling's `crypt-undead` release (docs/crypt-undead.md there),
// one figure per arpg-core monster definition. Setup copies the figures into
// `public/kits/crypt-undead/`; they load after the hero, and a marker stands in until then.
//
// A figure's clips stay in place. `gaits` give each clip's own ground speed (the release's
// descriptor), `actions.attack` lays the clip over the core's wind-up, active and recovery
// phases so that its contact falls on the tick the strike resolves.

const attack = (from, contact, end) =>
  Object.freeze({
    windup: Object.freeze({ clip: "attack", from, to: contact }),
    active: Object.freeze({ clip: "attack", from: contact, to: contact + 0.02 }),
    recovery: Object.freeze({ clip: "attack", from: contact + 0.02, to: end }),
  });

const figure = (key, { gaits, attack: strike, guard, falls }) =>
  Object.freeze({
    key: `crypt-undead.${key}`,
    // What defeat does: bones fall apart, a corpse falls over.
    falls,
    animation: Object.freeze({
      idle: "idle",
      ...(guard ? { guard } : {}),
      death: "death",
      standingBelow: 0.3,
      gaits: Object.freeze(
        gaits.map(([clip, speed, upTo]) => Object.freeze({ clip, speed, upTo })),
      ),
      crossfadeSeconds: 0.18,
      rate: Object.freeze({ min: 0.5, max: 1.6 }),
      actions: Object.freeze({ attack: attack(...strike) }),
      actionCrossfadeSeconds: 0.09,
      reactions: Object.freeze({ stagger: "stagger", ...(guard ? { blocked: "block" } : {}) }),
    }),
  });

export const MONSTER_BUNDLE = Object.freeze({
  release: "crypt-undead",
  index:
    "https://github.com/moritzbrantner/asset-tooling/releases/download/crypt-undead/crypt-undead.index.json",
  figures: Object.freeze({
    // A hulk that goes for its prey with its claws.
    "monster.brute": figure("brute", {
      falls: "corpse",
      gaits: [
        ["walk", 0.933, 1.3],
        ["run", 3.045, Infinity],
      ],
      attack: [0.33, 0.6, 1.35],
    }),
    // Bare bones and a notched blade; its lunge is a running strike.
    "monster.skirmisher": figure("skirmisher", {
      falls: "bones",
      gaits: [
        ["walk", 1.753, 2.4],
        ["run", 4.614, Infinity],
      ],
      attack: [0.26, 0.5167, 0.93],
    }),
    "monster.archer": figure("archer", {
      falls: "bones",
      gaits: [
        ["walk", 1.753, 2.2],
        ["run", 3.089, Infinity],
      ],
      attack: [0, 0.7333, 1.4],
    }),
    // The executioner: his axe comes down where the burst opens.
    "monster.bruiser": figure("bruiser", {
      falls: "corpse",
      gaits: [["walk", 2.023, Infinity]],
      attack: [0.1, 0.9667, 1.4],
    }),
    // A dead knight in his plate behind a tower shield.
    "monster.defender": figure("defender", {
      falls: "bones",
      guard: "guard",
      gaits: [["walk", 1.753, Infinity]],
      attack: [0.08, 0.3833, 0.8],
    }),
  }),
});
