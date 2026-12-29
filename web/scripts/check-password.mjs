// The built live server asks for CULL_PASSWORD: `npm run build`, then `npm run check:password`.
//
// The unit tests call src/proxy.live.ts directly, so they would stay green if Next stopped loading it (a renamed
// convention, a pageExtensions change) and served the page to anyone. This starts `next start` and asks it.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));
const PASSWORD = "check-password";
const PATHS = ["/", "/docs", "/dh-theme.js", "/api/display"];

const port = await new Promise((resolve, reject) => {
  const probe = createServer().on("error", reject);
  probe.listen(0, "127.0.0.1", () => {
    const { port: free } = probe.address();
    probe.close(() => resolve(free));
  });
});
const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const server = spawn(process.execPath, [next, "start", "-H", "127.0.0.1", "-p", String(port)], {
  cwd: web,
  env: { ...process.env, CULL_PASSWORD: PASSWORD },
  stdio: ["ignore", "inherit", "inherit"],
});
let exited = false;
server.on("exit", () => (exited = true));

async function status(path, headers = {}) {
  const reply = await fetch(`http://127.0.0.1:${port}${path}`, { headers, redirect: "manual", signal: AbortSignal.timeout(5000) });
  await reply.arrayBuffer();
  return reply.status;
}

const wrong = [];
try {
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (exited) throw new Error("next start exited: is there a live build (npm run build)?");
    try {
      await status("/");
      break;
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  const authorization = `Basic ${Buffer.from(`any:${PASSWORD}`).toString("base64")}`;
  for (const path of PATHS) {
    const without = await status(path);
    const given = await status(path, { authorization });
    if (without !== 401) wrong.push(`${path} answered ${without} without the password, not 401`);
    if (given !== 200) wrong.push(`${path} answered ${given} with the password, not 200`);
  }
} catch (err) {
  wrong.push(String(err));
} finally {
  server.kill();
}
for (const line of wrong) console.error(`check-password: ${line}`);
if (wrong.length === 0) console.log(`check-password: the built server asks for its password on ${PATHS.join(", ")}`);
process.exitCode = wrong.length ? 1 : 0;
