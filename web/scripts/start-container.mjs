// Fail closed when the container image is started directly (outside compose's publish-guard)
// without CULL_PASSWORD. Nothing in here can see which host address the port is published on, so no
// address is taken as proof: only a password or CULL_ALLOW_UNAUTHENTICATED=1 starts it. Compose's
// publish check, which reads the address compose publishes on, sets that opt-in for a loopback one.
import { spawn } from "node:child_process";
import { constants } from "node:os";

const env = process.env;
const hasPassword = Boolean(env.CULL_PASSWORD);
const optedIn = env.CULL_ALLOW_UNAUTHENTICATED === "1";

if (!hasPassword && !optedIn) {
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
