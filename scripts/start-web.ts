import "dotenv/config";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { prepareStandalone, standaloneServer, standaloneRoot } from "./web-runtime";

await prepareStandalone();
const child = spawn(process.execPath, [standaloneServer], {
  cwd: standaloneRoot, stdio: "inherit", windowsHide: true,
  env: { ...process.env, NODE_ENV: "production", HOSTNAME: process.env.OPC_BIND_HOST ?? "127.0.0.1", NEXT_TELEMETRY_DISABLED: "1",
    OPC_FACTORY_DATA_ROOT: process.env.OPC_FACTORY_DATA_ROOT || resolve(".local/software-factory") },
});
const result = await new Promise<number>((done, fail) => {
  child.once("error", fail);
  child.once("close", (code) => done(code ?? 0));
});
process.exitCode = result;
