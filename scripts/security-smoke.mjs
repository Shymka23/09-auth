import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

// A production-build smoke on loopback only. No real API tokens or accounts.
for (const filename of [".env", ".env.local", ".env.production", ".env.production.local"]) {
  assert.equal(existsSync(filename), false, "Run the smoke in a clean checkout with no live credentials.");
}
const listener = net.createServer();
const port = await new Promise((resolve, reject) => {
  listener.once("error", reject);
  listener.listen(0, "127.0.0.1", () => resolve(listener.address().port));
});
await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
  cwd: process.cwd(),
  env: {
    PATH: process.env.PATH ?? "", NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_NOTEHUB_TOKEN: "", NEXT_PUBLIC_API_URL: "http://127.0.0.1:65534",
  },
  stdio: "inherit",
});
const request = (path) => fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(3000) });
try {
  let ready = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    if (child.exitCode !== null) throw new Error("Temporary Next server exited");
    try { if ((await request("/")).status === 200) { ready = true; break; } } catch { /* Wait for loopback startup. */ }
    await sleep(500);
  }
  assert.equal(ready, true, "Home page did not return HTTP 200");
  assert.equal((await request("/nonexistent-security-smoke-route")).status, 404);
  assert.equal((await request("/sign-in")).status, 200);
  for (const route of ["/notes", "/notes/filter/all", "/profile", "/profile/edit"]) {
    const response = await request(route);
    assert.ok([302, 307, 308].includes(response.status), `Anonymous access to ${route}: ${response.status}`);
    assert.match(response.headers.get("location") ?? "", /\/sign-in(?:\?|$)/);
    assert.doesNotMatch(response.headers.get("cache-control") ?? "", /public|s-maxage/i);
  }
  const session = await request("/api/auth/session");
  assert.equal(session.status, 200);
  assert.equal((await session.json()).success, false);
  assert.match(session.headers.get("cache-control") ?? "", /no-store/i);
  console.log("Loopback production smoke passed; no live data or account used.");
} finally { child.kill("SIGTERM"); }
