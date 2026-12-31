import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { prepareStandalone, stripStandaloneEnv } from "./web-runtime";

const result = spawnSync(process.execPath, [resolve("node_modules/next/dist/bin/next"), "build"], {
  stdio: "inherit", windowsHide: true, env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
});
await stripStandaloneEnv();
if (result.error || result.status !== 0) throw new Error("Next.js compile failed.");
await prepareStandalone();
