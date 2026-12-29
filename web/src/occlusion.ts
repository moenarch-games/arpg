// Which walls hide a fight from the camera (visual only: the collider itself never changes).

export interface Box {
  position: readonly number[];
  halfExtents: readonly number[];
}

// Whether the segment start→end crosses the box [minimum, maximum] (per axis), ignoring
// the few percent at either end so a box touching the camera or the target does not count.
function segmentIntersectsBox(start, end, boxMinimum, boxMaximum) {
  let minimumT = 0;
  let maximumT = 1;
  for (let axis = 0; axis < 3; axis += 1) {
    const [minimum, maximum] = [boxMinimum[axis], boxMaximum[axis]];
    const delta = end[axis] - start[axis];
    if (Math.abs(delta) < 1e-9) {
      if (start[axis] < minimum || start[axis] > maximum) return false;
      continue;
    }
    const first = (minimum - start[axis]) / delta;
    const second = (maximum - start[axis]) / delta;
    const enter = Math.min(first, second);
    const exit = Math.max(first, second);
    minimumT = Math.max(minimumT, enter);
    maximumT = Math.min(maximumT, exit);
    if (minimumT > maximumT) return false;
  }
  return maximumT >= 0.03 && minimumT <= 0.97;
}

// Margin (m) around a barrier's footprint, so a body brushing past its edge stays visible.
const OCCLUSION_MARGIN = 0.35;
// Height (m) above the ground of the points kept visible: the upper body and its telegraphs.
const READABLE_HEIGHT = 1.2;

/**
 * The points (m) that must stay in sight: the focused player, or every player of a shared screen, and
 * monsters showing a strike telegraph.
 */
export function readablePoints(snapshot, focusPlayerId: number | null, everyPlayer: boolean) {
  const scale = snapshot.worldUnitsPerMeter;
  const focus =
    snapshot.players.find((player) => player.id === focusPlayerId) ?? snapshot.players[0];
  return [
    ...(everyPlayer ? snapshot.players : [focus].filter(Boolean)),
    ...snapshot.monsters.filter(
      (monster) =>
        monster.alive && (monster.action?.phase === "windup" || monster.action?.phase === "active"),
    ),
  ].map((body) => [body.position[0] / scale, READABLE_HEIGHT, body.position[2] / scale]);
}

/** Whether a wall or door blocks the camera's line of sight to any readable point. */
export function barrierOccludes(collider: Box, cameraPosition, points, scale: number) {
  const center = collider.position.map((value) => value / scale);
  const half = collider.halfExtents.map((value) => value / scale);
  const minimum = [
    center[0] - half[0] - OCCLUSION_MARGIN,
    center[1] - half[1],
    center[2] - half[2] - OCCLUSION_MARGIN,
  ];
  const maximum = [
    center[0] + half[0] + OCCLUSION_MARGIN,
    center[1] + half[1],
    center[2] + half[2] + OCCLUSION_MARGIN,
  ];
  return points.some((point) => segmentIntersectsBox(cameraPosition, point, minimum, maximum));
}
