import "dotenv/config";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout } from "node:timers/promises";
import { parseServerEnv } from "../src/lib/env";
import { prepareStandalone, standaloneServer, standaloneRoot } from "./web-runtime";
import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve, relative, isAbsolute } from "node:path";

const env = parseServerEnv(process.env);
await prepareStandalone();
assert(!existsSync(resolve(standaloneRoot, ".env")));
assert(!existsSync(resolve(standaloneRoot, ".env.production")));
const pdfModule = realpathSync(createRequire(standaloneServer).resolve("unpdf"));
const pdfRelative = relative(realpathSync(standaloneRoot), pdfModule);
assert(pdfRelative && !pdfRelative.startsWith("..") && !isAbsolute(pdfRelative), "PDF parser needs to resolve within the deployable package");

async function verify(port: number, databaseUrl: string, ready: boolean) {
  const child = spawn(process.execPath, [standaloneServer], {
    cwd: standaloneRoot, windowsHide: true, stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", DATABASE_URL: databaseUrl, HOSTNAME: "127.0.0.1", PORT: String(port) },
  });
  let spawnError: Error | undefined;
  child.once("error", (error) => { spawnError = error; });
  const closed = new Promise<void>((done) => child.once("close", () => done()));
  const base = `http://127.0.0.1:${port}`;
  try {
    let started = false;
    for (let attempt = 0; attempt < 80; attempt++) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error("Production server exited before readiness");
      try { if ((await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) { started = true; break; } } catch {}
      await setTimeout(250);
    }
    assert.ok(started, "Production Web service must start");
    const response = await fetch(`${base}/api/health/ready`, { signal: AbortSignal.timeout(8000) });
    assert.equal(response.status, ready ? 200 : 503);
    assert.equal((await response.json()).status, ready ? "ready" : "unavailable");
    if (ready) {
      const page = await fetch(base);
      assert.equal(page.status, 200);
      assert.equal(page.headers.get("x-content-type-options"), "nosniff");
      const html = await page.text();
      assert.ok(html.includes("OPC") && html.includes("登录"));
      assert.ok(!html.includes(env.DATABASE_URL), "Database credentials must not appear in rendered HTML");
      const css = html.match(/href="([^\"]+\.css[^\"]*)"/);
      assert.ok(css, "Built stylesheet must be linked");
      assert.equal((await fetch(new URL(css[1].replaceAll("&amp;", "&"), base))).status, 200);
    }
    console.info(ready ? "PASS: production HTML, stylesheet, security header, liveness and database readiness" : "PASS: database outage returns 503 while liveness remains available");
  } finally {
    child.kill("SIGTERM");
    await closed;
  }
}

await verify(3100, env.DATABASE_URL, true);
await verify(3101, "postgresql://opc:unused@127.0.0.1:1/unavailable", false);
