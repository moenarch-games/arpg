// How much of the crypt a machine can draw. It starts with everything and steps down for good when the game runs slowly:
// first without real firelight, mirrors and shadows, then with the plain boxes the crypt is made of.
// A browser that draws in software starts there and does not download what it cannot draw. Both views of a shared screen follow one judgement.

export const DETAIL = ["full", "lean", "plain"] as const;
export type Detail = (typeof DETAIL)[number];

// A step down after this many frames whose middle one took longer than this (ms).
const FRAMES = 90;
const SLOW = 42;
// Longer than this is a pause, a hidden tab or a model being unpacked, not a slow frame.
const BREAK = 600;

/** Whether a WebGL renderer's name is a processor pretending to be a graphics card. */
export const drawsInSoftware = (renderer: string) =>
  /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);

/** The name of what draws this page's WebGL, or "" when the browser does not tell. */
export function rendererName(canvas = globalThis.document?.createElement("canvas")) {
  const gl = canvas?.getContext("webgl2");
  if (!gl) return "";
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "");
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return name;
}

export function createDetail(start: Detail = "full") {
  let detail = start;
  let last: number | null = null;
  let gaps: number[] = [];
  let watching = 0;
  const listeners = new Set<() => void>();
  const judge = {
    get: () => detail,
    /**
     * Whether shadows are too much for it. The plain boxes of a machine that began with them cost
     * little, so there the player's own setting holds.
     */
    withoutShadows: () => detail === "lean" || detail !== start,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Something is being unpacked: what the last frames took says nothing. */
    settle() {
      last = null;
      gaps = [];
    },
    /** The browser came round to the next frame at `time` (ms). */
    frame(time: number) {
      const gap = last === null ? 0 : time - last;
      last = time;
      if (gap === 0 || gap > BREAK) return;
      gaps.push(gap);
      if (gaps.length < FRAMES) return;
      const middle = gaps.sort((a, b) => a - b)[FRAMES >> 1]!;
      gaps = [];
      const next = DETAIL[DETAIL.indexOf(detail) + 1];
      if (middle <= SLOW || !next) return;
      detail = next;
      for (const listener of listeners) listener();
    },
    /** Judges the page's own frames while a game is on it. */
    watch(requestFrame = (next: (time: number) => void) => void requestAnimationFrame(next)) {
      watching += 1;
      judge.settle();
      const loop = (time: number) => {
        if (watching === 0) return;
        judge.frame(time);
        requestFrame(loop);
      };
      if (watching === 1) requestFrame(loop);
      return () => {
        watching -= 1;
      };
    },
  };
  return judge;
}
