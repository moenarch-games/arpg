// The bow in a hero's hands: the stave in the left hand, its string to the tips, and while it is drawn the
// string and an arrow in the fingers of the right. It hangs on the humanoid's own sockets and follows
// the clips the character layer plays; nothing here decides when an arrow flies.
import * as THREE from "three";
import { type CryptKit, pieceObject } from "./crypt-kit.ts";

export interface SocketLike {
  id: string;
  joint: string;
  translation: number[];
  rotation: number[];
}

// From the kit's descriptor: where the string is tied, and its middle at rest.
const TIPS = [new THREE.Vector3(0, 0.74, -0.162), new THREE.Vector3(0, -0.74, -0.162)];
const NOCK = new THREE.Vector3(0, 0, -0.165);
// The fingers close on the string within this many ticks of the draw.
const GRIP_TICKS = 6;

interface Held {
  root: THREE.Object3D;
  bow: THREE.Group;
  strings: THREE.Mesh[];
  arrow: THREE.Object3D;
}

const socketMatrix = ({ translation, rotation }: SocketLike) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(...(translation as [number, number, number])),
    new THREE.Quaternion(...(rotation as [number, number, number, number])),
    new THREE.Vector3(1, 1, 1),
  );

export function createHeldBows(options: {
  getKit: () => CryptKit | null;
  getSockets: () => readonly SocketLike[] | null;
  /** The drawn hero of a player. */
  hero: (id: number) => unknown;
}) {
  const held = new Map<number, Held>();
  const thread = new THREE.CylinderGeometry(0.0045, 0.0045, 1, 4);
  const gut = new THREE.MeshStandardMaterial({ color: 0xcfc4a4, roughness: 0.8 });
  const middle = new THREE.Vector3();
  const way = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  const drop = (id: number) => {
    const known = held.get(id);
    known?.bow.removeFromParent();
    known?.arrow.removeFromParent();
    held.delete(id);
  };
  const take = (root: THREE.Object3D, kit: CryptKit, sockets: readonly SocketLike[]) => {
    const hang = (socket: string, object: THREE.Object3D) => {
      const place = sockets.find(({ id }) => id === socket);
      const joint = place && root.getObjectByName(place.joint);
      if (!joint) return false;
      object.matrixAutoUpdate = false;
      object.matrix.copy(socketMatrix(place));
      joint.add(object);
      return true;
    };
    const bow = pieceObject(kit, "bow");
    const strings = TIPS.map(() => {
      const string = new THREE.Mesh(thread, gut);
      bow.add(string);
      return string;
    });
    const arrow = pieceObject(kit, "arrow");
    return hang("hand_l.bow", bow) && hang("hand_r.arrow", arrow)
      ? { root, bow, strings, arrow }
      : null;
  };

  return {
    sync(snapshot: {
      players: { id: number; alive?: boolean; weapon?: string; drawTicks?: number | null }[];
    }) {
      const kit = options.getKit();
      const sockets = options.getSockets();
      const armed = new Set<number>();
      if (kit && sockets)
        for (const player of snapshot.players) {
          const root = options.hero(player.id) as THREE.Object3D | undefined;
          if (player.weapon !== "bow" || !root) continue;
          armed.add(player.id);
          if (held.get(player.id)?.root !== root) {
            drop(player.id);
            const taken = take(root, kit, sockets);
            if (!taken) continue;
            held.set(player.id, taken);
          }
          const { bow, strings, arrow } = held.get(player.id)!;
          const drawing = player.drawTicks != null && player.alive !== false;
          arrow.visible = drawing;
          middle.copy(NOCK);
          if (drawing) {
            root.updateMatrixWorld(true);
            const fingers = bow.worldToLocal(arrow.getWorldPosition(way));
            middle.lerp(fingers, Math.min(1, (player.drawTicks ?? 0) / GRIP_TICKS));
          }
          strings.forEach((string, index) => {
            const tip = TIPS[index]!;
            way.subVectors(middle, tip);
            string.position.addVectors(tip, middle).multiplyScalar(0.5);
            string.scale.set(1, way.length(), 1);
            string.quaternion.setFromUnitVectors(up, way.normalize());
          });
        }
      for (const id of held.keys()) if (!armed.has(id)) drop(id);
      // Everything hangs on the heroes' own roots.
      return { roots: [], changed: false };
    },
    dispose() {
      for (const id of [...held.keys()]) drop(id);
      thread.dispose();
      gut.dispose();
    },
  };
}
