// Controller links load only the touch controls and the peer connection.
const pad = new URLSearchParams(location.search).get("pad");
if (pad === null) {
  await import("./main.tsx");
} else {
  const { controllerEndpoint, playController } =
    await import("./vendor/multiplayer-setup-service/phone-controller.ts");
  await import("./couch/phone.css");
  playController(document.getElementById("root")!, controllerEndpoint(), pad);
}
