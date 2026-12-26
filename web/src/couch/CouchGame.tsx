import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ElementType,
} from "react";
import {
  controllerEndpoint,
  inviteQr,
  pairController,
} from "../vendor/multiplayer-setup-service/phone-controller.ts";
import type { createFollowCamera } from "../follow-camera.js";
import type { GameClientRuntime, ClientState } from "../game-client-runtime.ts";
import { t } from "../messages.ts";
import type { loadPresentation } from "../preferences.js";
import { resolvePresentationEffects, applyDocumentPresentation } from "../presentation-effects.js";
import { interactionPromptText } from "../snapshot-views.jsx";
import { attachPartyKeys } from "./keyboard.ts";
import {
  controls,
  createPartyView,
  createSeatInput,
  phoneButtons,
  seats,
  type Seat,
  type Store,
} from "./party.ts";
import "./couch.css";

type Props = {
  runtime: GameClientRuntime;
  snapshots: Store;
  client: ClientState;
  status: string;
  cues: unknown;
  Canvas: ElementType;
  seed: number;
  display: ReturnType<typeof loadPresentation>;
  cameras: ReturnType<typeof createFollowCamera>[];
};

const playerName = (id: Seat) => t("couch.player", { id });
const keyName = (code: string) =>
  code
    .replace(/^Key/, "")
    .replace("ArrowUp", "↑")
    .replace("ArrowDown", "↓")
    .replace("ArrowLeft", "←")
    .replace("ArrowRight", "→");
const movement = (seat: Seat) =>
  ["up", "left", "down", "right"]
    .map((name) => keyName(controls.find(([action]) => action === name)![seat + 1]!))
    .join("");

function KeyGuide() {
  return (
    <>
      <table>
        <thead>
          <tr>
            <th />
            <th>{playerName(1)}</th>
            <th>{playerName(2)}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th>{t("couch.movement")}</th>
            <td>{movement(1)}</td>
            <td>{movement(2)}</td>
          </tr>
          {controls.map(
            ([action, key, one, two]) =>
              key && (
                <tr key={action}>
                  <th>{t(key)}</th>
                  <td>{keyName(one)}</td>
                  <td>{keyName(two)}</td>
                </tr>
              ),
          )}
        </tbody>
      </table>
      <p>{t("couch.help")}</p>
    </>
  );
}

function MemberHud({ seat, snapshots }: { seat: Seat; snapshots: Store }) {
  const snapshot = useSyncExternalStore(snapshots.subscribe, snapshots.getSnapshot);
  const player = snapshot?.players.find((p) => p.id === seat);
  if (!player) {
    return null;
  }
  const weapon = player.weapon === "bow" ? t("combat.bow") : t("combat.sword");
  let prompt = interactionPromptText(player.interaction, t("couch.use"));
  if (!player.alive) {
    prompt = t("hud.returnToCheckpoint") + " · " + t("couch.use");
  }
  if (snapshot?.runState === "completed") {
    prompt = t("hud.runComplete");
  }
  return (
    <div className="member-stats">
      <span>{t("couch.hp", { health: player.health, max: player.maxHealth })}</span>
      <span>{t("hud.gold", { gold: player.gold })}</span>
      <span>
        {weapon}
        {player.drawTicks != null && " · " + t("combat.draw")}
      </span>
      {prompt && <strong>{prompt}</strong>}
    </div>
  );
}

function Invitation({ url }: { url: URL }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.replaceChildren(inviteQr(url));
  }, [url]);
  return (
    <>
      <p>{t("couch.invite")}</p>
      <div ref={box} />
      <a href={url.href} target="_blank" rel="noopener noreferrer">
        {t("couch.open")}
      </a>
    </>
  );
}

export function CouchGame({
  runtime,
  snapshots,
  client,
  status,
  cues,
  Canvas,
  seed,
  display,
  cameras,
}: Props) {
  const [party] = useState(createPartyView);
  const split = useSyncExternalStore(snapshots.subscribe, party.split);
  const finished = useSyncExternalStore(
    snapshots.subscribe,
    () => snapshots.getSnapshot()?.runState === "completed",
  );
  const effects = useMemo(
    () =>
      resolvePresentationEffects(display, {
        prefersReducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
      }),
    [display],
  );
  const [inputs] = useState(() => ({
    1: createSeatInput(1, snapshots, runtime),
    2: createSeatInput(2, snapshots, runtime),
  }));
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const active = useRef(false);
  const links = useRef(new Map<Seat, () => void>());
  const pending = useRef<Seat | null>(null);
  const [paired, setPaired] = useState<Seat[]>([]);
  const [notice, setNotice] = useState("");
  const [modal, setModal] = useState<Seat | "keys" | "leave" | "restart" | null>(null);
  const [invite, setInvite] = useState<URL | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const ready = client.lifecycle === "running";
  const failed = client.core === "failed" || client.lifecycle === "failed";

  const pause = useCallback(() => {
    active.current = false;
    for (const seat of seats) {
      inputs[seat].release();
    }
    runtime.setMenuPaused(true);
    setPlaying(false);
  }, [runtime, inputs]);
  function resume() {
    setNotice("");
    setStarted(true);
    active.current = true;
    runtime.setMenuPaused(false);
    setPlaying(true);
  }
  function restart() {
    pause();
    setStarted(false);
    setNotice("");
    for (const camera of cameras) {
      camera.recenter();
    }
    runtime.startCouch(seed);
  }

  useLayoutEffect(() => {
    applyDocumentPresentation(document.documentElement, effects);
    const observe = () => party.update(snapshots.getSnapshot());
    const unsubscribe = snapshots.subscribe(observe);
    observe();
    return unsubscribe;
  }, [effects, party, snapshots]);
  useEffect(() => {
    runtime.setMenuPaused(true);
    runtime.startCouch(seed);
    const detach = attachPartyKeys((seat, action, down) => {
      if (active.current && !links.current.has(seat)) {
        inputs[seat].edge(action, down);
      }
    });
    const connections = links.current;
    return () => {
      active.current = false;
      detach();
      for (const close of connections.values()) {
        close();
      }
      connections.clear();
      runtime.stop();
    };
  }, [runtime, seed, inputs]);
  useEffect(() => {
    const onBlur = () => {
      if (active.current) {
        pause();
      }
    };
    const onHidden = () => {
      if (document.hidden) {
        onBlur();
      }
    };
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [pause]);
  useEffect(
    () =>
      snapshots.subscribe(() => {
        if (active.current && snapshots.getSnapshot()?.runState === "completed") {
          pause();
        }
      }),
    [pause, snapshots],
  );
  useEffect(() => {
    for (const camera of cameras) {
      camera.recenter();
    }
  }, [split, cameras]);

  function disconnect(seat: Seat) {
    pause();
    links.current.get(seat)?.();
    links.current.delete(seat);
    setPaired((previous) => previous.filter((value) => value !== seat));
  }
  function showModal(content: NonNullable<typeof modal>) {
    pause();
    setModal(content);
    dialog.current?.showModal();
  }
  function pair(seat: Seat) {
    if (paired.includes(seat)) {
      disconnect(seat);
      return;
    }
    setNotice("");
    setInvite(null);
    pending.current = seat;
    showModal(seat);
    let connected = false;
    const close = pairController({
      player: seat,
      apiBase: controllerEndpoint(),
      buttons: phoneButtons(),
      invite: setInvite,
      edge(action, down) {
        if (active.current) {
          inputs[seat].edge(action, down);
        }
      },
      connected() {
        pending.current = null;
        connected = true;
        setPaired((previous) => [...previous, seat]);
        dialog.current?.close();
      },
      lost() {
        disconnect(seat);
        if (!connected) {
          pending.current = null;
          dialog.current?.close();
        }
        setNotice(connected ? t("couch.lost", { id: seat }) : t("couch.failed"));
      },
    });
    links.current.set(seat, close);
  }
  function closeModal() {
    if (pending.current) {
      disconnect(pending.current);
      pending.current = null;
    }
    setInvite(null);
    setModal(null);
  }
  const confirming = modal === "leave" || modal === "restart";
  const action = started ? t("menu.resume") : t("couch.play");
  let message = started ? t("menu.paused") : t("couch.intro");
  if (!ready) {
    message = t("app.loading");
  }
  if (failed) {
    message = status;
  }
  if (finished) {
    message = t("hud.runComplete");
  }
  return (
    <main className="couch" data-layout={split ? "split" : "shared"}>
      <header>
        <a
          href={import.meta.env.BASE_URL}
          onClick={(event) => {
            if (started && !finished) {
              event.preventDefault();
              showModal("leave");
            }
          }}
        >
          {t("couch.solo")}
        </a>
        <strong>{t("couch.title")}</strong>
        <span>{split ? t("couch.split") : t("couch.shared")}</span>
        <button onClick={() => showModal("keys")}>{t("couch.keys")}</button>
        {playing && <button onClick={pause}>{t("couch.pause")}</button>}
        {started && !playing && (
          <button onClick={() => (finished ? restart() : showModal("restart"))}>
            {t("couch.restart")}
          </button>
        )}
      </header>
      <div className="couch-world">
        {seats.map((seat) => (
          <div key={seat} hidden={seat === 2 && !split} role="group" aria-label={playerName(seat)}>
            <Canvas
              party={party}
              snapshots={snapshots}
              playerId={seat}
              cues={cues}
              graphics={display.graphics}
              effects={effects}
              accent={party.colors[seat]}
              camera={cameras[seat - 1]}
              cameraSmoothing={playing}
            />
          </div>
        ))}
        {(!playing || failed) && (
          <div className="couch-prompt">
            <strong role="status">{notice || message}</strong>
            {ready && !finished && (
              <>
                <p>{t("couch.ready")}</p>
                <button className="begin" onClick={resume}>
                  {action}
                </button>
              </>
            )}
            {failed && <button onClick={restart}>{t("app.retry")}</button>}
          </div>
        )}
      </div>
      <footer>
        {seats.map((seat) => {
          const button = paired.includes(seat) ? t("couch.disconnect") : t("couch.pair");
          return (
            <section key={seat} style={{ color: party.colors[seat] }} aria-label={playerName(seat)}>
              <div>
                <strong>{playerName(seat)}</strong>
                {!paired.includes(seat) && <kbd>{movement(seat)}</kbd>}
                <button aria-label={playerName(seat) + " · " + button} onClick={() => pair(seat)}>
                  {button}
                </button>
              </div>
              <MemberHud seat={seat} snapshots={snapshots} />
            </section>
          );
        })}
      </footer>
      <dialog ref={dialog} onClose={closeModal} aria-labelledby="couch-dialog-title">
        <h2 id="couch-dialog-title">
          {modal === "keys" && t("couch.keys")}
          {modal === "leave" && t("leave.heading")}
          {modal === "restart" && t("couch.restart")}
          {typeof modal === "number" && playerName(modal)}
        </h2>
        {modal === "keys" && <KeyGuide />}
        {typeof modal === "number" &&
          (invite ? <Invitation url={invite} /> : <p>{t("couch.creating")}</p>)}
        {confirming && <p>{t("couch.discard")}</p>}
        <button onClick={() => dialog.current?.close()}>
          {t(confirming ? "leave.cancel" : "settings.close")}
        </button>
        {modal === "leave" && <a href={import.meta.env.BASE_URL}>{t("leave.confirm")}</a>}
        {modal === "restart" && (
          <button
            onClick={() => {
              dialog.current?.close();
              restart();
            }}
          >
            {t("couch.restart")}
          </button>
        )}
      </dialog>
    </main>
  );
}
