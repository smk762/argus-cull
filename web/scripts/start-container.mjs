// Fail closed when the container image is started directly (outside compose's publish-guard)
// without CULL_PASSWORD. Compose sets PUBLISH=${CULL_PUBLISH_IP:-127.0.0.1} on the web service,
// so loopback compose stacks need no password; a plain `docker run -p 3000:3000` leaves PUBLISH
// unset and must pass CULL_PASSWORD or opt in with CULL_ALLOW_UNAUTHENTICATED=1.
import { spawn } from "node:child_process";
import { constants } from "node:os";

const LOOPBACK = /^(?:127\..*|localhost|::1|\[::1\])$/;
const env = process.env;
const hasPassword = Boolean(env.CULL_PASSWORD);
const onLoopback = LOOPBACK.test(env.PUBLISH ?? "");
const optedIn = env.CULL_ALLOW_UNAUTHENTICATED === "1";

if (!hasPassword && !onLoopback && !optedIn) {
  console.error(
    "start:container: refusing to listen on all interfaces without CULL_PASSWORD. " +
      "Set CULL_PASSWORD, or pass CULL_ALLOW_UNAUTHENTICATED=1 when publishing on loopback only (-p 127.0.0.1:3000:3000).",
  );
  process.exit(1);
}

const child = spawn("next", ["start", ...process.argv.slice(2)], { stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("error", (err) => {
  console.error(`start:container: failed to start next: ${err.message}`);
  process.exit(1);
});
child.on("exit", (code, signal) => {
  // A child killed by a signal has no exit code: report it as a shell does. Raising the signal again here would only
  // reach the listeners above (and PID 1 ignores a signal it has no listener for).
  process.exit(signal ? 128 + constants.signals[signal] : code);
});
