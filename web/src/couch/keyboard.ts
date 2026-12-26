import { InputRuntimeController } from "@moritzbrantner/input-bindings-runtime";
import { attachKeyboardRuntime } from "@moritzbrantner/input-bindings-web";
import { controls, seats, type Seat } from "./party.ts";

export function attachPartyKeys(edge: (seat: Seat, action: string, down: boolean) => void) {
  const actions = seats.flatMap((seat) =>
    controls.flatMap((control) => {
      const code = control[seat + 1];
      if (!code) {
        return [];
      }
      const id = "seat" + seat + "." + control[0];
      return [
        {
          id,
          title: id,
          allowedDevices: ["keyboard" as const],
          repeatPolicy: "never" as const,
          defaults: [
            {
              id: id + ".default",
              action: id,
              sequence: [{ key: { kind: "physical" as const, value: code }, modifiers: {} }],
              when: { op: "always" as const },
              priority: 0,
            },
          ],
        },
      ];
    }),
  );
  const controller = new InputRuntimeController({
    registry: { actions },
    consumePolicy: "matched",
    getActiveContexts: () => new Set(["gameplay"]),
    onDispatch({ action, phase }) {
      const [owner, name] = action.split(".");
      if (phase !== "repeat") {
        edge(owner === "seat1" ? 1 : 2, name, phase === "press");
      }
    },
  });
  return attachKeyboardRuntime(controller, { mode: "physical", ignoreTextEntry: true });
}
