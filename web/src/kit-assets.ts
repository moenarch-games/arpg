// The kits a running game loads after its hero: the player walks at once, and what is still on
// its way shows as a plain stand-in. A piece that fails keeps its stand-in for this page and is
// reported once; the game never waits for it.

export interface KitAssets<Asset> {
  load(): Promise<void>;
  get(name: string): Asset | null;
  subscribe(listener: () => void): () => void;
}

/** Loads `pieces` one after another, each by its own `load`. */
export function createKitAssets<Asset>(options: {
  pieces: Readonly<Record<string, () => Promise<Asset>>>;
  warn?: (message: string, error: unknown) => void;
}): KitAssets<Asset> {
  const loaded = new Map<string, Asset>();
  const listeners = new Set<() => void>();
  const warn = options.warn ?? console.warn;
  let loading: Promise<void> | null = null;
  return {
    load() {
      loading ??= (async () => {
        for (const [name, load] of Object.entries(options.pieces)) {
          try {
            loaded.set(name, await load());
          } catch (error) {
            warn(`${name} keeps its stand-in: its model did not load.`, error);
            continue;
          }
          for (const listener of listeners) listener();
        }
      })();
      return loading;
    },
    get: (name) => loaded.get(name) ?? null,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

interface LayerLike<Snapshot, View> {
  sync(snapshot: Snapshot, view: View): { roots: unknown[]; changed: boolean };
  dispose(): void;
}

/** Several layers of imported roots as the one the presenter draws. */
export function combineLayers<Snapshot, View>(layers: readonly LayerLike<Snapshot, View>[]) {
  return {
    sync(snapshot: Snapshot, view: View) {
      const drawn = layers.map((layer) => layer.sync(snapshot, view));
      return {
        roots: drawn.flatMap(({ roots }) => roots),
        changed: drawn.some(({ changed }) => changed),
      };
    },
    dispose() {
      for (const layer of layers) layer.dispose();
    },
  };
}
